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
  const drawCurve = createCurve($('curve'), $('curve-tip'), say('글자 쌍 하나로 수정', 'updated on one pair'));
  const player = createPlayer({ speed: () => Number($('speed').value), tick, render });
  const written = createWritten($('written'));

  // ---------- 화면(작은 메뉴) ----------
  // 계산 단계 0~3은 예측~수정 화면(1~4)과 짝이다.
  const [TOKENS, PREDICT, FIX, MEAN] = [0, 1, 4, 6];
  const PAGES = say(['토큰', '예측', '손실', '기울기', '수정', '가중치', '평균 손실'],
    ['Tokens', 'Prediction', 'Loss', 'Gradient', 'Update', 'Weights', 'Average loss']);
  const isStep = page => page >= PREDICT && page <= FIX;
  let page = TOKENS;

  function showPage(next) {
    page = next;
    showPages(0, page);
  }

  // 메뉴로 계산 화면을 열면 거기까지 계산한 상태로 맞춘다. 가중치는 바꾸지 않으므로 수정은 직접 눌러야 한다.
  function openPage(next) {
    if (isStep(next) && !(state.view === 'step' && state.stage === 3)) {
      player.pause();
      if (state.view !== 'step' || state.stage === -1) state.before = snapshot();
      state.view = 'step';
      state.stage = Math.min(next - PREDICT, 2);
    }
    showPage(next);
    render();
    if (!isStep(next)) return;
    if (next === FIX && state.stage < 3) app.print(say(`[Space]를 누르면 점수를 실제로 고쳐요.`,
      `Press [Space] to update the scores for real.`));
    else app.print(tell(cardData(), next - PREDICT));
  }

  // 반복 학습을 시작하면 결과가 보이는 화면으로 옮긴다. 가중치 표는 바뀌는 모습이 보이므로 그대로 둔다.
  function showProgress() {
    if (page <= FIX) showPage(MEAN);
  }

  // ---------- 상태 바꾸기 ----------
  function resetProgress() {
    player.pause();
    if (isStep(page)) showPage(PREDICT);
    Object.assign(state, { view: 'step', pair: 0, stage: -1, before: null, after: null, count: 0, handLoss: null, problem: '' });
    [state.row, state.col] = lm.pairs[0];
    state.firstLoss = lm.meanLoss();
    history.reset({ count: 0, loss: state.firstLoss, single: false });
    state.firstSamples = lm.vocab.map((_, i) => lm.generate(i, SAMPLE_LEN));
    written.clear();
  }

  function onText() {
    resetProgress();
    buildTable();
    buildTokens();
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
    // 새 화면은 맨 위의 설명부터 읽게 두고, 보던 화면에서 계산했을 때만 카드가 보이게 옮긴다.
    const moved = page !== PREDICT + state.stage;
    if (moved) showPage(PREDICT + state.stage);
    render();
    if (!moved) revealStage($('ch1'));
    app.print(tell(cardData(), state.stage));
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
      showProgress();
      player.start();
    }
    render();
  }

  function train(times) {
    player.pause();
    Object.assign(state, { view: 'all', handLoss: null, problem: '' });
    showProgress();
    trainFor(times, { player, app, info: () => ({ count: state.count, loss: lm.meanLoss() }) });
    render();
  }

  function write(ch) {
    if (ch !== null) $('start').value = lm.vocab.indexOf(ch);
    const start = Number($('start').value);
    const text = lm.generate(start, SAMPLE_LEN);
    printSample(app, lm, state.firstSamples[start], text);
    written.add(text, state.count, stopReason(lm, text));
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
    app.print(say(`처음으로 돌아갔어요. ${story.start}`, `Back to the beginning. ${story.start}`));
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

  const status = () => say(`${player.playing ? '재생 중' : '멈춤'} · 수정 ${state.count}회 · 평균 손실 ${lm.meanLoss().toFixed(3)}`,
    `${player.playing ? 'Playing' : 'Paused'} · Updates: ${state.count} · Average loss ${lm.meanLoss().toFixed(3)}`);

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
      ? say(`글자 쌍 ${state.pair + 1}/${lm.pairs.length}: "${show(vocab[a])}" 다음에 "${show(vocab[b])}"`,
        `Pair ${state.pair + 1}/${lm.pairs.length}: "${show(vocab[b])}" after "${show(vocab[a])}"`)
      : say(`모든 글자 쌍의 평균으로 봅니다. 카드에는 "${show(vocab[state.row])}" 행이 보입니다.`,
        `Average over all the pairs. The cards show the row for "${show(vocab[state.row])}".`));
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

    explain(d);
    $('card-probs').innerHTML = rows(i => `${signed(d.weights[d.row * v + i]).padStart(6)}  ${bar(d.probs[i])} ${percent(d.probs[i]).padStart(6)}`);
    // 반올림한 숫자로 검산하면 끝자리가 다를 수 있어 결과 앞에는 ≈를 쓴다.
    // 가중치가 아주 크면 e의 거듭제곱을 숫자로 적을 수 없어 결과만 보여준다.
    $('probs-numbers').innerHTML = formula(sub('p', name(col)) + mo('=') +
      (Math.abs(w) <= 20 && p >= 0.001
        ? `<mfrac><msup><mi>e</mi>${mn(plain(w, 2))}</msup>${mn((Math.exp(w) / p).toFixed(2))}</mfrac>` + mo('≈')
        : '') + mn(p.toFixed(3)));

    $('loss-label').textContent = single ? say(`정답 "${show(lm.vocab[col])}"에 준 확률로 계산합니다`,
      `Calculated from the probability of the correct answer, "${show(lm.vocab[col])}"`) : say('모든 글자 쌍의 평균입니다',
      'Average over all the pairs');
    $('pair-loss').textContent = d.loss.toFixed(3);
    $('loss-numbers').innerHTML = !single ? '' : formula('<mi>L</mi>' + mo('=') +
      (p >= 0.001 ? `${mo('−')}<mi>ln</mi>${mo('(')}${mn(p.toFixed(3))}${mo(')')}${mo('≈')}` : '') + mn(d.loss.toFixed(3)));

    $('grad-label').textContent = single ? say('AI가 부여한 확률값에서 목표값(정답 1, 오답 0)을 뺍니다',
      "The AI's probability minus the target (1 for the correct answer, 0 for the others)") : say('모든 글자 쌍의 기울기를 평균 냅니다',
      'The average of the gradients from all the pairs');
    $('card-grad').innerHTML = rows(i => {
      const flat = Math.abs(d.grad[i]) < 0.0005;
      return say(`${signed(d.grad[i], 3)}  ${flat ? '· 그대로' : d.grad[i] < 0 ? '↑ 올린다' : '↓ 내린다'}`,
        `${signed(d.grad[i], 3)}  ${flat ? '· no change' : d.grad[i] < 0 ? '↑ up' : '↓ down'}`);
    });
    $('grad-numbers').innerHTML = !single ? '' : formula(
      mn(p.toFixed(3)) + mo('−') + mn(1) + mo('=') + mn(plain(Number(p.toFixed(3)) - 1)));

    const next = w - learningRate() * g;
    const fixed = single && d.stage === 3;
    const newWeight = fixed ? state.after.weights[d.row * v + col] : next;
    $('card-fix').innerHTML =
      say(`<div class="muted">가중치 "${name(d.row)}→${name(col)}"</div><div>${signed(w, 3)} → <span class="ok">${signed(newWeight, 3)}</span></div>`,
        `<div class="muted">Weight "${name(d.row)}→${name(col)}"</div><div>${signed(w, 3)} → <span class="ok">${signed(newWeight, 3)}</span></div>`) +
      (fixed
        ? say(`<div class="muted">이 글자 쌍의 손실</div><div>${d.loss.toFixed(3)} → <span class="ok">${state.after.loss.toFixed(3)}</span></div>`,
          `<div class="muted">Loss on this pair</div><div>${d.loss.toFixed(3)} → <span class="ok">${state.after.loss.toFixed(3)}</span></div>`) +
          say(`<div class="muted">평균 손실</div><div>${d.mean.toFixed(3)} → ${state.after.mean.toFixed(3)}</div>`,
            `<div class="muted">Average loss</div><div>${d.mean.toFixed(3)} → ${state.after.mean.toFixed(3)}</div>`)
        : say(`<div class="muted">다음에 고칠 값입니다</div>`, `<div class="muted">The value after the next update</div>`));
    $('fix-numbers').innerHTML = formula(mn(plain(newWeight)) + mo('←') +
      mn(plain(w)) + mo('−') + mn(fixed ? state.after.lr : lrText()) + mo('×') + mo('(') + mn(plain(g, learningRate() < 10 ? 3 : 5)) + mo(')'));
    $('mean-rose').hidden = !(fixed && state.after.mean > d.mean);
  }

  // 화면마다 "예시 문구를 보면"의 설명을 카드와 같은 숫자로 풀어 쓴다.
  function explain(d) {
    const v = lm.vocab.length;
    const [a, b] = [show(lm.vocab[d.row]), show(lm.vocab[d.col])];
    const p = d.probs[d.col];
    const other = d.col === 0 ? 1 : 0; // 정답이 아닌 글자 하나를 예로 든다
    const [w, g] = [d.weights[d.row * v + d.col], d.grad[d.col]];
    $('probs-example').textContent = say(`지금 글자는 "${a}"이고 후보는 글에 나온 글자 ${v}종입니다. `,
      `The current letter is "${a}", and the candidates are the ${v} different letters in the text. `) +
      say(`글에서 이 자리 다음에 실제로 온 글자는 "${b}"이므로 정답은 "${b}"입니다. AI는 정답에 ${percent(p)}를 줬습니다.`,
        `At this point in the text, the next letter really is "${b}", so "${b}" is the correct answer. The AI gave it ${percent(p)}.`);
    $('loss-example').textContent = say(`정답 "${b}"에 준 확률은 ${percent(p)}입니다. `,
      `The AI gave the correct answer, "${b}", ${percent(p)}. `) +
      say(`100%와 ${p < 0.5 ? '차이가 커서' : '가까워서'} 손실이 ${d.loss.toFixed(3)}${p < 0.5 ? '이나 됩니다.' : '에 그칩니다.'}`,
        `${p < 0.5 ? 'That is far from 100%, so the loss is as high as' : 'That is close to 100%, so the loss is only'} ${d.loss.toFixed(3)}.`);
    $('grad-example').textContent = say(`정답 "${b}": ${p.toFixed(3)} − 1 = ${plain(Number(p.toFixed(3)) - 1)}이므로 올립니다. `,
      `Correct answer "${b}": ${p.toFixed(3)} − 1 = ${plain(Number(p.toFixed(3)) - 1)}, so its score goes up. `) +
      say(`정답이 아닌 "${show(lm.vocab[other])}": ${d.probs[other].toFixed(3)} − 0 = ${d.probs[other].toFixed(3)}이므로 내립니다.`,
        `Wrong answer "${show(lm.vocab[other])}": ${d.probs[other].toFixed(3)} − 0 = ${d.probs[other].toFixed(3)}, so its score goes down.`);
    const fixed = d.stage === 3;
    const lr = fixed ? state.after.lr : lrText();
    const next = fixed ? state.after.weights[d.row * v + d.col] : w - learningRate() * g;
    $('fix-example').textContent = say(`"${a}→${b}"의 새 점수 = 지금 점수 ${plain(w)} − 학습률 ${lr} × 기울기 (${plain(g)}) ≈ ${plain(next)}. `,
      `New score of "${a}→${b}" = current score ${plain(w)} − learning rate ${lr} × gradient (${plain(g)}) ≈ ${plain(next)}. `) +
      (fixed
        ? say(`점수를 고치고 다시 예측하니, 정답에 준 확률이 ${percent(p)}에서 ${percent(state.after.probs[d.col])}로 바뀌었습니다.`,
          `After the update, the probability of the correct answer changed from ${percent(p)} to ${percent(state.after.probs[d.col])}.`)
        : say('아직 고치지 않았습니다. [Space]를 누르면 고칩니다.', 'It has not been updated yet. Press [Space] to update it.'));
    $('fix-now').textContent = fixed ? say('[Space] 다음 글자 쌍으로 다시', '[Space] Go on to the next pair') : say('[Space] 점수 고치기', '[Space] Update the scores');
    fillExamples(d, a, b, other);
  }

  // 상자 밖 설명의 예시도 같은 숫자로 채운다. 채울 자리는 index.html의 data-live에 이름으로 적어 둔다.
  function fillExamples(d, a, b, other) {
    const v = lm.vocab.length;
    const p = d.probs[d.col];
    const loss = -Math.log(p);
    const raised = loss - 0.1 + Math.log(1 - p + p * Math.exp(0.1)); // 정답의 점수만 0.1 올렸을 때의 손실
    const digits = [3, 5, 7].find(n => loss.toFixed(n) !== raised.toFixed(n)) ?? 3; // 거의 다 배우면 셋째 자리까지는 같아 보인다
    const weights = d.weights.slice(d.row * v, d.row * v + v);
    // 가중치가 아주 크면 e의 거듭제곱을 숫자로 적을 수 없어 지수로 적는다.
    const power = w => (Math.abs(w) < 10 ? Math.exp(w).toFixed(2) : `e^${plain(w, 2)}`);
    const top = Math.max(...weights);
    const total = power(top + Math.log(weights.reduce((sum, w) => sum + Math.exp(w - top), 0)));
    const live = {
      from: a, answer: b, chance: percent(p), p: p.toFixed(3), loss: loss.toFixed(3), total,
      grad: plain(Number(p.toFixed(3)) - 1), short: (1 - Number(p.toFixed(3))).toFixed(3),
      other: show(lm.vocab[other]), otherChance: percent(d.probs[other]), otherP: d.probs[other].toFixed(3),
      drop: `${loss.toFixed(digits)} → ${raised.toFixed(digits)}`, dropSize: String(Number((0.1 * (1 - p)).toPrecision(1)))
    };
    fillLive($('ch1'), live);
    $('softmax-example').innerHTML = say('<tr><th>글자</th><th>점수</th><th>① 양수로 바꾼 값</th><th>② 합으로 나눈 확률</th></tr>',
      '<tr><th>Letter</th><th>Score</th><th>① Made positive</th><th>② Divided by the total</th></tr>') +
      [...weights].map((w, i) => `<tr><th>${name(i)}</th><td>${signed(w)}</td><td>${power(w)}</td><td>${percent(d.probs[i])}</td></tr>`).join('') +
      say(`<tr><th>합</th><td></td><td>${total}</td><td>100%</td></tr>`,
        `<tr><th>Total</th><td></td><td>${total}</td><td>100%</td></tr>`);
  }

  // stage: 풀어 쓸 계산(0 예측 ~ 3 수정)
  function tell(d, stage) {
    const [a, b] = [show(lm.vocab[d.row]), show(lm.vocab[d.target])];
    const p = d.probs[d.target];
    switch (stage) {
      case 0: return say(`AI가 "${a}" 다음 글자를 찍어 봤어요. 정답 "${b}"에 준 확률은 ${percent(p)}예요.`,
        `The AI guessed the letter after "${a}". It gave the correct answer, "${b}", ${percent(p)}.`);
      case 1: return story.loss(p, d.loss);
      case 2: return say(`벌점을 줄이려면 "${a}→${b}" 점수는 올리고, 다른 글자 점수는 조금씩 깎아야 해요. (정답의 기울기 ${signed(d.grad[d.target], 3)})`,
        `To lower the loss, the score of "${a}→${b}" should go up and the other scores should go down a little. (Gradient of the correct answer: ${signed(d.grad[d.target], 3)})`);
      case 3: return say(`"${a}→${b}" 점수를 실제로 고쳤어요! ${story.fixed(p, state.after.probs[d.target])}`,
        `Updated the score of "${a}→${b}"! ${story.fixed(p, state.after.probs[d.target])}`);
    }
  }

  function buildTable() {
    const v = lm.vocab.length;
    const head = '<tr><th></th>' + lm.vocab.map((_, c) => `<th scope="col">${name(c)}</th>`).join('') + '</tr>';
    $('weights').innerHTML = head + lm.vocab.map((_, r) => `<tr><th scope="row">${name(r)}</th>` +
      lm.vocab.map((_, c) => `<td tabindex="0" data-r="${r}" data-c="${c}"></td>`).join('') + '</tr>').join('');
    $('weights').classList.toggle('wide', v > 7);
    $('weight-count').textContent = v * v;
    $('weight-side').textContent = v;
    $('weight-side-2').textContent = `${v} × ${v}`;
  }

  // 토큰 화면: 글자 아래에 번호를 적고, 이웃한 두 글자로 만든 문제를 늘어놓는다.
  function buildTokens() {
    const letters = [...app.text()];
    $('token-ids').innerHTML = letters.map(ch =>
      `<span class="token">${escape(show(ch))}<small>${lm.vocab.indexOf(ch)}</small></span>`).join('');
    $('token-count').innerHTML = say(`이 글은 <strong>${lm.vocab.length}종 ${letters.length}개</strong> 토큰으로 구성되어 있습니다. `,
      `This text is made of <strong>${letters.length} tokens of ${lm.vocab.length} different kinds</strong>. `) +
      say(`AI가 실제로 받는 것은 <strong>${letters.map(ch => lm.vocab.indexOf(ch)).join(' ')}</strong>이라는 숫자들입니다.`,
        `What the AI really receives is these numbers: <strong>${letters.map(ch => lm.vocab.indexOf(ch)).join(' ')}</strong>.`);
    $('token-pairs').innerHTML = lm.pairs.map(([a, b]) =>
      `<span><span class="token from">${name(a)}</span>→ <span class="token to">${name(b)}</span></span>`).join('') +
      say(`<span class="muted">모두 ${lm.pairs.length}문제</span>`,
        `<span class="muted">${many(lm.pairs.length, 'question')} in total</span>`);
  }

  function renderTable() {
    const v = lm.vocab.length;
    const weights = lm.weights();
    document.querySelectorAll('#weights td').forEach((td, i) => {
      const [r, c, w] = [Math.floor(i / v), i % v, weights[i]];
      td.dataset.value = w;
      td.textContent = Math.abs(w) < 100 ? signed(w) : signed(w, 0);
      td.title = say(`"${show(lm.vocab[r])}" 다음에 "${show(lm.vocab[c])}": ${signed(w, 3)}`,
        `"${show(lm.vocab[c])}" after "${show(lm.vocab[r])}": ${signed(w, 3)}`);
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
      : say(`이 글에는 "${show(lm.vocab[row])}" 다음에 온 글자가 없어 배울 자료가 없습니다. 이 행은 바꿔도 손실이 그대로입니다.`,
        `In this text, nothing comes after "${show(lm.vocab[row])}", so there is nothing to learn from. Changing this row does not change the loss.`);
  }

  function renderLoss() {
    const floor = lm.lossFloor();
    const loss = lm.meanLoss();
    $('mean-loss').textContent = $('weight-loss').textContent = loss.toFixed(3);
    $('count').textContent = state.count;
    $('floor').textContent = $('weight-floor').textContent = floor.toFixed(3);
    // 가중치 표 옆에는 처음과 얼마나 달라졌는지도 적는다. 줄면 초록, 늘면 경고 색이다.
    const change = Number(loss.toFixed(3)) - Number(state.firstLoss.toFixed(3));
    $('weight-loss-first').innerHTML = say(`학습 전 ${state.firstLoss.toFixed(3)}`,
      `before training ${state.firstLoss.toFixed(3)}`) +
      (Math.abs(change) < 0.0005 ? '' : ` <span class="${change < 0 ? 'ok' : 'warn'}">(${signed(change, 3)})</span>`);
    $('pair-count').textContent = lm.pairs.length;
    drawCurve(history.list, state.count, [{ value: floor, label: say('최저', 'lowest') }]);

    // 다음 글자가 여러 개인 글자가 있으면 손실이 0이 될 수 없다.
    const unsure = findUnsure(lm);
    $('floor-why').textContent = !unsure
      ? say('이 글은 앞 글자만 알면 다음 글자가 하나로 정해집니다. 그래서 손실이 0에 가까워집니다.',
        'In this text, one letter is always enough to know the next letter. That is why the loss gets close to 0.')
      : say(`"${show(lm.vocab[unsure.id])}" 다음에 오는 글자가 여러 개입니다(${unsure.nexts.map(i => show(lm.vocab[i])).join(', ')}). `,
        `More than one letter can come after "${show(lm.vocab[unsure.id])}" (${unsure.nexts.map(i => show(lm.vocab[i])).join(', ')}). `) +
        say('앞 글자 하나만 봐서는 다음에 무슨 글자가 올지 완전히 예측할 순 없습니다. ',
          'With only one letter to look at, the AI can never be sure which one comes next. ') +
        say(`그래서 아무리 오래 학습해도 손실은 특정 값 (예시의 경우 ${floor.toFixed(3)}) 아래로 내려가지 않습니다. `,
          `So however long it trains, the loss cannot go below a certain value (here, ${floor.toFixed(3)}). `) +
        say('손실을 더 낮추려면 (정확도를 더 높이려면) 앞 글자를 더 많이 봐야 합니다. 이 문제는 다음 단계인 신경망에서 다루겠습니다.',
          'To get a lower loss and better predictions, it has to look at more letters. The next stage, the neural network, does that.');
    $('bridge-why').textContent = !unsure
      ? say('지금 글은 앞 글자 하나만 봐도 다음 글자를 맞힐 수 있어요. 하지만 "나는 나비 나무"라면 "나" 다음은 "는", "비", "무" 중 무엇일까요?',
        'In this text, one letter is enough to predict the next. But in "me my mom", what comes after "m": "e", "y" or "o"?')
      : say('앞 글자 하나만 봐서는 구분할 수 없는 글이 있어요. ', 'In some texts, looking at one letter is not enough. ') +
        say(`지금 글에서 "${show(lm.vocab[unsure.id])}" 다음은 ${unsure.nexts.map(i => `"${show(lm.vocab[i])}"`).join(', ')} 중 무엇일까요?`,
          `In this text, which letter comes after "${show(lm.vocab[unsure.id])}": ${listed(unsure.nexts.map(i => `"${show(lm.vocab[i])}"`), 'or')}?`);
  }

  // ---------- 단추 ----------
  $('step').addEventListener('click', () => app.act('step'));
  $('fix-now').addEventListener('click', () => app.act('step'));
  $('play').addEventListener('click', () => app.act(player.playing ? 'stop' : 'play'));
  $('reset').addEventListener('click', () => app.act('reset'));
  $('train').addEventListener('click', () => app.act('train', 50));
  $('generate').addEventListener('click', () => app.act('write', lm.vocab[$('start').value]));
  $('weight-slider').addEventListener('input', event => setWeight(Number(event.target.value)));
  $('weight-slider').addEventListener('change', () => {
    if (state.handLoss === null) return;
    app.print(say(`"${show(lm.vocab[state.row])}→${show(lm.vocab[state.col])}" 점수를 손으로 고쳤어요. `,
      `You changed the score of "${show(lm.vocab[state.row])}→${show(lm.vocab[state.col])}" by hand. `) +
      say(`평균 벌점(손실) ${state.handLoss.toFixed(3)}점 → ${lm.meanLoss().toFixed(3)}점`,
        `Average loss ${state.handLoss.toFixed(3)} → ${lm.meanLoss().toFixed(3)}`));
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

  showPage(TOKENS);
  return { openPage, pages: PAGES, hidesText: () => page !== TOKENS, onText, render, step, togglePlay, reset, train, write, setRate: rate.set, playing: () => player.playing, pause: player.pause, status };
}
