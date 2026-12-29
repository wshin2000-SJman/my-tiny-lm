// 1단계 화면: 앞 글자 하나로 다음 글자를 맞힌다. 계산은 모두 TinyLM(Rust)이 한다.
function createBigram(lm, app) {
  const LR_WARNING = 7; // 글에 따라 이쯤부터 손실이 튀기 시작한다
  const SLIDER_LIMIT = 5;

  // view: 네 카드에 무엇을 보여줄지.
  //   'step' 글자 쌍 하나를 단계별로, 'all' 고른 행을 모든 글자 쌍의 평균 기준으로
  const state = {
    view: 'step', pair: 0, stage: -1, before: null, after: null,
    row: 0, col: 0, handLoss: null,
    count: 0, firstLoss: 0, firstSamples: [], problem: ''
  };
  const history = createLog(MAX_POINTS);

  const rate = createRate($('lr'), app, render);
  const learningRate = () => rate.value;
  const lrText = () => rateText(learningRate());
  const name = i => escape(show(lm.vocab[i]));
  const drawCurve = createCurve($('curve'), $('curve-tip'), '글자 쌍 하나로 수정');
  const player = createPlayer({ speed: () => Number($('speed').value), tick, render });

  // ---------- 상태 바꾸기 ----------
  function resetProgress() {
    player.pause();
    Object.assign(state, { view: 'step', pair: 0, stage: -1, before: null, after: null, count: 0, handLoss: null, problem: '' });
    [state.row, state.col] = lm.pairs[0];
    state.firstLoss = lm.meanLoss();
    history.reset({ count: 0, loss: state.firstLoss, single: false });
    state.firstSamples = lm.vocab.map((_, i) => lm.generate(i, SAMPLE_LEN));
  }

  function onText() {
    resetProgress();
    buildTable();
    $('start').innerHTML = lm.vocab.map((_, i) => `<option value="${i}">${name(i)}</option>`).join('');
  }

  function record(single) {
    state.count += 1;
    history.push({ count: state.count, loss: lm.meanLoss(), single });
  }

  const snapshot = () => ({
    probs: lm.probs(lm.pairs[state.pair][0]),
    grad: lm.pairGrad(state.pair),
    weights: lm.weights(),
    loss: lm.pairLoss(state.pair),
    mean: lm.meanLoss()
  });

  function step() {
    player.pause();
    if (state.view !== 'step') {
      Object.assign(state, { view: 'step', stage: -1 });
    } else if (state.stage === 3) {
      Object.assign(state, { stage: -1, pair: (state.pair + 1) % lm.pairs.length });
    }
    state.stage += 1;
    if (state.stage === 0) {
      state.before = snapshot();
      [state.row, state.col] = lm.pairs[state.pair];
    }
    if (state.stage === 3) {
      lm.stepPair(state.pair, learningRate());
      state.after = { ...snapshot(), lr: lrText() };
      state.handLoss = null;
      record(true);
    }
    render();
    revealStage($('ch1'));
    app.print(tell(cardData()));
  }

  function setWeight(value) {
    player.pause();
    const before = lm.meanLoss();
    lm.setWeight(state.row, state.col, value);
    state.handLoss ??= before; // 칸을 고른 뒤의 변화 전체를 보여준다
    history.list.at(-1).loss = lm.meanLoss();
    state.view = 'all';
    render();
  }

  function select(row, col) {
    Object.assign(state, { row, col, handLoss: null });
    // 단계별로 보던 계산을 지우지 않도록, 아직 아무 단계도 시작하지 않았을 때만 카드를 바꾼다.
    if (state.view === 'step' && state.stage === -1) state.view = 'all';
    render();
  }

  function togglePlay() {
    if (player.playing) {
      player.pause();
      app.print(story.overall(state.count, state.firstLoss, lm.meanLoss()));
    } else {
      Object.assign(state, { view: 'all', handLoss: null, problem: '' });
      player.start();
    }
    render();
  }

  function train(times) {
    player.pause();
    Object.assign(state, { view: 'all', handLoss: null, problem: '' });
    trainFor(times, { player, app, info: () => ({ count: state.count, loss: lm.meanLoss() }) });
    render();
  }

  function write(ch) {
    if (ch !== null) $('start').value = lm.vocab.indexOf(ch);
    const start = Number($('start').value);
    printSample(app, lm, state.firstSamples[start], lm.generate(start, SAMPLE_LEN));
  }

  function tick() {
    lm.stepAll(learningRate(), 1);
    record(false);
    if (Number.isFinite(history.list.at(-1).loss)) return;
    player.pause();
    state.problem = TOO_BIG;
    app.print(TOO_BIG, 'warn');
  }

  function reset() {
    lm.reset(newSeed());
    resetProgress();
    render();
    app.print(`처음으로 돌아갔어요. ${story.start}`);
  }

  // ---------- 그리기 ----------
  function render() {
    renderControls();
    renderCards();
    renderTable();
    renderHand();
    renderLoss();
    $('write-note').hidden = state.count > 0;
    app.showStatus();
  }

  const status = () => `${player.playing ? '재생 중' : '멈춤'} · 수정 ${state.count}회 · 평균 손실 ${lm.meanLoss().toFixed(3)}`;

  function renderControls() {
    const [from, to] = [state.pair, state.pair + 1];
    const stepping = state.view === 'step';
    const vocab = lm.vocab;
    $('tokens').innerHTML = [...app.text()].map((ch, i) => {
      const mark = !stepping ? '' : i === from ? ' from' : i === to ? ' to' : '';
      return `<span class="token${mark}">${escape(show(ch))}</span>`;
    }).join('');
    const [a, b] = lm.pairs[state.pair];
    $('mode').textContent = state.problem || (stepping
      ? `글자 쌍 ${state.pair + 1}/${lm.pairs.length}: "${show(vocab[a])}" 다음에 "${show(vocab[b])}"`
      : `모든 글자 쌍의 평균으로 봅니다. 카드에는 "${show(vocab[state.row])}" 행이 보입니다.`);
    $('mode').className = state.problem ? 'warn' : '';
    showPlaying($('play'), player.playing);
    $('lr-value').textContent = lrText();
    $('lr-warning').hidden = learningRate() < LR_WARNING;
  }

  // 네 카드에 필요한 값을 한 모양으로 모은다.
  function cardData() {
    const v = lm.vocab.length;
    if (state.view === 'step') {
      const [row, target] = lm.pairs[state.pair];
      const now = state.stage === -1 ? snapshot() : state.before;
      return { row, col: target, target, stage: state.stage, ...now };
    }
    const { row, col } = state;
    return {
      row, col, target: null, stage: 4,
      probs: lm.probs(row), grad: lm.meanGrad().slice(row * v, row * v + v),
      weights: lm.weights(), loss: lm.meanLoss()
    };
  }

  function renderCards() {
    const d = cardData();
    const v = lm.vocab.length;
    const single = d.target !== null;
    const { col } = d;
    const p = d.probs[col];
    const w = d.weights[d.row * v + col];
    const g = d.grad[col];
    const rows = line => lm.vocab.map((ch, i) =>
      `<div class="${i === col ? 'ok' : ''}">${escape(cell(ch))} ${line(i)}</div>`).join('');

    document.querySelectorAll('#ch1 .stage').forEach((el, i) => {
      el.classList.toggle('now', i === d.stage);
      el.classList.toggle('todo', i > d.stage);
    });

    $('card-probs').innerHTML = rows(i => `${bar(d.probs[i])} ${percent(d.probs[i]).padStart(6)}`);
    // 반올림한 숫자로 검산하면 끝자리가 다를 수 있어 결과 앞에는 ≈를 쓴다.
    // 가중치가 아주 크면 e의 거듭제곱을 숫자로 적을 수 없어 결과만 보여준다.
    $('probs-numbers').innerHTML = formula(sub('p', name(col)) + mo('=') +
      (Math.abs(w) <= 20 && p >= 0.001
        ? `<mfrac><msup><mi>e</mi>${mn(plain(w, 2))}</msup>${mn((Math.exp(w) / p).toFixed(2))}</mfrac>` + mo('≈')
        : '') + mn(p.toFixed(3)));

    $('loss-label').textContent = single ? `정답 "${show(lm.vocab[col])}"에 준 확률로 계산합니다` : '모든 글자 쌍의 평균입니다';
    $('pair-loss').textContent = d.loss.toFixed(3);
    $('loss-numbers').innerHTML = !single ? '' : formula('<mi>L</mi>' + mo('=') +
      (p >= 0.001 ? `${mo('−')}<mi>ln</mi>${mo('(')}${mn(p.toFixed(3))}${mo(')')}${mo('≈')}` : '') + mn(d.loss.toFixed(3)));

    $('grad-label').textContent = single ? '예측 확률에서 정답을 뺍니다' : '모든 글자 쌍의 기울기를 평균 냅니다';
    $('card-grad').innerHTML = rows(i => {
      const flat = Math.abs(d.grad[i]) < 0.0005;
      return `${signed(d.grad[i], 3)}  ${flat ? '· 그대로' : d.grad[i] < 0 ? '↑ 올린다' : '↓ 내린다'}`;
    });
    $('grad-numbers').innerHTML = !single ? '' : formula(
      mn(p.toFixed(3)) + mo('−') + mn(1) + mo('=') + mn(plain(Number(p.toFixed(3)) - 1)));

    const next = w - learningRate() * g;
    const fixed = single && d.stage === 3;
    const newWeight = fixed ? state.after.weights[d.row * v + col] : next;
    $('card-fix').innerHTML =
      `<div class="muted">가중치 "${name(d.row)}→${name(col)}"</div><div>${signed(w, 3)} → <span class="ok">${signed(newWeight, 3)}</span></div>` +
      (fixed
        ? `<div class="muted">이 글자 쌍의 손실</div><div>${d.loss.toFixed(3)} → <span class="ok">${state.after.loss.toFixed(3)}</span></div>` +
          `<div class="muted">평균 손실</div><div>${d.mean.toFixed(3)} → ${state.after.mean.toFixed(3)}</div>`
        : `<div class="muted">다음에 고칠 값입니다</div>`);
    $('fix-numbers').innerHTML = formula(
      mn(plain(w)) + mo('−') + mn(fixed ? state.after.lr : lrText()) + mo('×') + mo('(') + mn(plain(g, learningRate() < 10 ? 3 : 5)) + mo(')') + mo('≈') + mn(plain(newWeight)));
    $('mean-rose').hidden = !(fixed && state.after.mean > d.mean);
  }

  function tell(d) {
    const [a, b] = [show(lm.vocab[d.row]), show(lm.vocab[d.target])];
    const p = d.probs[d.target];
    switch (d.stage) {
      case 0: return `AI가 "${a}" 다음 글자를 찍어 봤어요. 정답 "${b}"에 준 확률은 ${percent(p)}예요.`;
      case 1: return story.loss(p, d.loss);
      case 2: return `벌점을 줄이려면 "${a}→${b}" 점수는 올리고, 다른 글자 점수는 조금씩 깎아야 해요.` +
        (isEasy() ? '' : ` (정답의 기울기 ${signed(d.grad[d.target], 3)})`);
      case 3: return `"${a}→${b}" 점수를 실제로 고쳤어요! ${story.fixed(p, state.after.probs[d.target])}`;
    }
  }

  function buildTable() {
    const v = lm.vocab.length;
    const head = '<tr><th></th>' + lm.vocab.map((_, c) => `<th scope="col">${name(c)}</th>`).join('') + '</tr>';
    $('weights').innerHTML = head + lm.vocab.map((_, r) => `<tr><th scope="row">${name(r)}</th>` +
      lm.vocab.map((_, c) => `<td tabindex="0" data-r="${r}" data-c="${c}"></td>`).join('') + '</tr>').join('');
    $('weights').classList.toggle('wide', v > 7);
    $('weight-count').textContent = v * v;
  }

  function renderTable() {
    const v = lm.vocab.length;
    const weights = lm.weights();
    document.querySelectorAll('#weights td').forEach((td, i) => {
      const [r, c, w] = [Math.floor(i / v), i % v, weights[i]];
      td.dataset.value = w;
      td.textContent = Math.abs(w) < 100 ? signed(w) : signed(w, 0);
      td.title = `"${show(lm.vocab[r])}" 다음에 "${show(lm.vocab[c])}": ${signed(w, 3)}`;
      td.style.background = tint(w, 4);
      td.classList.toggle('selected', r === state.row && c === state.col);
      td.parentElement.classList.toggle('active', r === state.row);
    });
  }

  function renderHand() {
    const { row, col } = state;
    const w = lm.weights()[row * lm.vocab.length + col];
    const loss = lm.meanLoss();
    $('hand-cell').innerHTML = `"${name(row)}→${name(col)}" <span class="ok">${signed(w)}</span>`;
    $('weight-slider').value = w;
    $('hand-prob').textContent = percent(lm.probs(row)[col]);
    $('hand-loss').textContent = state.handLoss === null
      ? loss.toFixed(3)
      : `${state.handLoss.toFixed(3)} → ${loss.toFixed(3)} (${signed(loss - state.handLoss, 3)})`;
    $('hand-note').textContent = lm.hasData(row) ? ''
      : `이 글에는 "${show(lm.vocab[row])}" 다음에 온 글자가 없어 배울 자료가 없습니다. 이 행은 바꿔도 손실이 그대로입니다.`;
  }

  function renderLoss() {
    const floor = lm.lossFloor();
    $('mean-loss').textContent = lm.meanLoss().toFixed(3);
    $('count').textContent = state.count;
    $('floor').textContent = floor.toFixed(3);
    $('pair-count').textContent = lm.pairs.length;
    drawCurve(history.list, state.count, [{ value: floor, label: '최저' }]);

    // 다음 글자가 여러 개인 글자가 있으면 손실이 0이 될 수 없다.
    const nexts = lm.vocab.map((_, r) => [...new Set(lm.pairs.filter(([a]) => a === r).map(([, b]) => b))]);
    const unsure = nexts.findIndex(list => list.length > 1);
    $('floor-why').textContent = unsure === -1
      ? '이 글은 앞 글자만 알면 다음 글자가 하나로 정해집니다. 그래서 손실이 0에 가까워집니다.'
      : `"${show(lm.vocab[unsure])}" 다음에 오는 글자가 여러 개입니다(${nexts[unsure].map(i => show(lm.vocab[i])).join(', ')}). ` +
        `앞 글자 하나만 봐서는 무엇이 올지 구분할 수 없어, 아무리 오래 학습해도 손실이 ${floor.toFixed(3)} 아래로 내려가지 않습니다. ` +
        '더 낮추려면 앞 글자를 더 많이 봐야 합니다. 다음 단계인 신경망에서 할 일입니다.';
  }

  // ---------- 단추 ----------
  $('step').addEventListener('click', () => app.act('step'));
  $('play').addEventListener('click', () => app.act(player.playing ? 'stop' : 'play'));
  $('reset').addEventListener('click', () => app.act('reset'));
  $('train').addEventListener('click', () => app.act('train', 50));
  $('generate').addEventListener('click', () => app.act('write', lm.vocab[$('start').value]));
  $('weight-slider').addEventListener('input', event => setWeight(Number(event.target.value)));
  $('weight-slider').addEventListener('change', () => {
    if (state.handLoss === null) return;
    app.print(`"${show(lm.vocab[state.row])}→${show(lm.vocab[state.col])}" 점수를 손으로 고쳤어요. ` +
      `평균 벌점(손실) ${state.handLoss.toFixed(3)}점 → ${lm.meanLoss().toFixed(3)}점`);
  });

  $('weights').addEventListener('click', event => {
    const td = event.target.closest('td');
    if (td) select(Number(td.dataset.r), Number(td.dataset.c));
  });
  $('weights').addEventListener('keydown', event => {
    const td = event.target.closest('td');
    const move = { ArrowUp: 1, ArrowDown: -1 }[event.key];
    if (!td || !(move || event.key === 'Enter')) return;
    event.preventDefault();
    select(Number(td.dataset.r), Number(td.dataset.c));
    if (move) {
      const value = Math.round((Number(td.dataset.value) + move * 0.1) * 10) / 10;
      // 학습으로 범위를 넘은 가중치는 안쪽으로만 옮길 수 있다.
      if (value * move <= SLIDER_LIMIT) setWeight(value);
    }
  });

  return { onText, render, step, togglePlay, reset, train, write, setRate: rate.set, playing: () => player.playing, pause: player.pause, status };
}
