// 글을 불러와 1~4단계에 나눠 주고(5단계는 글을 따로 받는다), 메뉴·명령·단축키를 처리한다.
(async () => {
  const bytes = Uint8Array.from(atob(WASM_BASE64), ch => ch.charCodeAt(0));
  const lm = await TinyLM.create(bytes);
  const TITLES = say(['글자 하나', '신경망', '어텐션', '자동 미분기', '직접 만들어보기'],
    ['One letter', 'Neural network', 'Attention', 'Autodiff', 'Build your own']);
  let text = '';
  let current = 0;

  const terminal = createTerminal({ log: $('log'), input: $('cmd'), run });
  const app = {
    text: () => text,
    // 단계마다 화면을 다시 그린 뒤에 부른다.
    showStatus() {
      const chapter = chapters[current];
      $('status').textContent = chapter.status();
      $('text-box').hidden = Boolean(chapter.ownText || chapter.hidesText?.());
    },
    echo: terminal.echo,
    print: terminal.print,
    act
  };
  const chapters = [];
  chapters.push(createBigram(lm, app), createMlp(lm, app), createAttention(lm, app), createAutodiff(lm, app), createWorkshop(lm, app));
  // 99_용어 사전. 읽기만 하는 화면이라 계산이 없다. 5~97번 자리는 비어 있고 forEach가 건너뛴다.
  TITLES[98] = say('용어 사전', 'Glossary');
  chapters[98] = {
    readOnly: true, hidesText: () => true, status: () => say('용어 사전', 'Glossary'), render: app.showStatus,
    onText() {}, pause() {}, playing: () => false
  };

  function loadText(raw) {
    chapters.forEach(c => c.pause());
    const result = lm.load(raw, newSeed());
    if (!result.ok) {
      $('text-error').textContent = say(`서로 다른 글자가 ${result.count}종입니다. 띄어쓰기를 포함해 2~12종으로 맞춰 주세요.`,
        `This text has ${many(result.count, 'different letter')}. Please use between 2 and 12, counting the space.`);
      chapters[current].render();
      return false;
    }
    text = normalizeText(raw);
    const cut = raw.normalize('NFC').replace(/\s+/g, ' ').trim() !== text;
    $('text-error').textContent = cut ? say('글이 길어 앞 60글자만 불러왔습니다.',
      'The text was too long, so only the first 60 letters were loaded.') : '';
    $('summary').textContent = say(`토큰 ${lm.vocab.length}종, 다음 글자 맞히기 문제 ${lm.pairs.length}개`,
      `${lm.vocab.length} different tokens, ${many(lm.pairs.length, 'question')}`);
    chapters.forEach(c => c.onText());
    chapters[current].render();
    return true;
  }

  function open(index) {
    chapters[current].pause();
    current = index;
    document.querySelectorAll('[data-for]').forEach(el => { el.hidden = Number(el.dataset.for) !== index; });
    document.querySelectorAll('#tabs [data-chapter]').forEach(el => el.setAttribute('aria-pressed', Number(el.dataset.chapter) === index));
    $('viewer').scrollTop = 0;
    chapters[index].onOpen?.();
    chapters[index].render();
  }

  // ---------- 명령 ----------
  // 어디로 옮겼는지 명령 옆에 적는다. 없는 화면이면 비워 둔다.
  function goNote(arg) {
    const [stage, page] = String(arg).split('-').map(Number);
    const title = page ? chapters[stage - 1].pages?.[page - 1] : TITLES[stage - 1];
    return title ? `  # ${title}` : '';
  }

  // 단추, 단축키, 입력줄이 모두 여기를 거친다. 그래서 무엇을 눌러도 같은 명령이 기록에 남는다.
  function act(name, arg = null, line = [name, arg === ' ' ? '␣' : arg].filter(v => v !== null).join(' ')) {
    const chapter = chapters[current];
    if (name === 'clear') {
      terminal.clear();
      return;
    }
    terminal.echo(name === 'go' ? line + goNote(arg) : line);
    const warn = message => terminal.print(message, 'warn');
    if (chapter.readOnly && !['go', 'text', 'help'].includes(name)) {
      warn(say('용어 사전에서는 쓰지 않는 명령이에요. go 1처럼 입력해 단계로 옮긴 뒤 써 주세요.',
        'This command doesn\'t work in the glossary. Go to a stage first, for example with go 1.'));
      return;
    }
    switch (name) {
      case 'step': chapter.step(); break;
      case 'reset': chapter.reset(); break;
      case 'play':
        if (chapter.playing()) warn(say('이미 재생하고 있어요.', 'Already playing.'));
        else chapter.togglePlay();
        break;
      case 'stop':
        if (chapter.playing()) chapter.togglePlay();
        else warn(say('재생하고 있지 않아요.', 'Not playing.'));
        break;
      case 'train':
      case 'lr':
      case 'write':
        if (!chapter.train) warn(say('4단계에서는 쓰지 않는 명령이에요. go 1처럼 다른 단계로 옮긴 뒤 써 주세요.',
          'This command doesn\'t work in stage 4. Go to another stage first, for example with go 1.'));
        else if (name === 'train') chapter.train(arg);
        else if (name === 'lr') chapter.setRate(arg);
        else if (arg !== null && !chapter.ownText && !lm.vocab.includes(arg)) {
          warn(say(`지금 글에 없는 글자예요: ${arg}. 쓸 수 있는 글자: ${lm.vocab.map(show).join(' ')}`,
            `This letter isn't in the text: ${arg}. Letters you can use: ${lm.vocab.map(show).join(' ')}`));
        } else chapter.write(arg);
        break;
      case 'save':
      case 'open':
        if (chapter[name]) chapter[name]();
        else warn(say('5단계에서 만든 모델에만 쓰는 명령이에요. go 5로 옮긴 뒤 써 주세요.',
          'This command is only for the model you build in stage 5. Type go 5 first.'));
        break;
      case 'text': {
        if (chapter.ownText) {
          warn(say('5단계의 글은 5-1 데이터 넣기에서 여러 줄로 넣어 주세요. go 5-1로 갈 수 있어요.',
            'For stage 5, enter your text on page 5-1 Add data, one sentence per line. Type go 5-1 to get there.'));
          break;
        }
        const ok = loadText(arg);
        if (ok) $('text-input').value = text;
        if (ok) terminal.print(say(`글을 불러왔어요. ${$('summary').textContent}`, `Loaded the text. ${$('summary').textContent}`));
        if ($('text-error').textContent) warn($('text-error').textContent);
        break;
      }
      case 'go': {
        const [stage, page] = String(arg).split('-').map(Number);
        const target = chapters[stage - 1];
        if (page && page > target.pages.length) {
          warn(say(`${stage}단계의 작은 메뉴는 ${stage}-1부터 ${stage}-${target.pages.length}까지예요.`,
            `Stage ${stage} has pages ${stage}-1 to ${stage}-${target.pages.length}.`));
          break;
        }
        // 같은 단계 안에서는 재생을 멈추지 않는다. 학습하며 표가 바뀌는 모습을 볼 수 있다.
        if (stage - 1 !== current || !page) open(stage - 1);
        if (page) target.openPage(page - 1);
        break;
      }
      case 'help': terminal.print(HELP); break;
    }
  }

  function run(line) {
    const command = parseCommand(line);
    if (command.error) {
      terminal.echo(line);
      terminal.print(command.error, 'warn');
    } else act(command.name, command.arg, line);
  }

  // ---------- 단추 ----------
  $('tabs').addEventListener('click', event => {
    const button = event.target.closest('[data-chapter]');
    if (button) act('go', Number(button.dataset.chapter) + 1);
  });
  // 작은 메뉴와 "다음" 단추. 어느 단계의 것인지는 바깥의 data-for가 알려준다.
  document.querySelectorAll('button[data-page]').forEach(button => {
    const stage = Number(button.closest('[data-for]').dataset.for) + 1;
    button.addEventListener('click', () => act('go', `${stage}-${Number(button.dataset.page) + 1}`));
  });
  document.querySelectorAll('.go').forEach(button =>
    button.addEventListener('click', () => act('go', Number(button.dataset.chapter) + 1)));
  $('feed').addEventListener('submit', event => {
    event.preventDefault();
    act('text', $('text-input').value);
    if (!$('text-error').textContent) $('text-input').blur();
  });
  document.querySelectorAll('.use-text').forEach(button =>
    button.addEventListener('click', () => act('text', button.dataset.text)));

  // 소개 창. Esc, 닫기 단추, 바깥 누르기로 닫는다.
  $('about-open').addEventListener('click', () => $('about').showModal());
  $('about').addEventListener('click', event => {
    if (event.target === $('about') || event.target.closest('.about-close')) $('about').close();
  });

  // 언어를 바꾸면 화면을 처음부터 다시 연다. replace라서 뒤로 가기에 남지 않는다.
  // My Tiny Workbench 안에서는 격리되어 스스로 다시 열지 못하므로 Workbench에 부탁한다.
  $('lang').addEventListener('click', () => {
    const language = say('en', 'ko');
    if (parent !== window) return parent.postMessage({ language }, '*');
    const url = new URL(location.href);
    url.searchParams.set('lang', language);
    location.replace(url.href);
  });

  // 조작한 자리에 초점이 남으면 단축키가 그 자리에서 다르게 동작하므로 초점을 뺀다.
  document.addEventListener('click', event => {
    if (event.detail > 0) event.target.closest('button, summary')?.blur();
  });
  document.addEventListener('change', event => {
    if (event.target.matches('select')) event.target.blur();
  });
  document.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey || $('about').open) return;
    if (event.target.closest('#text-input, #cmd, select, textarea, #w-name')) return;
    // 5단계에서 Space는 화면을 넘기므로 슬라이더를 만지던 중에는 듣지 않는다.
    if (event.code === 'Space' && event.target.closest('button, summary, [data-for="4"] input')) return;
    const tab = /^Digit([1-5])$/.exec(event.code);
    if (!tab && chapters[current].readOnly) return;
    const command = tab ? ['go', Number(tab[1])]
      : { Space: ['step'], KeyP: [chapters[current].playing() ? 'stop' : 'play'], KeyR: ['reset'] }[event.code];
    if (!command || (event.code === 'KeyR' && chapters[current].resetKey?.() === false)) return;
    event.preventDefault();
    if (!event.repeat) act(...command);
  });

  loadText($('text-input').value);
  terminal.print(say(`버튼을 누르면 그 일을 하는 명령이 여기에 적혀요. 아래 줄에 직접 쳐도 돼요.${story.start}`,
    `When you press a button, its command appears here. You can also type commands yourself on the line below. ${story.start}`), 'muted');
  $('viewer').focus({ preventScroll: true }); // 방향키와 PageDown이 중앙 칸에 듣는다
  document.fonts.ready.then(() => chapters[current].render()); // 글꼴을 읽은 뒤 어텐션 표의 글자를 다시 그린다
})();
