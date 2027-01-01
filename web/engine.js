// Rust로 만든 모델(WebAssembly)을 JavaScript에서 쓰기 쉽게 감싼다. 계산은 하지 않는다.
(() => {
  const MAX_TEXT = 60;
  const MIN_VOCAB = 2;
  const OPS = ['leaf', 'add', 'sub', 'mul', 'div', 'square', 'exp', 'ln', 'tanh', 'neg']; // autodiff.rs의 Op 순서

  // 맥에서 복사한 글은 자음과 모음이 나뉘어 있을 수 있어 NFC로 합친다.
  // 반쪽만 남은 글자(짝 없는 서로게이트)는 Rust가 글자로 받지 않아 개수가 어긋나므로 뺀다.
  const whole = raw => raw.replace(/\p{Surrogate}/gu, '').normalize('NFC');
  function normalizeText(raw) {
    const text = whole(raw).replace(/\s+/g, ' ').trim();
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
      this.workshop = new Workshop(this); // 5단계. 1~4단계의 글과 따로다.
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
    split(flat) {
      const v = this.lm.vocab.length;
      return split(flat, { embed: (v + 1) * 2, hidden: 48, hiddenBias: 8, out: v * 8, outBias: v });
    }

    parts() { return this.split(this.params()); }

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
        { scores: pos + 1, ratios: pos + 1, mixed: 8, h: 8, probs: this.lm.vocab.length,
          query: 8, keys: (pos + 1) * 8, values: (pos + 1) * 8 });
    }
  }

  // 5단계: 한 줄이 문장 하나다. 빈 줄은 버리고, 길이는 자르지 않는다.
  const normalizeLines = raw => whole(raw).split(/\r\n|\r|\n/)
    .map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');

  // workshop.rs의 MAX_LETTERS, MAX_KINDS와 같다. 줄바꿈도 센다.
  const WORK_LIMITS = { letters: 300, kinds: 40 };

  class Workshop {
    constructor(lm) { this.lm = lm; }

    // 글의 앞뒤에도 줄바꿈을 붙인다. 문장의 시작과 끝을 배우는 데 쓴다.
    static tokens(text) { return [...`\n${text}\n`]; }

    // design: { context, size, attention }. 실패하면 이전 모델을 그대로 둔다.
    make(raw, design, seed) {
      const text = normalizeLines(raw);
      const tokens = Workshop.tokens(text);
      if (tokens.length > WORK_LIMITS.letters) return { ok: false, reason: 'long' };
      const { wasm } = this.lm;
      const codes = tokens.map(ch => ch.codePointAt(0));
      new Uint32Array(wasm.memory.buffer, wasm.input_ptr(), codes.length).set(codes);
      const result = wasm.work_load(codes.length, design.context, design.size, design.attention, seed);
      if (result < 0) return { ok: false, reason: ['few', 'many', 'long'][-result - 1] };
      this.text = text;
      this.design = { ...design };
      this.vocab = [...this.lm.output(wasm.work_vocab())].map(code => String.fromCodePoint(code));
      this.problems = [];
      const flat = this.lm.output(wasm.work_problems());
      for (let at = 0; at < flat.length; at += 2 + flat[at + 1]) {
        this.problems.push({ target: flat[at], context: [...flat.slice(at + 2, at + 2 + flat[at + 1])] });
      }
      return { ok: true };
    }

    size(design, kinds) { return this.lm.wasm.work_size(kinds, design.context, design.size, design.attention); }

    // 모델을 새로 만들거나 메모리가 늘어나면 주소가 바뀌므로 매번 다시 얻는다.
    #view() {
      const { wasm } = this.lm;
      return new Float64Array(wasm.memory.buffer, wasm.work_params_ptr(), this.size(this.design, this.vocab.length));
    }

    params() { return this.#view().slice(); }
    setParams(values) { this.#view().set(values); }
    // 기본 점수(출력층 편향)는 가중치의 맨 끝에 있다.
    setBias(index, value) {
      const view = this.#view();
      view[view.length - this.vocab.length + index] = value;
    }

    loss() { return this.lm.wasm.work_loss(); }
    step(lr) { this.lm.wasm.work_step(lr); }

    // 문제의 앞 글자들을 화면 순서(왼쪽부터)로. 줄의 시작 표시는 뺀다.
    clues(problem) { return this.problems[problem].context.filter(id => id !== 0).reverse(); }

    // 비율은 clues와 같은 순서로 주고받는다. 엔진은 가까운 글자가 앞이고 줄의 시작 표시가 끝에 붙는다.
    look(problem, ratios = null) {
      const { lm } = this;
      const { wasm } = lm;
      const n = this.problems[problem].context.length;
      if (ratios) {
        const given = [...ratios].reverse();
        while (given.length < n) given.push(0);
        new Float64Array(wasm.memory.buffer, wasm.numbers_ptr(), n).set(given);
      }
      const flat = [...lm.output(wasm.work_look(problem, ratios !== null))];
      const seen = this.design.attention ? flat.slice(0, this.clues(problem).length).reverse() : [];
      return { ratios: seen, probs: flat.slice(-this.vocab.length) };
    }

    // 문장 하나를 쓴다. start는 첫 글자의 번호이고, 0(줄바꿈)이면 첫 글자도 모델이 고른다.
    write(maxLen, start = 0) { return [...this.lm.output(this.lm.wasm.work_generate(start, maxLen))].map(id => this.vocab[id]).join(''); }
  }

  Object.assign(globalThis, { TinyLM, normalizeText, normalizeLines, WORK_LIMITS });
})();
