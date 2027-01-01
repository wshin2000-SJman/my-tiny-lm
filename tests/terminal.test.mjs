import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../web/lang.js';
import '../web/terminal.js';

const { parseCommand } = globalThis;

test('영문과 한글 명령이 같다', () => {
  for (const [english, korean, name, arg] of [
    ['step', '다음', 'step', null],
    ['train 50', '학습 50', 'train', 50],
    ['play', '재생', 'play', null],
    ['stop', '멈춤', 'stop', null],
    ['lr 0.5', '학습률 0.5', 'lr', 0.5],
    ['write 나', '쓰기 나', 'write', '나'],
    ['text 비 오면 우산', '글 비 오면 우산', 'text', '비 오면 우산'],
    ['go 2', '단계 2', 'go', '2'],
    ['go 1-3', '단계 1-3', 'go', '1-3'],
    ['go 5-7', '단계 5-7', 'go', '5-7'],
    ['go 99', '단계 99', 'go', '99'],
    ['save', '저장', 'save', null],
    ['open', '열기', 'open', null],
    ['reset', '처음', 'reset', null],
    ['clear', '지우기', 'clear', null],
    ['help', '도움말', 'help', null]
  ]) {
    assert.deepEqual(parseCommand(english), { name, arg });
    assert.deepEqual(parseCommand(korean), { name, arg });
  }
});

test('대문자, 앞뒤 공백, 풀어 쓴 한글(NFD)도 읽는다', () => {
  assert.deepEqual(parseCommand('  TRAIN   7 '), { name: 'train', arg: 7 });
  assert.deepEqual(parseCommand('쓰기 나'.normalize('NFD')), { name: 'write', arg: '나' });
});

test('write는 글자를 빼거나 띄어쓰기 기호를 쓸 수 있다', () => {
  assert.deepEqual(parseCommand('write'), { name: 'write', arg: null });
  assert.deepEqual(parseCommand('write ␣'), { name: 'write', arg: ' ' });
});

test('빈 줄은 아무 일도 하지 않는다', () => {
  assert.equal(parseCommand('   '), null);
});

test('틀린 입력은 까닭을 알려준다', () => {
  for (const line of ['train', 'train 0', 'train 1.5', 'train abc', 'train 1001', 'train -5', 'lr', 'lr 0', 'lr -1',
    'lr abc', 'lr .', 'go 9', 'go', 'go 1-', 'go 1-0', 'go 1-22', 'go 99-1', 'go 9-9','write 나비', 'text', 'step 3', '안녕', 'constructor', 'ㅅㄱ먀ㅜ 50']) {
    const result = parseCommand(line);
    assert.ok(result.error, line);
    assert.equal(result.name, undefined, line);
  }
});
