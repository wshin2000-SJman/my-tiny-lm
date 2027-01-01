// 5단계 화면: 데이터를 넣고 모양을 정해 모델 하나를 만든다. 계산은 lm.workshop(Rust)이 한다.
function createWorkshop(lm, app) {
  const w = lm.workshop;
  const { SAMPLES, CONTEXTS, SIZES, MAX_NAME, TOO_LARGE, inspectText, setShare, toggleShare, percents, pickQuizzes, toFile, fromFile } = workshopModel;
  const PAGES = say(['데이터 넣기', '토큰 확인', '모델 설계', '손으로 튜닝', '자동 학습', '어텐션', '완성'],
    ['Add data', 'Check tokens', 'Design', 'Tune by hand', 'Train', 'Attention', 'Finish']);
  const [DATA, TOKENS, DESIGN, HAND, TRAIN, LOOK, DONE] = PAGES.keys();
  const STAGE = 4; // data-for의 번호
  const PLAY_SPEED = 60; // 초당 고치는 횟수
  const WRITE_LEN = 30;
  const HAND_LETTERS = 6;
  const MAX_OUT = 6; // 완성 화면에 남겨 둘 문장 수
  const MAX_SHOWN = 60; // 토큰 확인 화면에 늘어놓을 글자 수
  const MAX_FILE = 2e6;
  const NO_NAME = say('이름 없는 모델', 'Unnamed model');
  const FORGET = say('적용하면 지금까지 학습한 내용이 지워집니다.', 'If you go ahead, everything the model has learned will be erased.');
  const NO_LETTERS = say('한 글자도 쓰지 않고 문장을 끝냈습니다', 'ended the sentence without writing a letter');
  const NOT_YET = say('지금 화면에 보이는 내용은 아직 모델에 적용하지 않았습니다.', 'What you see here hasn\'t been applied to the model yet.');

  // draftText, draftDesign: 화면에서 고르는 중인 값. 학습한 모델이 있으면 [새로 만들기]를 눌러야 모델에 적용된다.
  const state = {
    page: DATA, name: say('나비 1호', 'Bee 1'), draftText: Object.values(SAMPLES)[0], draftDesign: { context: 8, size: 16, attention: true },
    hand: [], startLoss: 0, first: '', count: 0, saved: true, problem: '', now: '', start: null, out: [],
    quizzes: null, quiz: 0, shares: [], revealed: false, incoming: null, fileError: ''
  };
  const seen = new Set([DATA]);
  const history = createLog(MAX_POINTS);
  const rate = createRate($('w-lr'), app, render);
  const drawCurve = createCurve($('w-curve'), $('w-curve-tip'), '');
  const player = createPlayer({ speed: () => PLAY_SPEED, tick, render });

  const name = id => escape(mark(w.vocab[id]));
  const modelName = () => state.name.trim() || NO_NAME;
  const handLoss = () => history.list[0].loss; // 학습을 시작할 때의 손실
  const tuned = () => state.hand.some(v => v !== 0);
  const sameDesign = (a, b) => a.context === b.context && a.size === b.size && a.attention === b.attention;
  const total = n => n.toLocaleString('ko-KR');

  // ---------- 모델 만들기 ----------
  // 글이 그대로면 손으로 맞춘 기본 점수를 남긴다. 글이 바뀌면 글자가 달라지므로 0으로 돌린다.
  function build(raw, design) {
    const same = w.text === normalizeLines(raw);
    const result = w.make(raw, design, newSeed());
    if (!result.ok) return false;
    player.pause();
    if (!same) state.hand = w.vocab.map(() => 0);
    state.startLoss = w.loss();
    state.first = firstLine();
    state.hand.forEach((value, i) => w.setBias(i, value));
    Object.assign(state, { count: 0, saved: true, problem: '', now: '', start: null, out: [], quizzes: null });
    history.reset({ count: 0, loss: w.loss() });
    return true;
  }

  // 배우기 전에는 아무 글자나 나오므로 첫 글자부터 줄바꿈이 나와 비기도 한다. 그때는 다시 쓴다.
  function firstLine() {
    for (let i = 0; i < 20; i++) {
      const line = w.write(WRITE_LEN);
      if (line) return line;
    }
    return '';
  }

  // 학습한 모델이 있으면 바로 바꾸지 않고, 그 화면의 확인 상자에서 물어본다.
  function editText(raw) {
    state.draftText = raw;
    const text = normalizeLines(raw);
    if (state.count === 0 && text !== w.text && !inspectText(text).reason) build(raw, w.design);
    render();
  }

  function editDesign(change) {
    const design = { ...state.draftDesign, ...change };
    if (design.context === 1) design.attention = false;
    state.draftDesign = design;
    if (state.count === 0 && !sameDesign(design, w.design)) {
      build(w.text, design);
      app.print(say(`가중치가 ${total(w.params().length)}개인 모델이 됐어요.`, `Your model now has ${total(w.params().length)} weights.`));
    }
    render();
  }

  // 학습 전에는 바꾸는 대로 적용되지만, 보류한 채 학습 전으로 돌아오면 화면과 모델이 다를 수 있다.
  // 그래서 학습했는지가 아니라 화면과 모델이 다른지를 본다.
  const guards = {
    text: {
      needed: () => normalizeLines(state.draftText) !== w.text && !inspectText(normalizeLines(state.draftText)).reason,
      apply() { build(state.draftText, w.design); },
      cancel() {
        state.draftText = w.text;
        $('w-text').value = w.text;
      }
    },
    design: {
      needed: () => !sameDesign(state.draftDesign, w.design),
      apply() { build(w.text, state.draftDesign); },
      cancel() { state.draftDesign = { ...w.design }; }
    },
    file: {
      needed: () => state.incoming !== null,
      apply() { restore(state.incoming); },
      cancel() { state.incoming = null; }
    }
  };

  function renderGuards() {
    document.querySelectorAll('.guard').forEach(box => {
      const needed = guards[box.dataset.guard].needed();
      box.hidden = !needed;
      if (!needed) return;
      const word = box.dataset.guard === 'file' ? say('파일 열기', 'Open the file') : say('새로 만들기', 'Make a new model');
      box.innerHTML = `<p>${state.count > 0 ? FORGET : NOT_YET}</p><div class="keys"><button data-do="apply">${word}</button><button data-do="cancel">${say('그대로 두기', 'Keep as is')}</button>` +
        `${state.saved ? '' : `<button data-do="save">${say('지금 모델 저장', 'Save the current model')}</button>`}</div>`;
    });
  }

  // ---------- 화면 옮기기 ----------
  function showPage(page) {
    if (page !== TRAIN && player.playing) {
      player.pause();
      app.print(say(`화면을 옮겨서 학습을 멈췄어요. 지금까지 ${total(state.count)}번 고쳤어요.`,
        `Training stopped because you left the page. ${many(state.count, 'update')} so far.`));
    }
    state.page = page;
    seen.add(page);
    showPages(STAGE, page);
    [...document.querySelectorAll(`.pages[data-for="${STAGE}"] button`)].forEach((el, i) => el.classList.toggle('done', seen.has(i) && i !== page));
  }

  function openPage(page) {
    showPage(page);
    render();
  }

  function step() {
    if (state.page < DONE) {
      openPage(state.page + 1);
      app.print(`[5-${state.page + 1}] ${PAGES[state.page]}`);
    } else app.print(say('마지막 화면이에요. 모델에 이름을 붙이고 [모델 저장]을 눌러 보세요.',
      'This is the last page. Give your model a name and press [Save model].'));
  }

  // ---------- 학습 ----------
  // 숫자가 끝없이 커지면 고치기 전으로 되돌리고 멈춘다. NaN도 여기서 걸린다.
  function tick() {
    const before = w.params();
    w.step(rate.value);
    const loss = w.loss();
    if (!(loss <= TOO_LARGE && w.params().every(v => Math.abs(v) <= TOO_LARGE))) {
      w.setParams(before);
      player.pause();
      state.problem = TOO_BIG;
      app.print(TOO_BIG, 'warn');
      return;
    }
    state.count += 1;
    state.saved = false;
    state.quizzes = null;
    state.out = [];
    history.push({ count: state.count, loss });
    if (state.now === '' || state.count % 10 === 0) state.now = w.write(WRITE_LEN);
  }

  function startTraining() {
    state.problem = '';
    if (state.page !== TRAIN) showPage(TRAIN);
  }

  function train(times) {
    player.pause();
    startTraining();
    trainFor(times, { player, app, info: () => ({ count: state.count, loss: history.list.at(-1).loss }) });
    render();
  }

  function togglePlay() {
    if (player.playing) {
      player.pause();
      app.print(story.overall(state.count, handLoss(), w.loss()));
    } else {
      startTraining();
      player.start();
    }
    render();
  }

  function reset() {
    build(w.text, w.design);
    render();
    app.print(tuned() ? say('학습 전으로 돌아갔어요. 손으로 맞춘 기본 점수는 그대로예요.',
      'Back to before training. The base scores you set by hand are still there.') : say('학습 전으로 돌아갔어요.', 'Back to before training.'));
  }

  // ---------- 글쓰기 ----------
  function judge(line) {
    if (w.text.split('\n').includes(line)) return say('데이터에 있던 문장', 'a sentence from your data');
    if ([...line].length === 1) return say('모델이 다음 글자를 쓰지 않고 끝냈습니다', 'the model stopped without adding a letter');
    return [...line].length === WRITE_LEN ? say(`${WRITE_LEN}글자에서 멈췄습니다`, `stopped at ${WRITE_LEN} letters`) : say('새로 지은 문장', 'a new sentence');
  }

  // 첫 글자로 고를 수 있는 글자
  const starts = () => w.vocab.filter(ch => ch !== '\n' && ch !== ' ');

  function write(letter) {
    const start = letter ?? state.start;
    if (start === null) {
      app.print(say('먼저 첫 글자를 골라 주세요. 예: write 나', 'Pick a first letter. Example: write a'), 'warn');
      return;
    }
    if (!starts().includes(start)) {
      app.print(say(`${start === ' ' ? '띄어쓰기로는 문장을 시작할 수 없어요' : `내 데이터에 없는 글자예요: ${start}`}. 쓸 수 있는 글자: ${starts().join(' ')}`,
        `${start === ' ' ? 'A sentence can\'t start with a space' : `This letter isn't in your data: ${start}`}. Letters you can use: ${starts().join(' ')}`), 'warn');
      return;
    }
    state.start = start;
    if (state.count === 0) app.print(say('아직 학습 전이라 아무 글자나 이어 써요.',
      'The model hasn\'t been trained yet, so it adds letters at random.'), 'muted');
    const line = w.write(WRITE_LEN, w.vocab.indexOf(start));
    const note = judge(line);
    state.out = [...state.out, { line, note }].slice(-MAX_OUT);
    app.print(`${line}  (${note})`, 'ok');
    render();
  }

  // ---------- 저장과 열기 ----------
  function save() {
    const file = toFile({ ...state, name: modelName(), text: w.text, design: w.design, vocab: w.vocab, params: w.params(), curve: history.list });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([file], { type: 'application/json' }));
    link.download = `${modelName().replace(/[\\/:*?"<>|.\x00-\x1f]/g, '_')}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    state.saved = true;
    render();
    app.print(say(`${link.download} 파일로 저장했어요. 브라우저의 다운로드 폴더를 확인해 보세요.`,
      `Saved as ${link.download}. Look in your browser's downloads folder.`));
  }

  async function read(file) {
    // 고른 뒤에 지웠거나 드라이브가 빠진 파일은 읽지 못한다. 빈 글이 되어 모델 파일이 아니라고 알린다.
    const model = file.size > MAX_FILE ? { error: say('파일이 너무 커요. 모델 파일이 맞는지 확인해 주세요.',
      'The file is too large. Please check that it\'s a model file.') } : fromFile(await file.text().catch(() => ''), w);
    state.fileError = '';
    state.incoming = null;
    showPage(DONE);
    if (model.error) {
      state.fileError = say(`${model.error} 지금 모델은 그대로 두었어요.`, `${model.error} Your current model wasn't changed.`);
      app.print(state.fileError, 'warn');
    } else if (state.count > 0 && !state.saved) {
      state.incoming = model;
    } else restore(model);
    render();
  }

  function restore(model) {
    build(model.text, model.design);
    w.setParams(model.params);
    const { name, text, design, hand, first, count, curve } = model;
    Object.assign(state, { name, draftText: text, draftDesign: design, hand, first, count, incoming: null, saved: true });
    state.now = count > 0 ? w.write(WRITE_LEN) : '';
    history.reset(curve[0]);
    curve.slice(1).forEach(history.push);
    $('w-text').value = text;
    $('w-name').value = name;
    app.print(say(`모델을 열었어요: ${name} (${total(count)}번 고침)`, `Opened the model: ${name} (${many(count, 'update')})`));
  }

  // ---------- 그리기 ----------
  // 손실은 글 전체를 다시 계산하므로 한 번만 구한다.
  const status = (loss = w.loss().toFixed(3)) => say(`${player.playing ? '재생 중' : '멈춤'} · 수정 ${state.count}회 · 평균 손실 ${loss}`,
    `${player.playing ? 'Playing' : 'Paused'} · Updates: ${state.count} · Average loss ${loss}`);
  const RENDER = { [DATA]: renderData, [TOKENS]: renderTokens, [DESIGN]: renderDesign, [HAND]: renderHand, [TRAIN]: renderTrain, [LOOK]: renderLook, [DONE]: renderDone };

  function render() {
    RENDER[state.page]();
    renderGuards();
    const { context, attention } = w.design;
    $('w-next').disabled = state.page === DONE;
    $('w-side').textContent = say(`글자 ${w.vocab.length}종 · 앞 ${context}글자 · 어텐션 ${attention ? '있음' : '없음'} · 가중치 ${total(w.params().length)}개`,
      `${w.vocab.length} different letters · looks back ${many(context, 'letter')} · attention ${attention ? 'on' : 'off'} · ${total(w.params().length)} weights`);
    showPlaying($('w-play'), player.playing);
    $('w-lr-value').textContent = rate.value.toFixed(2);
    app.showStatus();
  }

  function renderData() {
    const { letters, kinds, reason } = inspectText(normalizeLines(state.draftText));
    $('w-count').textContent = say(`줄바꿈까지 ${kinds}종 ${letters}개 토큰입니다. (한도 ${WORK_LIMITS.kinds}종 ${WORK_LIMITS.letters}개)`,
      `${many(letters, 'token')} of ${many(kinds, 'kind')}, counting line breaks. (Limit: ${WORK_LIMITS.letters} tokens, ${WORK_LIMITS.kinds} kinds)`);
    $('w-text-error').textContent = !reason ? '' : {
      few: say('서로 다른 글자가 두 종류 이상 있어야 합니다.', 'Use at least two different letters.'),
      long: say(`글이 깁니다. ${letters - WORK_LIMITS.letters}글자를 줄여 주세요.`,
        `The text is too long. Please remove ${many(letters - WORK_LIMITS.letters, 'letter')}.`),
      many: say(`글자 종류가 많습니다. ${kinds - WORK_LIMITS.kinds}종을 줄여 주세요.`,
        `There are too many different letters. Please use ${kinds - WORK_LIMITS.kinds} fewer.`)
    }[reason] + say(' 글을 고치기 전까지는 바로 전에 넣은 글로 학습합니다.', ' Until you fix it, the model keeps using your previous text.');
  }

  // 정답으로 나온 횟수가 많은 글자부터 [번호, 횟수]
  function common() {
    const times = w.vocab.map(() => 0);
    w.problems.forEach(({ target }) => { times[target] += 1; });
    return [...times.entries()].sort((a, b) => b[1] - a[1]).slice(0, HAND_LETTERS);
  }

  function renderTokens() {
    const tokens = [...`\n${w.text}\n`];
    $('w-ids').innerHTML = tokens.slice(0, MAX_SHOWN).map(ch =>
      `<span class="token">${escape(mark(ch))}<small>${w.vocab.indexOf(ch)}</small></span>`).join('') + (tokens.length > MAX_SHOWN ? ' …' : '');
    $('w-tokens').innerHTML = say(`이 글은 <strong>${w.vocab.length}종 ${tokens.length}개</strong> 토큰으로 구성되어 있습니다. `,
      `This text has <strong>${tokens.length} tokens of ${w.vocab.length} different kinds</strong>. `) +
      say(`다음 글자 맞히기 문제는 <strong>${w.problems.length}개</strong>입니다.`,
        `It gives the AI <strong>${many(w.problems.length, 'question')}</strong> of the form "what comes next?"`);
    $('w-common').innerHTML = common().map(([id, times]) => say(`<span><span class="token">${name(id)}</span>${times}번</span>`,
      `<span><span class="token">${name(id)}</span>${many(times, 'time')}</span>`)).join('');
  }

  const choice = (value, label, on, disabled = false) => `<button data-value="${value}" aria-pressed="${on}"${disabled ? ' disabled' : ''}>${label}</button>`;

  function renderDesign() {
    const { context, size, attention } = state.draftDesign;
    $('w-context').innerHTML = CONTEXTS.map(n => choice(n, say(`${n}개`, `${n}`), n === context)).join('');
    $('w-attention').innerHTML = choice(1, say('넣기: 중요한 글자를 더 많이 봄', 'Yes: look more at the letters that matter'), attention, context === 1) + choice(0, say('빼기: 글자를 비교하지 않고 모두 봄',
      'No: use all the letters without comparing them'), !attention);
    $('w-attention-note').hidden = context !== 1;
    $('w-size').innerHTML = SIZES.map(n => choice(n, say(`${n}개`, `${n}`), n === size)).join('');
    $('w-flow').innerHTML = [say(`앞 글자 ${context}개`, `last ${many(context, 'letter')}`), say(`글자마다 숫자 ${size}개`, `${size} numbers for each letter`), attention ? say('어텐션', 'attention') : say('이어 붙이기', 'join together'), say(`글자 ${w.vocab.length}종의 점수`,
      `scores for ${w.vocab.length} letters`), say('확률',
      'probabilities')]
      .map((text, i) => `<span${i === 2 && attention ? ' class="on"' : ''}>${text}</span>`).join('→');
    $('w-params').textContent = total(w.size(state.draftDesign, w.vocab.length));
  }

  function renderHand() {
    $('w-hand-params').textContent = total(w.params().length);
    $('w-start-loss').textContent = state.startLoss.toFixed(3);
    $('w-hand-loss').textContent = w.loss().toFixed(3);
    $('w-tune').hidden = $('w-zero').hidden = state.count > 0;
    $('w-tuned').hidden = state.count === 0;
    $('w-sliders').innerHTML = common().map(([id, times]) => `<label class="tune"><span class="token">${name(id)}</span>` +
      `<input type="range" min="-2" max="4" step="0.1" value="${state.hand[id]}" data-id="${id}">` +
      say(`<output>${state.hand[id].toFixed(1)}</output><span class="muted">${times}번</span></label>`,
        `<output>${state.hand[id].toFixed(1)}</output><span class="muted">×${times}</span></label>`)).join('');
  }

  // 끌고 있는 슬라이더는 다시 만들지 않고 숫자만 바꾼다.
  function setHand(slider) {
    const id = Number(slider.dataset.id);
    state.hand[id] = Number(slider.value);
    w.setBias(id, state.hand[id]);
    slider.nextElementSibling.value = state.hand[id].toFixed(1);
    history.reset({ count: 0, loss: w.loss() });
    $('w-hand-loss').textContent = handLoss().toFixed(3);
    app.showStatus();
  }

  function renderTrain() {
    $('w-problem').textContent = state.problem;
    $('w-loss').textContent = w.loss().toFixed(3);
    $('w-steps').textContent = total(state.count);
    $('w-first').textContent = state.first;
    $('w-now').textContent = state.count === 0 ? say('아직 학습 전입니다', 'Not trained yet') : state.now || `(${NO_LETTERS})`;
    drawCurve(history.list, state.count, [{ value: handLoss(), label: tuned() ? say('손으로 맞춘 손실', 'Loss after tuning by hand') : say('학습 전 손실',
      'Loss before training') }]);
  }

  // ---------- 어텐션 ----------
  function renderLook() {
    const { attention } = w.design;
    if (attention && state.count > 0 && !state.quizzes) {
      state.quizzes = pickQuizzes(w);
      choose(0);
    }
    const why = !attention ? [say('어텐션을 뺀 모델은 어느 글자를 더 볼지 정하지 않습니다. 어텐션을 넣은 모델을 만들면 이 화면을 쓸 수 있습니다.',
      'A model without attention doesn\'t decide which letters to look at more. To use this page, make a model with attention.'), DESIGN]
      : state.count === 0 ? [say('아직 학습 전이라 모델이 어디를 봐야 할지 모릅니다. 먼저 자동 학습을 해 주세요.',
        'The model hasn\'t been trained yet, so it doesn\'t know where to look. Please train it first.'), TRAIN]
        : state.quizzes.length === 0 ? [say('지금 모델로는 만들 수 있는 문제가 없습니다. 바로 앞 글자만 봐도 맞힐 수 있는 글이거나 학습이 부족한 경우입니다. 200번쯤 더 학습시켜 보세요. 그래도 달라지지 않으면 5-5에서 [R] 처음을 눌러 새 시작값으로 다시 학습시키거나, 5-1에서 동물 샘플을 넣어 보세요.',
          'There are no questions to ask with this model. Either the letter right before is always enough in your text, or the model needs more training. Try about 200 more updates. If that doesn\'t help, press [R] Reset in 5-5 to train again from new starting values, or load the Animals sample in 5-1.'), state.count < 200 ? TRAIN : DATA]
          : null;
    $('w-no-quiz').hidden = !why;
    $('w-quiz').hidden = $('w-clear').hidden = Boolean(why);
    if (why) {
      $('w-no-quiz-why').textContent = why[0];
      $('w-no-quiz-go').textContent = say(`5-${why[1] + 1} ${PAGES[why[1]]}로 이동`, `Go to 5-${why[1] + 1} ${PAGES[why[1]]}`);
      $('w-no-quiz-go').dataset.page = why[1];
      return;
    }
    const clues = w.clues(quizNow());
    $('w-quizzes').innerHTML = state.quizzes.map((_, i) => choice(i, say(`문제 ${i + 1}`, `Question ${i + 1}`), i === state.quiz)).join('');
    $('w-letters').innerHTML = clues.map((id, i) => `<button class="token" data-i="${i}">${name(id)}</button>`).join('') + '<span class="token to" id="w-blank"></span>';
    $('w-clues').style.setProperty('--n', clues.length + 1);
    renderPick();
  }

  const quizNow = () => state.quizzes[state.quiz];
  function choose(quiz) {
    state.quiz = quiz;
    clearPick();
  }
  function clearPick() {
    state.shares = state.quizzes.length ? w.clues(quizNow()).map(() => 0) : [];
    state.revealed = false;
  }

  // 비율이 클수록 굵은 선. down이면 글자 아래쪽에 그린다.
  function arcs(ratios, color, down) {
    const n = ratios.length;
    const [UNIT, HIGH] = [58, 96];
    const end = (n + 0.5) * UNIT;
    const lines = ratios.map((r, i) => {
      if (r < 0.01) return '';
      const from = (i + 0.5) * UNIT;
      const bend = HIGH * (n - i) / n * 1.8;
      const [y, top] = down ? [2, 2 + bend] : [HIGH, HIGH - bend];
      return `<path d="M${from} ${y}Q${(from + end) / 2} ${top} ${end} ${y}" fill="none" stroke="var(${color})" stroke-width="${1 + r * 9}" opacity="${0.35 + r * 0.65}"/>`;
    }).join('');
    return `<svg viewBox="0 0 ${(n + 1) * UNIT} ${HIGH + 4}" aria-hidden="true">${lines}</svg>`;
  }

  function prediction(probs, target) {
    const top = [...probs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
    return top.map(([id, p]) => `<div class="tune bars"><span class="token${state.revealed && id === target ? ' to' : ''}">${name(id)}</span>` +
      `<span class="track"><span style="width:${(p * 100).toFixed(1)}%"></span></span><span>${percent(p)}</span></div>`).join('') +
      say(`<p>손실 <strong>${(-Math.log(Math.max(probs[target], 1e-300))).toFixed(3)}</strong></p>`,
        `<p>Loss <strong>${(-Math.log(Math.max(probs[target], 1e-300))).toFixed(3)}</strong></p>`);
  }

  // 고른 비율에 따라 바뀌는 부분. dragged: 끌고 있는 슬라이더(다시 만들지 않는다)
  function renderPick(dragged = null) {
    const problem = quizNow();
    const { target } = w.problems[problem];
    const clues = w.clues(problem);
    const { shares, revealed } = state;
    const chosen = shares.filter(v => v > 0).length;
    const shown = percents(shares);
    const model = w.look(problem);
    const mine = chosen ? w.look(problem, shares) : null;

    [...$('w-letters').querySelectorAll('button')].forEach((el, i) => {
      el.classList.toggle('from', shares[i] > 0);
      el.setAttribute('aria-pressed', shares[i] > 0);
    });
    $('w-blank').textContent = revealed ? mark(w.vocab[target]) : '?';
    $('w-arcs').innerHTML = arcs(shares, '--accent', false);
    $('w-model-arcs').innerHTML = revealed ? arcs(model.ratios, '--ok', true) : '';

    if (dragged) {
      $('w-shares').querySelectorAll('input').forEach(el => {
        if (el !== dragged) el.value = shown[el.dataset.i];
        el.nextElementSibling.value = `${shown[el.dataset.i]}%`;
      });
    } else {
      $('w-shares').innerHTML = clues.map((id, i) => (shares[i] === 0 ? '' : `<label class="tune bars"><span class="token from">${name(id)}</span>` +
        `<input type="range" min="1" max="${chosen > 1 ? 99 : 100}" value="${shown[i]}" data-i="${i}"${chosen > 1 ? '' : ' disabled'}>` +
        `<output>${shown[i]}%</output></label>`)).join('');
    }
    $('w-share-note').textContent = chosen > 1 ? say('한 글자의 비율을 높이면 다른 글자의 비율은 낮아집니다. 합은 항상 100%입니다.',
      'The more you look at one letter, the less you look at the others, because the total is always 100%.')
      : chosen === 1 ? say('한 글자만 선택하면 그 글자를 100% 봅니다. 다른 글자도 선택해 보세요.',
        'With only one letter chosen, it gets 100%. Try choosing another one too.') : '';

    $('w-mine').innerHTML = mine ? prediction(mine.probs, target) : say('<p class="muted">글자를 하나 눌러 보세요.</p>',
      '<p class="muted">Click a letter.</p>');
    $('w-off-clue').hidden = !(mine && Math.log(model.probs[target] / Math.max(mine.probs[target], 1e-300)) >= 1);
    $('w-model').innerHTML = revealed ? prediction(model.probs, target) : say('<p class="muted">먼저 글자를 고른 뒤에 비교해 보세요.</p>',
      '<p class="muted">Choose a letter first, then compare.</p>');
    $('w-reveal-box').hidden = revealed;
    $('w-reveal').disabled = !chosen;
    $('w-look-done').hidden = !revealed;
  }

  function reveal() {
    state.revealed = true;
    renderPick();
    const { ratios } = w.look(quizNow());
    const best = ratios.indexOf(Math.max(...ratios));
    app.print(say(`모델이 가장 많이 본 글자예요: "${mark(w.vocab[w.clues(quizNow())[best]])}" (${percent(ratios[best])})`,
      `The model looked most at "${mark(w.vocab[w.clues(quizNow())[best]])}" (${percent(ratios[best])}).`));
  }

  // ---------- 완성 ----------
  function renderDone() {
    $('w-untrained').hidden = state.count > 0;
    $('w-card-name').textContent = modelName();
    $('w-card').innerHTML = [
      [say('배운 글', 'Trained on'), say(`${w.vocab.length}종 ${w.problems.length + 1}개 토큰`,
        `${w.problems.length + 1} tokens of ${w.vocab.length} kinds`)],
      [say('한 번에 보는 앞 글자', 'Looks back at'), say(`${w.design.context}개`, many(w.design.context, 'letter'))],
      [say('어텐션', 'Attention'), w.design.attention ? say('있음', 'on') : say('없음', 'off')],
      [say('가중치', 'Weights'), say(`${total(w.params().length)}개`, `${total(w.params().length)}`)],
      [say('손으로 맞춘 손실', 'Hand-tuned loss'), tuned() ? `${state.startLoss.toFixed(3)} → ${handLoss().toFixed(3)}` : say('튜닝하지 않음', 'not tuned')],
      [say('학습한 손실', 'Trained loss'), state.count > 0 ? say(`${w.loss().toFixed(3)} (${total(state.count)}번 고침)`,
        `${w.loss().toFixed(3)} (${many(state.count, 'update')})`) : say('아직 없음', 'none yet')]
    ].map(([key, value]) => `<dt>${key}</dt><dd>${value}</dd>`).join('');
    const heads = new Set(w.text.split('\n').map(line => [...line][0]));
    const letters = starts();
    if ($('w-starts').dataset.of !== w.text) { // 누른 단추가 초점을 잃지 않게, 글이 바뀔 때만 새로 그린다
      $('w-starts').dataset.of = w.text;
      $('w-starts').innerHTML = letters.map(ch => `<button class="token${heads.has(ch) ? ' from' : ''}">${escape(ch)}</button>`).join('');
    }
    [...$('w-starts').children].forEach((el, i) => el.setAttribute('aria-pressed', letters[i] === state.start));
    $('w-write').disabled = state.start === null;
    $('w-out').innerHTML = state.out.length === 0 ? say('<span class="muted">위에서 첫 글자를 골라 주세요.</span>',
      '<span class="muted">Pick a first letter above.</span>')
      : state.out.map(({ line, note }) => `<div><span class="head">${escape([...line][0])}</span>${escape([...line].slice(1).join(''))} <span class="muted small">${note}</span></div>`).join('');
    $('w-file-error').textContent = state.fileError;
  }

  // ---------- 단추 ----------
  const on = (id, type, handle) => $(id).addEventListener(type, handle);
  const onButton = (id, handle) => on(id, 'click', event => {
    const button = event.target.closest('button');
    if (button) handle(button);
  });
  $('w-samples').innerHTML = `${say('샘플:', 'Samples:')} ${Object.keys(SAMPLES).map(key => `<button data-sample="${key}">${key}</button>`).join('')}<button data-sample="">${say('비우고 직접 쓰기', 'Clear and write my own')}</button>`;
  onButton('w-samples', ({ dataset }) => {
    $('w-text').value = SAMPLES[dataset.sample] ?? '';
    editText($('w-text').value);
    if (!dataset.sample) $('w-text').focus();
  });
  on('w-text', 'input', event => editText(event.target.value));
  onButton('w-context', ({ dataset }) => editDesign({ context: Number(dataset.value) }));
  onButton('w-attention', ({ dataset }) => editDesign({ attention: dataset.value === '1' }));
  onButton('w-size', ({ dataset }) => editDesign({ size: Number(dataset.value) }));
  document.querySelectorAll('.guard').forEach(box => box.addEventListener('click', event => {
    const action = event.target.closest('button')?.dataset.do;
    if (!action) return;
    if (action === 'save') {
      app.act('save');
      return;
    }
    guards[box.dataset.guard][action]();
    render();
    if (action === 'apply' && box.dataset.guard !== 'file') app.print(say('새 모델을 만들었어요. 5-5에서 다시 학습시켜 주세요.',
      'Made a new model. Train it again in 5-5.'));
  }));

  on('w-sliders', 'input', event => setHand(event.target));
  on('w-sliders', 'change', () => app.print(say(`기본 점수를 손으로 고쳤어요. 평균 벌점(손실) ${state.startLoss.toFixed(3)}점 → ${handLoss().toFixed(3)}점`,
    `You changed the base scores by hand. Average loss ${state.startLoss.toFixed(3)} → ${handLoss().toFixed(3)}`)));
  on('w-zero', 'click', () => {
    state.hand = w.vocab.map(() => 0);
    state.hand.forEach((value, i) => w.setBias(i, value));
    history.reset({ count: 0, loss: w.loss() });
    render();
  });
  on('w-untrain', 'click', () => app.act('reset'));
  on('w-next', 'click', () => app.act('step'));
  on('w-train', 'click', () => app.act('train', 200));
  on('w-play', 'click', () => app.act(player.playing ? 'stop' : 'play'));
  on('w-reset', 'click', () => app.act('reset'));

  on('w-no-quiz-go', 'click', event => app.act('go', `5-${Number(event.target.dataset.page) + 1}`));
  onButton('w-quizzes', ({ dataset }) => {
    choose(Number(dataset.value));
    renderLook();
  });
  onButton('w-letters', ({ dataset }) => {
    state.shares = toggleShare(state.shares, Number(dataset.i));
    renderPick();
  });
  on('w-shares', 'input', event => {
    state.shares = setShare(state.shares, Number(event.target.dataset.i), Number(event.target.value) / 100);
    renderPick(event.target);
  });
  on('w-reveal', 'click', reveal);
  on('w-clear', 'click', () => {
    clearPick();
    renderPick();
  });

  $('w-name').maxLength = MAX_NAME;
  on('w-name', 'input', event => {
    state.name = event.target.value;
    renderDone();
  });
  onButton('w-starts', button => app.act('write', button.textContent));
  on('w-write', 'click', () => app.act('write', state.start));
  on('w-save', 'click', () => app.act('save'));
  on('w-open', 'click', () => app.act('open'));
  on('w-file', 'change', event => {
    const [file] = event.target.files;
    event.target.value = ''; // 같은 파일을 다시 골라도 열린다
    if (file) read(file);
  });

  build(state.draftText, state.draftDesign);
  $('w-text').value = state.draftText;
  $('w-name').value = state.name;
  showPages(STAGE, DATA);
  return {
    ownText: true,
    openPage, pages: PAGES, onText() {}, render, step, togglePlay, reset, train, write, setRate: rate.set,
    resetKey: () => state.page === TRAIN, // 다른 화면에서 R(ㄱ)을 잘못 눌러 학습한 모델을 잃지 않게 한다
    save, open:() => $('w-file').click(), playing: () => player.playing, pause: player.pause, status
  };
}
