// 2·3단계가 함께 쓰는 진행: 작은 화면 넘기기, 카드 6장을 한 장씩 계산하기, 연속 재생, 손실 곡선, 글쓰기.
//
// p는 요소 id 앞에 붙는 글자다(2단계 n, 3단계 a). 단계마다 다른 그림은 view가 그린다.
const LAST = 5; // 여섯 번째 카드에서 파라미터를 고친다

// 두 단계 모두 화면이 여덟 개다: 도입(0), 계산(1~5), 바뀌는 모습(6), 평균 손실(7)
const [NET_FIX, NET_MEAN] = [5, 7];

// 우측 패널에 놓는 조작. guides는 화면마다 한 줄이다.
const netControls = (p, guides) => `
  ${guides.map((text, i) => `<p class="guide" data-pages="${i}">${text}</p>`).join('')}
  <div class="keys">
    <button id="${p}-step">[Space] 다음</button>
    <button id="${p}-play" aria-pressed="false">[P] 재생</button>
    <button id="${p}-reset">[R] 처음</button>
  </div>
  <div class="keys" data-pages="6 7">
    <button id="${p}-train">50회 학습</button>
    <label>속도 <select id="${p}-speed">
      <option value="1">초당 1회</option><option value="10" selected>초당 10회</option><option value="60">초당 60회</option>
    </select></label>
  </div>
  <div data-pages="5 6 7">
    <label class="slide">학습률 <input type="range" id="${p}-lr" min="-2" max="1" step="0.05" value="-0.3">
      <output id="${p}-lr-value"></output></label>
    <p id="${p}-lr-warning" class="warn small" hidden>학습률이 높습니다. 손실이 갑자기 커지거나 충분히 내려가지 않을 수 있습니다.</p>
    <p id="${p}-problem" class="warn small"></p>
  </div>
  <div class="group" data-pages="7">
    <div class="keys">
      <label>시작 글자 <select id="${p}-start"></select></label>
      <button id="${p}-generate">이어 쓰기</button>
    </div>
    <p id="${p}-write-note" class="muted small">아직 공부 전이에요. 먼저 [50회 학습]을 누른 뒤 써 보세요.</p>
  </div>`;

// 중앙에 놓는 지금 위치
const netNow = p => `
  <p id="${p}-tokens" class="tokens" aria-label="학습하는 글"></p>
  <p class="legend"><span class="token from">보라 테두리</span> 지금 보는 글자 <span class="token to">초록 테두리</span> 맞혀야 할 정답 글자 <span>· 글자를 누르면 위치가 바뀝니다</span></p>
  <p id="${p}-mode"></p>
  <p class="legend">숫자의 배경색 <span class="swatch pos">파랑</span> 양수(+) <span class="swatch neg">빨강</span> 음수(−)</p>`;

const netResult = p => `
  <section class="box"><h3>예시 문구를 보면</h3>
    <div class="loss-area">
      <div>
        <p class="num" id="${p}-mean-loss"></p>
        <p>수정 <span id="${p}-count"></span>회</p>
        <div id="${p}-loss-extra"></div>
      </div>
      <div><div class="curve" id="${p}-curve"></div><p id="${p}-curve-tip" class="muted curve-tip"></p></div>
    </div>
    <p id="${p}-loss-why"></p>
  </section>`;

