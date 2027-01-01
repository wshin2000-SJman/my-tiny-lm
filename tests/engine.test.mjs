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
  assert.equal(normalizeText('가\ud800나😀'), '가나😀', '반쪽만 남은 글자는 뺀다');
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

const HARD = '비 오면 우산 눈 오면 장갑';
const sum = values => [...values].reduce((a, b) => a + b, 0);

test('신경망은 1단계의 한계를 넘고, 어려운 예문에서는 3글자의 한계에 막힌다', () => {
  lm.load(TEXT, 1);
  assert.equal(lm.mlp.params().length, 113);
  assert.equal(lm.mlp.limit(), 0);
  lm.mlp.stepAll(0.5, 500);
  assert.ok(lm.mlp.meanLoss() < 0.05);
  lm.load(HARD, 1);
  assert.ok(Math.abs(lm.mlp.limit() - 0.099) < 0.001);
});

test('신경망 한 위치의 계산 과정을 읽는다', () => {
  lm.load(TEXT, 1);
  const f = lm.mlp.inspect(3);
  assert.deepEqual([...f.context], [1, 2, 0]);
  assert.ok(Math.abs(sum(f.probs) - 1) < 1e-12);
  assert.ok(Math.abs(-Math.log(f.probs[3]) - lm.mlp.positionLoss(3)) < 1e-12);
  assert.ok(Math.abs(f.dScores[3] - (f.probs[3] - 1)) < 1e-12);
  assert.deepEqual([...f.x.slice(4)], [...lm.mlp.parts().embed.slice(0, 2)]);
  assert.equal(f.dX.length, 6);
});

test('어텐션은 어려운 예문도 배운다', () => {
  lm.load(HARD, 12345);
  const t = lm.attention.positions;
  assert.equal(lm.attention.ratios().length, t * t);
  lm.attention.stepAll(0.5, 1000);
  assert.ok(lm.attention.meanLoss() < 0.05);
  const f = lm.attention.inspect(4);
  assert.equal(f.ratios.length, 5);
  assert.ok(Math.abs(sum(f.ratios) - 1) < 1e-12);
  assert.deepEqual([...lm.attention.ratios().slice(4 * t, 4 * t + 5)], [...f.ratios]);
  // 질문과 이름표를 곱해 더하고 √8로 나누면 점수가, 내용을 비율대로 섞으면 섞은 결과가 된다.
  const row = (all, j) => [...all.slice(j * 8, j * 8 + 8)];
  for (let j = 0; j < 5; j++) {
    const match = sum(row(f.keys, j).map((k, i) => k * f.query[i])) / Math.sqrt(8);
    assert.ok(Math.abs(match - f.scores[j]) < 1e-9);
  }
  f.mixed.forEach((m, i) => {
    assert.ok(Math.abs(sum([...f.ratios].map((r, j) => r * row(f.values, j)[i])) - m) < 1e-9);
  });
});

test('한 위치만 고치거나 한 단계만 되돌려도 다른 단계는 그대로다', () => {
  lm.load(TEXT, 1);
  const [bigram, mlp] = [lm.weights(), lm.mlp.params()];
  const grad = lm.attention.split(lm.attention.positionGrad(2));
  assert.equal(grad.query.length, 64);
  lm.attention.stepOne(2, 0.1);
  lm.attention.reset(9);
  assert.deepEqual(lm.weights(), bigram);
  assert.deepEqual(lm.mlp.params(), mlp);
  lm.reset(9);
  assert.notDeepEqual(lm.weights(), bigram);
});

test('놀이터의 그래프와 기울기를 읽는다', () => {
  const nodes = lm.graph(0, [2, 1.5, -1]);
  assert.deepEqual(nodes.map(n => n.op), ['leaf', 'leaf', 'leaf', 'mul', 'add', 'square']);
  assert.equal(nodes.at(-1).value, 4);
  assert.deepEqual(nodes.slice(0, 3).map(n => n.grad), [6, 8, 4]);
});

test('손으로 유도한 기울기가 자동 미분기와 일치한다', () => {
  lm.load(HARD, 1);
  for (const stage of [1, 2, 3]) {
    const { params, nodes, gap } = lm.verify(stage);
    assert.ok(nodes > params && gap < 1e-9, `${stage}단계: ${gap}`);
  }
});

test('가장 큰 글도 충분히 빠르다', () => {
  lm.load('가나다라마바사아자차카타'.repeat(5), 1);
  const start = performance.now();
  lm.attention.stepAll(0.5, 30);
  const perStep = (performance.now() - start) / 30;
  assert.ok(perStep < 12, `${perStep.toFixed(1)}ms`);
  assert.ok(lm.verify(3).gap < 1e-9);
});
