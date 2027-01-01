// 영어 화면: 언어 고르기, 두 언어의 짝, 영어 예문.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { before, test } from 'node:test';
import '../web/lang.js';
import '../web/engine.js';

const { TinyLM, pickLang, many, listed } = globalThis;
globalThis.say = (ko, en) => en; // 아래 두 파일을 영어로 읽는다
await import('../web/workshop-model.js');
await import('../web/terminal.js');

const { parseCommand, workshopModel } = globalThis;
const WEB = new URL('../web/', import.meta.url);
const read = name => readFileSync(new URL(name, WEB), 'utf8');
const HANGUL = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
let lm;

before(async () => {
  lm = await TinyLM.create(readFileSync(new URL('../target/wasm32-unknown-unknown/release/my_tiny_lm.wasm', import.meta.url)));
});

test('주소의 lang이 먼저이고, 없거나 모르는 값이면 브라우저의 언어를 따른다', () => {
  assert.equal(pickLang('?lang=ko', 'en-US'), 'ko');
  assert.equal(pickLang('?lang=en', 'ko-KR'), 'en');
  assert.equal(pickLang('', 'ko-KR'), 'ko');
  assert.equal(pickLang('', 'ko'), 'ko');
  assert.equal(pickLang('', 'en-US'), 'en');
  assert.equal(pickLang('', 'kok-IN'), 'en'); // 콘칸어
  assert.equal(pickLang('', undefined), 'en');
  assert.equal(pickLang('?lang=fr', 'ko-KR'), 'ko');
  assert.equal(pickLang('?lang=', 'en-GB'), 'en');
  assert.equal(pickLang('?lang=en&lang=ko', 'ko-KR'), 'en');
});

test('영어의 단수와 복수', () => {
  assert.equal(many(0, 'update'), '0 updates');
  assert.equal(many(1, 'update'), '1 update');
  assert.equal(many(1200, 'update'), '1,200 updates');
});

// 태그와 id, data-*의 차례. 읽어 주는 글과 연습용 글만 달라도 된다.
const skeleton = html => (html.replace(/<!--[\s\S]*?-->/g, '').match(/<\/?[a-zA-Z][^>]*>/g) ?? [])
  .map(tag => tag.replace(/ (title|alt|placeholder|aria-label|value|data-text|lang)="[^"]*"/g, ' $1'));

test('두 언어의 화면은 태그와 id, data-*가 같다', () => {
  const pages = readdirSync(new URL('en/', WEB)).sort();
  assert.deepEqual(pages, ['attention.html', 'autodiff.html', 'mlp.html', 'page.html', 'workshop.html']);
  for (const name of pages) assert.deepEqual(skeleton(read(`en/${name}`)), skeleton(read(name)), name);
});

test('영어 화면에는 한글이 없다', () => {
  for (const name of readdirSync(new URL('en/', WEB))) {
    assert.doesNotMatch(read(`en/${name}`).replace('>한국어</button>', '></button>'), HANGUL, name);
  }
});

// say의 첫 번째 값을 지운다.
function withoutKorean(source) {
  let out = '';
  for (let i = 0; i < source.length;) {
    if (!source.startsWith('say(', i) || /\w/.test(source[i - 1] ?? '')) {
      out += source[i];
      i += 1;
      continue;
    }
    i += 4;
    for (let depth = 0; depth > 0 || source[i] !== ','; i++) {
      if ("'`".includes(source[i])) {
        const quote = source[i];
        for (i += 1; source[i] !== quote; i++) if (source[i] === '\\') i += 1;
      } else if ('([{'.includes(source[i])) depth += 1;
      else if (')]}'.includes(source[i])) depth -= 1;
    }
  }
  return out;
}

test('코드 안의 한국어에는 모두 영어 짝이 있다', () => {
  for (const name of readdirSync(WEB).filter(file => file.endsWith('.js'))) {
    let source = read(name).replace(/^\s*\/\/.*$/gm, '').replace(/ \/\/ .*$/gm, '');
    if (name === 'terminal.js') source = source.replace(/const COMMANDS = \{[^}]*\};/, ''); // 한글 명령은 영어 화면에서도 듣는다
    const left = withoutKorean(source).split('\n').filter(line => HANGUL.test(line));
    assert.deepEqual(left, [], name);
  }
});

test('영어 명령의 오류는 영어로, 한글 명령도 그대로 듣는다', () => {
  for (const line of ['무엇', 'train 0', 'lr x', 'go 9', 'write ab', 'text', 'play 1']) {
    assert.doesNotMatch(parseCommand(line).error.replace('무엇', ''), HANGUL, line);
  }
  assert.deepEqual(parseCommand('학습 50'), { name: 'train', arg: 50 });
});

test('첫 예문은 한 글자로는 막히고, 신경망은 배운다', () => {
  assert.ok(lm.load('me my mom', 1).ok);
  assert.deepEqual(lm.vocab, ['m', 'e', ' ', 'y', 'o']);
  assert.ok(Math.abs(lm.lossFloor() - 0.412) < 0.001);
  lm.mlp.stepAll(0.5, 500);
  assert.ok(lm.mlp.meanLoss() < 0.02);
});

test('어려운 예문은 신경망이 막히고 어텐션이 배운다', () => {
  const text = 'sun is hot ice is not';
  for (const name of ['mlp.html', 'attention.html']) assert.ok(read(`en/${name}`).includes(`data-text="${text}"`));
  lm.load(text, 1);
  assert.ok(lm.mlp.limit() > 0.05);
  lm.attention.stepAll(0.5, 1000);
  assert.ok(lm.attention.meanLoss() < lm.mlp.limit() / 5, String(lm.attention.meanLoss()));
});

test('영어 샘플은 모두 학습되고 어텐션 문제가 나온다', () => {
  const w = lm.workshop;
  assert.deepEqual(Object.keys(workshopModel.SAMPLES), ['Animals', 'Weather', 'Greetings']);
  for (const [name, text] of Object.entries(workshopModel.SAMPLES)) {
    for (const seed of [1, 2, 3]) {
      assert.ok(w.make(text, { context: 8, size: 16, attention: true }, seed).ok, name);
      const start = w.loss();
      for (let i = 0; i < 200; i++) w.step(1);
      assert.ok(w.loss() < start / 3, `${name} ${w.loss()}`);
      assert.ok(workshopModel.pickQuizzes(w).length > 0, name);
    }
  }
});

test('영어로 늘어놓기', () => {
  assert.equal(listed(['a'], 'or'), 'a');
  assert.equal(listed(['a', 'b'], 'and'), 'a and b');
  assert.equal(listed(['a', 'b', 'c'], 'or'), 'a, b, or c');
});

test('스타일이 덧붙이는 글에도 영어 짝이 있다', () => {
  for (const name of ['style.css']) {
    const rules = read(name).split('\n').filter(line => /content:.*[가-힣]/.test(line));
    for (const rule of rules) assert.ok(read(name).includes(`:lang(en) ${rule.split(' {')[0]} {`), `${name}: ${rule}`);
  }
});
