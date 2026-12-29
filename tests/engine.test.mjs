import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, test } from 'node:test';
import '../web/engine.js';

const { TinyLM, normalizeText } = globalThis;
const TEXT = '나는 나비 나무';
let lm;

before(async () => {
  const path = '../target/wasm32-unknown-unknown/release/my_tiny_lm.wasm';
  lm = await TinyLM.create(readFileSync(new URL(path, import.meta.url)));
});

test('예문을 읽는다', () => {
  assert.deepEqual(lm.load(TEXT, 1), { ok: true });
  assert.deepEqual(lm.vocab, ['나', '는', ' ', '비', '무']);
  assert.deepEqual(lm.pairs, [[0, 1], [1, 2], [2, 0], [0, 3], [3, 2], [2, 0], [0, 4]]);
  assert.ok(Math.abs(lm.lossFloor() - 0.470834) < 1e-6);
});

test('분리된 한글과 줄바꿈을 정리한다', () => {
  assert.equal(normalizeText('  나는\r\n\t 나비 '.normalize('NFD')), '나는 나비');
  assert.equal([...normalizeText('가'.repeat(80))].length, 60);
});

test('load가 글을 직접 정리한다', () => {
  assert.deepEqual(lm.load('나는\n나비  나무'.normalize('NFD'), 1), { ok: true });
  assert.deepEqual(lm.vocab, ['나', '는', ' ', '비', '무']);
});

test('잘못된 글은 이전 모델을 남긴다', () => {
  lm.load(TEXT, 1);
  assert.deepEqual(lm.load('가가가', 1), { ok: false, reason: 'few', count: 1 });
  assert.deepEqual(lm.load('가나다라마바사아자차카타파', 1), { ok: false, reason: 'many', count: 13 });
  assert.equal(lm.vocab.length, 5);
});

test('글자 쌍 하나의 손실과 기울기를 읽고 그 행만 고친다', () => {
  lm.load(TEXT, 1);
  const [p, g, before] = [lm.probs(0), lm.pairGrad(3), lm.weights()];
  assert.ok(Math.abs(lm.pairLoss(3) + Math.log(p[3])) < 1e-12);
  assert.ok(Math.abs(g[3] - (p[3] - 1)) < 1e-12 && Math.abs(g[1] - p[1]) < 1e-12);
  lm.stepPair(3, 0.5);
  const after = lm.weights();
  assert.ok(Math.abs(after[3] - (before[3] - 0.5 * g[3])) < 1e-12);
  assert.deepEqual(after.slice(5), before.slice(5));
});

test('학습하면 손실이 최저값에 다가간다', () => {
  lm.load(TEXT, 1);
  assert.equal(lm.meanGrad().length, 25);
  lm.stepAll(1, 1000);
  assert.ok(lm.meanLoss() > lm.lossFloor() && lm.meanLoss() < 0.48);
});

test('가중치 변경이 확률에 반영되고 사본은 그대로다', () => {
  lm.load(TEXT, 1);
  const copy = lm.weights();
  lm.setWeight(0, 3, 5);
  assert.ok(lm.probs(0)[3] > 0.9 && Math.abs(copy[3]) <= 0.01);
});

test('다음 글자를 모르면 거기서 멈춘다', () => {
  lm.load(TEXT, 1);
  assert.equal(lm.hasData(4), false);
  assert.equal(lm.generate(4, 20), '무');
  assert.ok([...lm.generate(0, 20)].length <= 20);
});
