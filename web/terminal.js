// 우측 패널의 명령 해석과 기록.
const MAX_TRAIN = 1000;
const HELP = say(`step       다음 계산
train 50   50회 학습 (1~${MAX_TRAIN})
play       연속 재생
stop       멈춤
lr 0.5     학습률 바꾸기
write 나   "나"부터 이어 쓰기
text 글    새 글 불러오기
go 2       2단계로 이동
go 1-3     작은 메뉴로 이동
go 99      용어 사전
reset      처음으로
save       5단계에서 만든 모델 저장
open       저장한 모델 열기 (5단계)
clear      기록 지우기
한글로도 쓸 수 있어요: 다음, 학습 50, 재생, 멈춤, 학습률 0.5, 쓰기 나, 글 바나나, 단계 2, 처음, 저장, 열기, 지우기, 도움말`,
  `step       next step
train 50   train 50 times (1 to ${MAX_TRAIN})
play       keep training
stop       pause
lr 0.5     change the learning rate
write m    write, starting with "m"
text ...   load a new text
go 2       go to stage 2
go 1-3     go to a page
go 99      glossary
reset      start over
save       save the model from stage 5
open       open a saved model (stage 5)
clear      clear the log`);

const COMMANDS = {
  step: 'step', 다음: 'step', train: 'train', 학습: 'train', play: 'play', 재생: 'play', stop: 'stop', 멈춤: 'stop',
  lr: 'lr', 학습률: 'lr', write: 'write', 쓰기: 'write', text: 'text', 글: 'text', go: 'go', 단계: 'go',
  reset: 'reset', 처음: 'reset', save: 'save', 저장: 'save', open: 'open', 열기: 'open', clear: 'clear', 지우기: 'clear', help: 'help', 도움말: 'help'
};

// 한 줄을 { name, arg }나 { error }로 바꾼다. 빈 줄은 null이다. 화면은 건드리지 않는다.
function parseCommand(line) {
  const [, word, arg] = /^(\S*)\s*(.*)$/s.exec(line.normalize('NFC').trim());
  if (word === '') return null;
  const key = word.toLowerCase();
  if (!Object.hasOwn(COMMANDS, key)) return { error: say(`모르는 명령이에요: ${word}. help를 치면 목록이 나와요.`,
    `Unknown command: ${word}. Type help for a list.`) };
  const name = COMMANDS[key];
  switch (name) {
    case 'train': {
      const times = Number(arg);
      return /^\d+$/.test(arg) && times >= 1 && times <= MAX_TRAIN
        ? { name, arg: times }
        : { error: say(`횟수를 1~${MAX_TRAIN} 사이의 정수로 적어 주세요. 예: train 50`,
          `Type a whole number from 1 to ${MAX_TRAIN}. Example: train 50`) };
    }
    case 'lr':
      return /^(\d+\.?\d*|\.\d+)$/.test(arg) && Number(arg) > 0
        ? { name, arg: Number(arg) }
        : { error: say('학습률을 0보다 큰 숫자로 적어 주세요. 예: lr 0.5', 'Type a learning rate greater than 0. Example: lr 0.5') };
    case 'go':
      return /^([1-5](-[1-9])?|99)$/.test(arg) ? { name, arg } : { error: say('단계를 1~5로 적어 주세요. 용어 사전은 go 99예요. 예: go 2, go 1-3',
        'Type a stage from 1 to 5. For the glossary, type go 99. Examples: go 2, go 1-3') };
    case 'write':
      return [...arg].length <= 1
        ? { name, arg: arg === '' ? null : arg === '␣' ? ' ' : arg }
        : { error: say('시작 글자는 하나만 적어 주세요. 예: write 나', 'Type just one first letter. Example: write m') };
    case 'text':
      return arg === '' ? { error: say('불러올 글도 적어 주세요. 예: text 바나나', 'Add the text to load. Example: text banana') } : { name, arg };
    default:
      return arg === '' ? { name, arg: null } : { error: say(`${name} 뒤에는 아무것도 적지 않아요.`, `Type ${name} on its own, with nothing after it.`) };
  }
}

function createTerminal({ log, input, run }) {
  const MAX_LINES = 200;
  const typed = []; // 위아래 화살표로 다시 부를 명령
  let at = 0;

  // 최신 줄을 따라가되, 사용자가 위로 올려 읽는 중이면 끌어내리지 않는다.
  // 단계마다 위쪽 조작의 높이가 달라 기록 칸의 크기도 바뀌므로 그때도 맨 아래를 다시 맞춘다.
  let follow = true;
  const toEnd = () => { log.scrollTop = log.scrollHeight; };
  const size = () => `${log.clientWidth}x${log.clientHeight}`;
  let known = size();
  log.addEventListener('scroll', () => {
    // 칸의 크기가 바뀌며 생긴 스크롤은 사용자가 올린 것이 아니다.
    if (size() === known) follow = log.scrollHeight - log.scrollTop - log.clientHeight < 24;
  });
  new ResizeObserver(() => {
    known = size();
    if (follow) toEnd();
  }).observe(log);

  function add(text, kind) {
    const line = document.createElement('div');
    line.className = kind;
    line.textContent = text;
    log.append(line);
    while (log.children.length > MAX_LINES) log.firstChild.remove();
    if (follow) toEnd();
  }

  input.addEventListener('keydown', event => {
    // 한글을 조합하는 중의 Enter는 글자를 확정하는 키라서 명령으로 보지 않는다.
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      input.blur();
    } else if (event.key === 'Enter') {
      const line = input.value.trim();
      input.value = '';
      if (line === '') return;
      if (typed.at(-1) !== line) typed.push(line);
      at = typed.length;
      follow = true;
      run(line);
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      at = Math.min(Math.max(at + (event.key === 'ArrowUp' ? -1 : 1), 0), typed.length);
      input.value = typed[at] ?? '';
    }
  });

  return {
    echo: text => add(text.length > 80 ? `${text.slice(0, 80)}…` : text, 'echo'),
    print: (text, kind = 'line') => add(text, kind),
    clear: () => log.replaceChildren()
  };
}

globalThis.parseCommand = parseCommand; // Node 시험에서 쓴다