function createNetChapter({ p, root, lm, app, net, view, lrWarning }) {
  const TOO_LARGE = 1000; // 손실이나 파라미터가 이보다 커지면 발산한 것으로 본다
  const el = id => $(`${p}-${id}`);
  const { pages, pageOf } = view; // pageOf: 카드 번호 → 화면 번호
  const stageIndex = Number(root.dataset.for);
  let page = 0;
  el('controls').innerHTML = netControls(p, view.guides);
  el('now').innerHTML = netNow(p);
  el('result').innerHTML = netResult(p);

  // view 'step': 위치 하나를 카드 한 장씩, 'all': 고른 위치의 지금 값을 카드 전체에
  const state = {
    view: 'step', pos: 0, stage: -1, before: null, after: null,
    count: 0, firstLoss: 0, firstSamples: [], problem: ''
  };
  const history = createLog(MAX_POINTS);
  const rate = createRate(el('lr'), app, render);
  const learningRate = () => rate.value;
  const lrText = () => rateText(learningRate());
  const name = i => (i === lm.vocab.length ? '∅' : escape(show(lm.vocab[i])));
  const drawCurve = createCurve(el('curve'), el('curve-tip'), '한 위치로 수정');
  const player = createPlayer({ speed: () => Number(el('speed').value), tick, render });
  const written = createWritten(el('written'));

  // ---------- 화면(작은 메뉴) ----------
  const isStep = number => pageOf.includes(number);
  const lastCard = number => pageOf.lastIndexOf(number);

  function showPage(next) {
    page = next;
    showPages(stageIndex, page);
  }

  // 계산 화면은 거기까지 계산한 상태로 맞춘다. 파라미터는 바꾸지 않으므로 수정은 직접 눌러야 한다.
  function calculateTo(next) {
    player.pause();
    Object.assign(state, { view: 'step', stage: Math.min(lastCard(next), LAST - 1), before: snapshot(), after: null, problem: '' });
  }

  function openPage(next) {
    if (isStep(next)) {
      const fixed = state.view === 'step' && state.stage === LAST; // 고친 뒤 돌아봐도 방금 한 계산이 그대로 보인다
      if (!fixed) calculateTo(next);
    }
    showPage(next);
    render();
    if (!isStep(next)) return;
    if (next === NET_FIX && state.stage < LAST) app.print('[Space]를 누르면 숫자를 실제로 고쳐요.');
    else app.print(view.tell(state.before, lastCard(next), state.after));
  }

  // 반복 학습을 시작하면 결과가 보이는 화면으로 옮긴다. 글자의 자리와 어텐션 표는 바뀌는 모습이 보이므로 그대로 둔다.
  function showProgress() {
    if (page <= NET_FIX) showPage(NET_MEAN);
  }

  const snapshot = () => ({
    ...net().inspect(state.pos),
    pos: state.pos,
    target: lm.pairs[state.pos][1],
    loss: net().positionLoss(state.pos),
    mean: net().meanLoss(),
    params: net().params(),
    grad: net().positionGrad(state.pos)
  });

  function resetProgress() {
    player.pause();
    if (isStep(page)) showPage(pageOf[0]);
    Object.assign(state, {
      view: 'step', pos: Math.min(3, lm.pairs.length - 1), stage: -1, before: null, after: null, count: 0, problem: ''
    });
    state.firstLoss = net().meanLoss();
    history.reset({ count: 0, loss: state.firstLoss, single: false });
    state.firstSamples = lm.vocab.map((_, i) => net().generate(i, SAMPLE_LEN));
    written.clear();
    view.onReset?.();
  }

  function onText() {
    resetProgress();
    el('tokens').innerHTML = [...app.text()].map((ch, i) =>
      `<button class="token" data-i="${i}">${escape(show(ch))}</button>`).join('');
    el('start').innerHTML = lm.vocab.map((_, i) => `<option value="${i}">${name(i)}</option>`).join('');
  }

  function record(single) {
    state.count += 1;
    history.push({ count: state.count, loss: net().meanLoss(), single });
    view.onRecord?.(state.count);
  }

  // 고친 뒤 숫자가 끝없이 커지면 고치기 전으로 되돌리고 멈춘다. NaN도 여기서 걸린다.
  function apply(update, single) {
    const before = net().params();
    update();
    if (net().meanLoss() <= TOO_LARGE && net().params().every(v => Math.abs(v) <= TOO_LARGE)) {
      record(single);
      return;
    }
    before.forEach((value, i) => net().setParam(i, value));
    player.pause();
    state.problem = TOO_BIG;
    app.print(TOO_BIG, 'warn');
  }

  function step() {
    player.pause();
    if (state.view !== 'step') {
      Object.assign(state, { view: 'step', stage: -1 });
    } else if (state.stage === LAST) {
      Object.assign(state, { stage: -1, pos: (state.pos + 1) % lm.pairs.length });
    }
    state.stage += 1;
    state.problem = '';
    if (state.stage === 0) state.before = snapshot();
    if (state.stage === LAST) {
      apply(() => net().stepOne(state.pos, learningRate()), true);
      state.after = { ...snapshot(), lr: lrText() };
    }
    // 새 화면은 맨 위의 설명부터 읽게 두고, 보던 화면에서 계산했을 때만 카드가 보이게 옮긴다.
    const moved = page !== pageOf[state.stage];
    if (moved) showPage(pageOf[state.stage]);
    render();
    if (!moved) revealStage(root);
    if (!state.problem) app.print(view.tell(state.before, state.stage, state.after));
  }

  function train(times) {
    player.pause();
    Object.assign(state, { view: 'all', problem: '' });
    showProgress();
    trainFor(times, { player, app, info: () => ({ count: state.count, loss: net().meanLoss() }) });
    render();
  }

  function write(ch) {
    if (ch !== null) el('start').value = lm.vocab.indexOf(ch);
    const start = Number(el('start').value);
    const text = net().generate(start, SAMPLE_LEN);
    printSample(app, lm, state.firstSamples[start], text);
    written.add(text, state.count, stopReason(lm, text));
  }

  // 계산 화면에서 위치를 고르면 그 위치를 이 화면까지 계산해 보여준다. 어텐션 표에서는 재생 중에도 고를 수 있다.
  function select(pos) {
    state.pos = Math.min(Math.max(pos, 0), lm.pairs.length - 1);
    if (isStep(page)) calculateTo(page);
    else state.view = 'all';
    render();
  }

  // 손으로 파라미터를 바꾼 뒤의 처리
  function edited() {
    player.pause();
    state.view = 'all';
    history.list.at(-1).loss = net().meanLoss();
    render();
  }

  function togglePlay() {
    if (player.playing) {
      player.pause();
      app.print(story.overall(state.count, state.firstLoss, net().meanLoss()));
    } else {
      Object.assign(state, { view: 'all', problem: '' });
      showProgress();
      player.start();
    }
    render();
  }

  function tick() {
    apply(() => net().stepAll(learningRate(), 1), false);
  }

  function reset() {
    net().reset(newSeed());
    resetProgress();
    render();
    app.print(`처음으로 돌아갔어요. ${story.start}`);
  }

  // ---------- 그리기 ----------
  const status = () => `${player.playing ? '재생 중' : '멈춤'} · 수정 ${state.count}회 · 평균 손실 ${net().meanLoss().toFixed(3)}`;

  function render() {
    const stepping = state.view === 'step';
    const d = !stepping || state.stage === -1 ? snapshot() : state.before;
    const stage = stepping ? state.stage : LAST + 1;
    const fixed = stepping && stage === LAST;

    root.querySelectorAll('.stage').forEach((card, i) => {
      card.classList.toggle('now', i === stage);
      card.classList.toggle('todo', i > stage);
    });
    // 재생 중에도 누를 수 있도록 버튼을 새로 만들지 않고 모양만 바꾼다.
    [...el('tokens').children].forEach((button, i) => {
      const ratio = i <= d.pos ? view.seen(d, i) : null; // null이면 보지 않는 글자
      button.classList.toggle('to', i === d.pos + 1);
      button.toggleAttribute('data-seen', ratio !== null);
      button.style.background = ratio === null ? '' : `color-mix(in srgb, var(--accent) ${(ratio * 75).toFixed(1)}%, var(--bg))`;
    });
    el('mode').textContent = `위치 ${d.pos + 1}/${lm.pairs.length}: ${view.describe(d)}`;
    el('problem').textContent = state.problem;
    el('fix-now').textContent = fixed ? '[Space] 다음 위치로 다시' : '[Space] 숫자 고치기';
    showPlaying(el('play'), player.playing);
    el('lr-value').textContent = lrText();
    el('lr-warning').hidden = learningRate() < lrWarning;

    renderShared(d, fixed);
    view.render(d, { fixed, after: state.after, lr: fixed ? state.after.lr : lrText() });

    const bigram = lm.lossFloor();
    el('mean-loss').textContent = net().meanLoss().toFixed(3);
    el('count').textContent = state.count;
    el('write-note').hidden = state.count > 0;
    drawCurve(history.list, state.count, [{ value: bigram, label: '1단계의 한계' }, ...view.lines()]);
    app.showStatus();
  }

  // 예측, 손실, 수정 카드는 두 단계가 같다.
  function renderShared(d, fixed) {
    const p = d.probs[d.target];
    el('probs').innerHTML = lm.vocab.map((ch, i) =>
      `<div class="${i === d.target ? 'ok' : ''}">${escape(cell(ch))} ${bar(d.probs[i])} ${percent(d.probs[i]).padStart(6)}</div>`).join('');
    el('loss-label').textContent = `정답 "${show(lm.vocab[d.target])}"에 준 확률로 계산합니다`;
    el('pos-loss').textContent = d.loss.toFixed(3);
    el('loss-numbers').innerHTML = formula(mi('L') + mo('=') +
      (p >= 0.001 ? mo('−') + mi('ln') + mo('(') + mn(p.toFixed(3)) + mo(')') + mo('≈') : '') + mn(d.loss.toFixed(3)));
    el('fix').innerHTML = `<div class="muted">파라미터 ${d.params.length}개를 한꺼번에 고칩니다</div>` + (fixed
      ? `<div>이 위치의 손실 ${d.loss.toFixed(3)} → <span class="ok">${state.after.loss.toFixed(3)}</span></div>` +
        `<div>평균 손실 ${d.mean.toFixed(3)} → ${state.after.mean.toFixed(3)}</div>`
      : '<div class="muted">아직 고치지 않았습니다. [Space]를 누르면 고칩니다.</div>');
    const groups = view.groups(lm.vocab.length);
    el('sizes').innerHTML = '<tr><th>종류</th><th>계산</th><th>개수</th></tr>' +
      groups.map(([label, rows, columns]) => `<tr><th>${label}</th><td>${columns === 1 ? '' : `${rows} × ${columns}`}</td><td data-value="${rows * columns}">${rows * columns}</td></tr>`).join('') +
      `<tr><th>합</th><td></td><td class="ok">${d.params.length}</td></tr>`;
  }

  // ---------- 버튼 ----------
  el('step').addEventListener('click', () => app.act('step'));
  el('fix-now').addEventListener('click', () => app.act('step'));
  el('play').addEventListener('click', () => app.act(player.playing ? 'stop' : 'play'));
  el('reset').addEventListener('click', () => app.act('reset'));
  el('train').addEventListener('click', () => app.act('train', 50));
  el('generate').addEventListener('click', () => app.act('write', lm.vocab[el('start').value]));
  el('tokens').addEventListener('click', event => {
    const token = event.target.closest('button');
    if (token) select(Number(token.dataset.i) - 1);
  });

  showPage(0);
  return {
    openPage, pages, hidesText: () => page !== 0, onText, render, step, togglePlay, reset, train, write, setRate: rate.set,
    playing: () => player.playing, pause: player.pause, status, select, edited, state, name
  };
}
