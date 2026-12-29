// 2·3단계가 함께 쓰는 진행: 카드 6장을 한 장씩 넘기기, 연속 재생, 손실 곡선, 글쓰기.
//
// p는 요소 id 앞에 붙는 글자다(2단계 n, 3단계 a). 단계마다 다른 그림은 view가 그린다.
const LAST = 5; // 여섯 번째 카드에서 파라미터를 고친다

const netControls = p => `
  <div class="keys">
    <button id="${p}-step">[Space] 다음 계산</button>
    <button id="${p}-play" aria-pressed="false">[P] 연속 재생</button>
    <button id="${p}-reset">[R] 처음으로</button>
    <label>속도 <select id="${p}-speed">
      <option value="1">초당 1회</option><option value="10" selected>초당 10회</option><option value="60">초당 60회</option>
    </select></label>
    <label>학습률 <input type="range" class="lr" id="${p}-lr" min="-2" max="1" step="0.05" value="-0.3">
      <output class="lr-value" id="${p}-lr-value"></output></label>
  </div>
  <p id="${p}-lr-warning" class="warn" hidden>학습률이 큽니다. 손실이 튀거나 덜 배운 채로 멈출 수 있습니다.</p>
  <p id="${p}-tokens" class="tokens" aria-label="학습하는 글"></p>
  <p class="legend"><span class="token from">보라 테두리</span> 지금 보는 글자 <span class="token to">초록 테두리</span> 맞혀야 할 정답 글자 <span>· 글자를 누르면 위치가 바뀝니다</span></p>
  <p id="${p}-mode"></p>
  <p id="${p}-story" class="story"></p>
  <p class="legend">카드 속 숫자 칸 <span class="swatch pos">파랑</span> 양수(+) <span class="swatch neg">빨강</span> 음수(−)</p>`;

const netResult = p => `
  <section class="box"><h3>평균 손실</h3>
    <div class="loss-area">
      <div>
        <p class="num" id="${p}-mean-loss"></p>
        <p>수정 <span id="${p}-count"></span>회</p>
        <div id="${p}-loss-extra"></div>
      </div>
      <div><div class="curve" id="${p}-curve"></div><p id="${p}-curve-tip" class="muted curve-tip"></p></div>
    </div>
    <p id="${p}-loss-why"></p>
  </section>
  <h2 class="prompt">글 써보기</h2>
  <div class="keys">
    <label>시작 글자 <select id="${p}-start"></select></label>
    <button id="${p}-generate">이어 쓰기</button>
    <span id="${p}-write-note" class="muted">아직 공부 전이에요. 먼저 [P]로 50회쯤 공부시킨 뒤 눌러 보세요.</span>
  </div>
  <p><span class="muted">학습 전 </span><span id="${p}-sample-before"></span></p>
  <p><span class="muted">지금 &nbsp; &nbsp;</span><span id="${p}-sample-after" class="ok"></span></p>
  <p id="${p}-stop-reason" class="muted"></p>`;

