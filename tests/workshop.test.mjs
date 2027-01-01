import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, test } from 'node:test';
import '../web/engine.js';
import '../web/lang.js';
import '../web/workshop-model.js';

const { TinyLM, normalizeLines, workshopModel } = globalThis;
const { SAMPLES, toggleShare, setShare, percents, pickQuizzes, toFile, fromFile } = workshopModel;
const DESIGN = { context: 8, size: 16, attention: true };
const near = (a, b, gap = 1e-12) => assert.ok(Math.abs(a - b) < gap, `${a} vs ${b}`);
const letters = (n, kinds) => Array.from({ length: n }, (_, i) => String.fromCodePoint(0xac00 + i % kinds)).join('');
let lm;
let w;

before(async () => {
  const path = '../target/wasm32-unknown-unknown/release/my_tiny_lm.wasm';
  lm = await TinyLM.create(readFileSync(new URL(path, import.meta.url)));
  w = lm.workshop;
});

const train = (times, lr = 1) => { for (let i = 0; i < times; i++) w.step(lr); };

test('줄바꿈은 살리고 빈 줄과 겹친 공백은 정리한다', () => {
  assert.equal(normalizeLines('  나비가  꽃에\r\n\r\n\t새가 난다 \n'.normalize('NFD')), '나비가 꽃에\n새가 난다');
  assert.deepEqual(w.make('가나\n\n다가', DESIGN, 1), { ok: true });
  assert.equal(w.text, '가나\n다가');
  assert.deepEqual(w.vocab, ['\n', '가', '나', '다']);
  assert.deepEqual(w.problems[2], { target: 0, context: [2, 1, 0] });
  assert.deepEqual(w.clues(2), [1, 2]);
});

test('한도를 넘으면 까닭을 알리고 이전 모델을 남긴다', () => {
  w.make(SAMPLES.동물, DESIGN, 1);
  const loss = w.loss();
  for (const [text, reason] of [['', 'few'], ['\n \n', 'few'], ['가', 'few'], ['가가가', 'few'],
    [letters(299, 5), 'long'], [letters(5000, 5), 'long'], [letters(200, 40), 'many']]) {
    assert.deepEqual(w.make(text, DESIGN, 1), { ok: false, reason });
    assert.equal(workshopModel.inspectText(normalizeLines(text)).reason, reason);
    assert.equal(w.text, SAMPLES.동물);
    assert.equal(w.loss(), loss);
  }
  assert.ok(w.make(letters(298, 39), DESIGN, 1).ok);
  assert.deepEqual(workshopModel.inspectText(w.text), { letters: 300, kinds: 40, reason: null });
});

test('세 샘플이 모두 학습된다', () => {
  for (const [name, text] of Object.entries(SAMPLES)) {
    for (const attention of [true, false]) {
      assert.ok(w.make(text, { ...DESIGN, attention }, 3).ok, name);
      const start = w.loss();
      near(start, Math.log(w.vocab.length));
      train(200);
      assert.ok(w.loss() < start / 3, `${name} ${start} → ${w.loss()}`);
    }
  }
});

test('가중치를 그대로 꺼내고 넣는다', () => {
  w.make(SAMPLES.동물, DESIGN, 1);
  train(50);
  const [params, loss] = [w.params(), w.loss()];
  assert.equal(params.length, 1523);
  w.make(SAMPLES.동물, DESIGN, 2);
  assert.notEqual(w.loss(), loss);
  w.setParams(params);
  assert.equal(w.loss(), loss);
  w.setBias(0, 9);
  assert.equal(w.params().at(-19), 9);
});

test('1~3단계의 모델과 서로 영향을 주지 않는다', () => {
  lm.load('나는 나비 나무', 1);
  const mean = lm.meanLoss();
  w.make(SAMPLES.날씨, { context: 16, size: 32, attention: false }, 1);
  const loss = w.loss();
  assert.equal(lm.meanLoss(), mean);
  lm.load('바나나', 1);
  lm.stepAll(1, 10);
  assert.equal(w.loss(), loss);
});

test('비율을 화면 순서로 주고받는다', () => {
  // 앞 글자 3개까지만 보면 줄의 시작이 보이는 문제와 보이지 않는 문제가 섞인다.
  w.make(SAMPLES.동물, { ...DESIGN, context: 3 }, 1);
  train(100);
  const kinds = new Set();
  w.problems.forEach((problem, i) => {
    const clues = w.clues(i);
    if (clues.length < 2) return;
    kinds.add(problem.context.length - clues.length);
    const { ratios, probs } = w.look(i);
    assert.equal(ratios.length, clues.length);
    near(ratios.reduce((a, b) => a + b), 1);
    w.look(i, ratios).probs.forEach((p, c) => near(p, probs[c]));
    assert.notDeepEqual(w.look(i, ratios.map((_, j) => Number(j === 0))).probs, w.look(i, ratios.map((_, j) => Number(j === 1))).probs);
  });
  assert.deepEqual([...kinds].sort(), [0, 1]);
});

