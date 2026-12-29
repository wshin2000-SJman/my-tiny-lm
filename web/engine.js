// Rust로 만든 모델(WebAssembly)을 JavaScript에서 쓰기 쉽게 감싼다. 계산은 하지 않는다.
(() => {
  const MAX_TEXT = 60;
  const MIN_VOCAB = 2;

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
      return { ok: true };
    }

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
      return [...this.#read(this.wasm.output_ptr(), length)].map(id => this.vocab[id]).join('');
    }

    // 메모리가 늘어나면 예전 뷰는 못 쓰게 되므로, 읽을 때마다 새로 만들어 사본을 돌려준다.
    #read(pointer, length) {
      return new Float64Array(this.wasm.memory.buffer, pointer, length).slice();
    }
  }

  Object.assign(globalThis, { TinyLM, normalizeText });
})();