function createNetChapter({ p, root, lm, app, net, view, lrWarning }) {
  const TOO_LARGE = 1000; // 손실이나 파라미터가 이보다 커지면 발산한 것으로 본다
  const el = id => $(`${p}-${id}`);
  el('controls').innerHTML = netControls(p);
  el('result').innerHTML = netResult(p);

  // view 'step': 위치 하나를 카드 한 장씩, 'all': 고른 위치의 지금 값을 카드 전체에
  const state = {
    view: 'step', pos: 0, stage: -1, before: null, after: null,
    count: 0, firstLoss: 0, firstSamples: [], problem: ''
  };
  const history = createLog(MAX_POINTS);
  const learningRate = () => 10 ** Number(el('lr').value);
  const lrText = () => rateText(learningRate());
  const name = i => (i === lm.vocab.length ? '∅' : escape(show(lm.vocab[i])));
  const drawCurve = createCurve(el('curve'), el('curve-tip'), '한 위치로 수정');
  const player = createPlayer({ speed: () => Number(el('speed').value), tick, render });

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
    Object.assign(state, {
      view: 'step', pos: Math.min(3, lm.pairs.length - 1), stage: -1, before: null, after: null, count: 0, problem: ''
    });
    state.firstLoss = net().meanLoss();
    history.reset({ count: 0, loss: state.firstLoss, single: false });
    state.firstSamples = lm.vocab.map((_, i) => net().generate(i, SAMPLE_LEN));
    el('sample-after').textContent = '';
    el('stop-reason').textContent = '';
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
  function train(update, single) {
    const before = net().params();
    update();
    if (net().meanLoss() <= TOO_LARGE && net().params().every(v => Math.abs(v) <= TOO_LARGE)) {
      record(single);
      return;
    }
    before.forEach((value, i) => net().setParam(i, value));
    player.pause();
    state.problem = TOO_BIG;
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
      train(() => net().stepOne(state.pos, learningRate()), true);
      state.after = { ...snapshot(), lr: lrText() };
    }
    render();
  }

  // 위치를 고르면 단계별 계산을 멈추고 그 위치의 지금 값을 보여준다. 재생 중에도 고를 수 있다.
  function select(pos) {
    Object.assign(state, { view: 'all', pos: Math.min(Math.max(pos, 0), lm.pairs.length - 1) });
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
    } else {
      Object.assign(state, { view: 'all', problem: '' });
      player.start();
    }
    render();
  }

  function tick() {
    train(() => net().stepAll(learningRate(), 1), false);
  }

  function reset() {
    net().reset(newSeed());
    resetProgress();
    render();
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
    // 재생 중에도 누를 수 있도록 단추를 새로 만들지 않고 모양만 바꾼다.
    [...el('tokens').children].forEach((button, i) => {
      const ratio = i <= d.pos ? view.seen(d, i) : null; // null이면 보지 않는 글자
      button.classList.toggle('to', i === d.pos + 1);
      button.toggleAttribute('data-seen', ratio !== null);
      button.style.background = ratio === null ? '' : `color-mix(in srgb, var(--accent) ${(ratio * 75).toFixed(1)}%, var(--bg))`;
    });
    el('mode').textContent = state.problem || `위치 ${d.pos + 1}/${lm.pairs.length}: ${view.describe(d)}` +
      (stepping ? '' : ' 글자를 누르면 다른 위치를 볼 수 있습니다.');
    el('mode').className = state.problem ? 'warn' : '';
    el('story').textContent = state.problem ? ''
      : !stepping ? story.overall(state.count, state.firstLoss, d.mean)
        : stage === -1 ? story.start : view.tell(d, stage, state.after);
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
    el('sample-before').textContent = state.firstSamples[Number(el('start').value)];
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
      : state.view === 'step' ? '<div class="muted">아직 고치지 않았습니다</div>'
        : `<div>평균 손실 ${d.mean.toFixed(3)}</div><div class="muted">연속 재생은 모든 위치의 평균 기울기로 고칩니다</div>`);
  }

  // ---------- 단추 ----------
  el('step').addEventListener('click', step);
  el('play').addEventListener('click', togglePlay);
  el('reset').addEventListener('click', reset);
  el('lr').addEventListener('input', render);
  el('tokens').addEventListener('click', event => {
    const token = event.target.closest('button');
    if (token) select(Number(token.dataset.i) - 1);
  });
  el('start').addEventListener('change', () => {
    el('sample-after').textContent = '';
    el('stop-reason').textContent = '';
    render();
  });
  el('generate').addEventListener('click', () => {
    const text = net().generate(Number(el('start').value), SAMPLE_LEN);
    el('sample-after').textContent = text;
    el('stop-reason').textContent = stopReason(lm, text);
  });

  return { onText, render, step, togglePlay, reset, pause: player.pause, status, select, edited, state, name };
}
