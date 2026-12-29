// Rust로 만든 모델(WebAssembly)을 JavaScript에서 쓰기 쉽게 감싼다. 계산은 하지 않는다.
(() => {
  const MAX_TEXT = 60;
  const MIN_VOCAB = 2;
  const OPS = ['leaf', 'add', 'sub', 'mul', 'div', 'square', 'exp', 'ln', 'tanh', 'neg']; // autodiff.rs의 Op 순서

  // 맥에서 복사한 글은 자음과 모음이 나뉘어 있을 수 있어 NFC로 합친다.
  function normalizeText(raw) {
    const text = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
    return [...text].slice(0, MAX_TEXT).join('').trimEnd();
  }

  class TinyLM {
    static async create(wasmBytes) {
      const { instance } = await WebAssembly.instantiate(wasmBytes);
      return new TinyLM(instance.exports);
    }

    constructor(wasm) {
      this.wasm = wasm;
      this.vocab = [];
      this.pairs = [];
    }

    load(raw, seed) {
      const codes = [...normalizeText(raw)].map(ch => ch.codePointAt(0));
      new Uint32Array(this.wasm.memory.buffer, this.wasm.input_ptr(), codes.length).set(codes);
      const result = this.wasm.load(codes.length, seed);
      if (result < 0) {
        const count = -result - 1;
        return { ok: false, reason: count < MIN_VOCAB ? 'few' : 'many', count };
      }
      this.vocab = [...this.#read(this.wasm.vocab(), result)].map(code => String.fromCodePoint(code));
      this.pairs = Array.from({ length: this.wasm.pair_count() },
        (_, i) => [this.wasm.pair_from(i), this.wasm.pair_to(i)]);
      this.mlp = new Mlp(this);
      this.attention = new Attention(this);
      return { ok: true };
    }

    // 이 단계의 모델만 새 난수로 되돌린다.
    reset(seed) { this.wasm.reset(1, seed); }

    weights() { return this.#read(this.wasm.weights(), this.vocab.length ** 2); }
    probs(row) { return this.#read(this.wasm.probs(row), this.vocab.length); }
    pairGrad(pair) { return this.#read(this.wasm.pair_grad(pair), this.vocab.length); }
    meanGrad() { return this.#read(this.wasm.mean_grad(), this.vocab.length ** 2); }

    pairLoss(pair) { return this.wasm.pair_loss(pair); }
    meanLoss() { return this.wasm.mean_loss(); }
    lossFloor() { return this.wasm.loss_floor(); }
    hasData(row) { return this.wasm.has_data(row) !== 0; }

    setWeight(row, col, value) { this.wasm.set_weight(row, col, value); }
    stepPair(pair, lr) { this.wasm.step_pair(pair, lr); }
    stepAll(lr, times) { this.wasm.step_all(lr, times); }

    generate(startIndex, maxLen) {
      const length = this.wasm.generate(startIndex, maxLen);
      return this.letters(this.output(length));
    }

    // 4단계: 식 하나의 계산 그래프. 입력이 앞에, L이 맨 뒤에 있다.
    graph(kind, inputs) {
      new Float64Array(this.wasm.memory.buffer, this.wasm.numbers_ptr(), inputs.length).set(inputs);
      const flat = this.output(this.wasm.graph(kind, inputs.length));
      return Array.from({ length: flat.length / 7 }, (_, i) => {
        const [op, a, b, value, grad, da, db] = flat.slice(i * 7, i * 7 + 7);
        return { op: OPS[op], a, b, value, grad, da, db };
      });
    }

    verify(stage) {
      const [params, nodes, gap] = this.output(this.wasm.verify(stage));
      return { params, nodes, gap };
    }

    letters(ids) { return [...ids].map(id => this.vocab[id]).join(''); }
    output(length) { return this.#read(this.wasm.output_ptr(), length); }

    // 메모리가 늘어나면 예전 뷰는 못 쓰게 되므로, 읽을 때마다 새로 만들어 사본을 돌려준다.
    #read(pointer, length) {
      return new Float64Array(this.wasm.memory.buffer, pointer, length).slice();
    }
  }

  // 2·3단계 모델이 함께 쓰는 부분
  class Net {
    constructor(lm, stage) {
      this.lm = lm;
      this.stage = stage;
      this.positions = lm.pairs.length;
    }

    params() { return this.lm.output(this.lm.wasm.net_params(this.stage)); }
    meanLoss() { return this.lm.wasm.net_loss(this.stage); }
    positionLoss(pos) { return this.lm.wasm.net_position_loss(this.stage, pos); }
    positionGrad(pos) { return this.lm.output(this.lm.wasm.net_position_grad(this.stage, pos)); }
    stepAll(lr, times) { this.lm.wasm.net_step_all(this.stage, lr, times); }
    stepOne(pos, lr) { this.lm.wasm.net_step_one(this.stage, pos, lr); }
    setParam(index, value) { this.lm.wasm.net_set_param(this.stage, index, value); }
    reset(seed) { this.lm.wasm.reset(this.stage, seed); }
    generate(start, maxLen) { return this.lm.letters(this.lm.output(this.lm.wasm.net_generate(this.stage, start, maxLen))); }
  }

  // 이어 붙인 숫자를 정해진 길이로 잘라 이름을 붙인다.
  const split = (flat, sizes) => {
    let start = 0;
    return Object.fromEntries(Object.entries(sizes).map(([key, size]) => [key, flat.slice(start, start += size)]));
  };

  class Mlp extends Net {
    constructor(lm) { super(lm, 2); }

    limit() { return this.lm.wasm.mlp_limit(); }

    // 파라미터를 묶음별로 나눈다. 임베딩의 마지막 줄은 빈자리(∅)다.
    parts() {
      const v = this.lm.vocab.length;
      return split(this.params(), { embed: (v + 1) * 2, hidden: 48, hiddenBias: 8, out: v * 8, outBias: v });
    }

    inspect(pos) {
      const v = this.lm.vocab.length;
      return split(this.lm.output(this.lm.wasm.mlp_inspect(pos)),
        { context: 3, x: 6, sums: 8, h: 8, probs: v, dScores: v, dH: 8, dX: 6 });
    }
  }

  class Attention extends Net {
    constructor(lm) { super(lm, 3); }

    split(flat) {
      const v = this.lm.vocab.length;
      return split(flat, { embed: v * 8, place: this.positions * 8, query: 64, key: 64, value: 64, out: v * 8, outBias: v });
    }

    lossWithoutMixing() { return this.lm.wasm.attention_loss_without_mixing(); }
    ratios() { return this.lm.output(this.lm.wasm.attention_ratios()); }

    inspect(pos) {
      return split(this.lm.output(this.lm.wasm.attention_inspect(pos)),
        { scores: pos + 1, ratios: pos + 1, mixed: 8, h: 8, probs: this.lm.vocab.length });
    }
  }

  Object.assign(globalThis, { TinyLM, normalizeText });
})();