test('볼 비율을 켜고 끄고 나눈다', () => {
  const sum = shares => shares.reduce((a, b) => a + b, 0);
  let s = toggleShare([0, 0, 0], 1);
  assert.deepEqual(s, [0, 1, 0]);
  s = toggleShare(s, 0);
  assert.deepEqual(s, [0.5, 0.5, 0]);
  s = toggleShare(s, 2);
  s.forEach(v => near(v, 1 / 3));
  s = setShare(s, 0, 0.9);
  near(s[1], 0.05);
  near(sum(s), 1);
  for (const [i, v] of [[1, 0.99], [2, 0.99], [0, 0.01], [1, 0.5]]) {
    s = setShare(s, i, v);
    near(s[i], v);
    near(sum(s), 1);
    assert.ok(s.every(v => v > 0));
  }
  s = toggleShare(toggleShare(s, 1), 2);
  assert.deepEqual(s.map(v => Math.round(v)), [1, 0, 0]);
  assert.equal(sum(toggleShare(s, 0)), 0);
  for (const list of [[1 / 3, 1 / 3, 1 / 3], [0.005, 0.995], [0.125, 0.125, 0.75], [1, 0]]) assert.equal(sum(percents(list)), 100);
  assert.deepEqual(percents([0, 0]), [0, 0]);
});

test('앞 글자를 봐야 풀리는 문제를 고른다', () => {
  w.make(SAMPLES.동물, DESIGN, 12345);
  train(400);
  const list = pickQuizzes(w);
  assert.ok(list.length >= 1 && list.length <= 4);
  assert.equal(new Set(list.map(q => w.problems[q].target)).size, list.length);
  for (const q of list) {
    const clues = w.clues(q);
    assert.ok(clues.length >= 2);
    assert.ok(clues.some((_, j) => w.look(q, clues.map((_, k) => Number(k === j))).probs[w.problems[q].target] >= 0.7)); // 하나만 잘 골라도 풀린다
    assert.ok(![' ', '\n'].includes(w.vocab[w.problems[q].target]));
  }
  w.make('가나\n가나\n가나', DESIGN, 1);
  train(200);
  assert.deepEqual(pickQuizzes(w), []);
});

const model = () => ({
  name: '나비 1호', text: w.text, design: w.design, vocab: w.vocab, params: w.params(),
  hand: w.vocab.map(() => 0.5), first: '비꽃 가', count: 50, curve: [{ count: 0, loss: 2.9 }, { count: 25, loss: 1 }, { count: 50, loss: 0.5 }]
});

test('저장한 모델을 그대로 되살린다', () => {
  w.make(SAMPLES.동물, DESIGN, 1);
  train(50);
  const [saved, loss] = [model(), w.loss()];
  const read = fromFile(toFile(saved), w);
  assert.equal(read.error, undefined);
  assert.deepEqual({ ...read, params: [...read.params] }, { ...saved, params: [...saved.params] });
  w.make(read.text, read.design, 9);
  w.setParams(read.params);
  assert.equal(w.loss(), loss);
});

test('망가진 파일은 까닭을 알려준다', () => {
  w.make(SAMPLES.동물, DESIGN, 1);
  const good = JSON.parse(toFile(model()));
  const broken = {
    'JSON이 아님': '안녕', '읽지 못한 파일': '',
    '반쪽만 남은 글자': JSON.stringify({ ...good, text: `${good.text}\ud800`, vocab: [...good.vocab, '\ud800'] }),
    '잘린 파일': toFile(model()).slice(0, 500), null: 'null', 배열: '[]',
    ...Object.fromEntries(Object.entries({
      형식: { format: 'other' }, 버전: { version: 2 }, 이름없음: { name: '' }, '이름이 글자가 아님': { name: 3 }, 긴이름: { name: '가'.repeat(21) },
      '가중치 모자람': { params: good.params.slice(1) }, 'null 가중치': { params: good.params.map((v, i) => (i ? v : null)) },
      '너무 큰 가중치': { params: good.params.map((v, i) => (i ? v : 1e300)) },
      '모르는 설계': { design: { context: 8, size: 17, attention: true } }, '설계 없음': { design: null },
      '한 글자만 보는 어텐션': { design: { context: 1, size: 16, attention: true } },
      '글자 많음': { text: letters(200, 40) }, '글 없음': { text: undefined }, '정리되지 않은 글': { text: `${good.text}\n\n` },
      '글자표 다름': { vocab: [...good.vocab].reverse() }, '손 점수': { hand: [1] }, '처음 쓴 글': { first: 7 },
      횟수: { count: 49 }, 음수: { count: -1 }, 곡선: { curve: [] }, '곡선 순서': { curve: [[0, 1], [60, 1], [50, 1]] }, '곡선 값': { curve: [[0, 'a'], [50, 1]] }
    }).map(([name, change]) => [name, JSON.stringify({ ...good, ...change })]))
  };
  for (const [name, text] of Object.entries(broken)) assert.equal(typeof fromFile(text, w).error, 'string', name);
  assert.equal(fromFile(JSON.stringify(good), w).error, undefined);
});
