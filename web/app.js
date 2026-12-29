// 화면을 그리고 단추를 처리한다. 모델 계산은 모두 TinyLM(Rust)이 한다.
(async () => {
  const SAMPLE_LEN = 20;
  const MAX_POINTS = 2000;
  const LR_WARNING = 7; // 글에 따라 이쯤부터 손실이 튀기 시작한다
  const SLIDER_LIMIT = 5;

  const $ = id => document.getElementById(id);
  const bytes = Uint8Array.from(atob(WASM_BASE64), ch => ch.charCodeAt(0));
  const lm = await TinyLM.create(bytes);

  // view: 네 카드에 무엇을 보여줄지.
  //   'step' 글자 쌍 하나를 단계별로, 'all' 고른 행을 모든 글자 쌍의 평균 기준으로
  const state = {
    text: '', view: 'step', pair: 0, stage: -1, before: null, after: null,
    row: 0, col: 0, handLoss: null,
    count: 0, history: [], firstSamples: [], playing: false, problem: ''
  };

  // ---------- 표시 형식 ----------
  const show = ch => (ch === ' ' ? '␣' : ch);
  const cell = ch => (ch === ' ' ? '␣ ' : ch); // 한글은 두 칸 폭이라 띄어쓰기 기호 뒤를 채운다
  const signed = (v, digits = 2) => (v < 0 ? '−' : '+') + Math.abs(v).toFixed(digits);
  const plain = (v, digits = 3) => (v < 0 ? '−' : '') + Math.abs(v).toFixed(digits);
  const percent = v => (v * 100).toFixed(1) + '%';
  const bar = v => '█'.repeat(Math.round(v * 12)).padEnd(12, '░');
  const learningRate = () => 10 ** Number($('lr').value);
  const lrText = () => { const lr = learningRate(); return lr < 1 ? lr.toFixed(3) : lr.toFixed(lr < 10 ? 2 : 1); };

  const mn = v => `<mn>${v}</mn>`;
  const mo = v => `<mo>${v}</mo>`;
  const sub = (base, text) => `<msub><mi>${base}</mi><mtext>${text}</mtext></msub>`;
  const formula = body => `<math display="block">${body}</math>`;
  const escape = ch => ch.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  const name = i => escape(show(lm.vocab[i]));

  // ---------- 상태 바꾸기 ----------
  function resetProgress() {
    pause();
    Object.assign(state, { view: 'step', pair: 0, stage: -1, before: null, after: null, count: 0, handLoss: null, problem: '' });
    [state.row, state.col] = lm.pairs[0];
    state.history = [{ count: 0, loss: lm.meanLoss(), single: false }];
    state.firstSamples = lm.vocab.map((_, i) => lm.generate(i, SAMPLE_LEN));
    $('sample-after').textContent = '';
    $('stop-reason').textContent = '';
  }

  const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];

  function loadText(raw) {
    pause();
    const result = lm.load(raw, newSeed());
    if (!result.ok) {
      $('text-error').textContent = `서로 다른 글자가 ${result.count}종입니다. 띄어쓰기를 포함해 2~12종으로 맞춰 주세요.`;
      render();
      return false;
    }
    state.text = normalizeText(raw);
    const cut = raw.normalize('NFC').replace(/\s+/g, ' ').trim() !== state.text;
    $('text-error').textContent = cut ? '글이 길어 앞 60글자만 불러왔습니다.' : '';
    resetProgress();
    buildTable();
    $('start').innerHTML = lm.vocab.map((_, i) => `<option value="${i}">${name(i)}</option>`).join('');
    render();
    return true;
  }

  function record(single) {
    state.count += 1;
    state.history.push({ count: state.count, loss: lm.meanLoss(), single });
    if (state.history.length > MAX_POINTS) {
      const last = state.history.length - 1;
      state.history = state.history.filter((_, i) => i % 2 === 0 || i === last);
    }
  }

  const snapshot = () => ({
    probs: lm.probs(lm.pairs[state.pair][0]),
    grad: lm.pairGrad(state.pair),
    weights: lm.weights(),
    loss: lm.pairLoss(state.pair),
    mean: lm.meanLoss()
  });

  function step() {
    pause();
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
  }

  function setWeight(value) {
    pause();
    const before = lm.meanLoss();
    lm.setWeight(state.row, state.col, value);
    state.handLoss ??= before; // 칸을 고른 뒤의 변화 전체를 보여준다
    state.history.at(-1).loss = lm.meanLoss();
    state.view = 'all';
    render();
  }

  function select(row, col) {
    Object.assign(state, { row, col, handLoss: null });
    // 단계별로 보던 계산을 지우지 않도록, 아직 아무 단계도 시작하지 않았을 때만 카드를 바꾼다.
    if (state.view === 'step' && state.stage === -1) state.view = 'all';
    render();
  }

  // ---------- 연속 재생 ----------
  let lastTime = 0;
  let owed = 0;
  let frame = 0;

  function pause() {
    state.playing = false;
    cancelAnimationFrame(frame);
  }

  function togglePlay() {
    if (state.playing) {
      pause();
    } else {
      Object.assign(state, { playing: true, view: 'all', handLoss: null, problem: '' });
      lastTime = performance.now();
      owed = 0;
      frame = requestAnimationFrame(tick);
    }
    render();
  }

  function tick(now) {
    if (!state.playing) return;
    // 다른 탭에 다녀와도 밀린 횟수를 한꺼번에 돌리지 않는다.
    owed += Math.min(Math.max(now - lastTime, 0) / 1000, 0.25) * Number($('speed').value);
    lastTime = now;
    const times = Math.floor(owed);
    owed -= times;
    for (let i = 0; i < times; i++) {
      lm.stepAll(learningRate(), 1);
      record(false);
    }
    if (!Number.isFinite(lm.meanLoss())) {
      pause();
      state.problem = '숫자가 너무 커져 계산을 멈췄습니다. 학습률을 낮추고 [R]로 처음부터 시작해 주세요.';
    }
    if (times > 0 || !state.playing) render();
    if (state.playing) frame = requestAnimationFrame(tick);
  }

  // ---------- 그리기 ----------
  function render() {
    renderControls();
    renderCards();
    renderTable();
    renderHand();
    renderLoss();
    $('sample-before').textContent = state.firstSamples[Number($('start').value)];
  }

  function renderControls() {
    const [from, to] = [state.pair, state.pair + 1];
    const stepping = state.view === 'step';
    const vocab = lm.vocab;
    $('summary').textContent = `토큰 ${vocab.length}종, 글자 쌍 ${lm.pairs.length}개, 가중치 ${vocab.length ** 2}개를 만들었습니다.`;
    $('tokens').innerHTML = [...state.text].map((ch, i) => {
      const mark = !stepping ? '' : i === from ? ' from' : i === to ? ' to' : '';
      return `<span class="token${mark}">${escape(show(ch))}</span>`;
    }).join('');
    const [a, b] = lm.pairs[state.pair];
    $('mode').textContent = state.problem || (stepping
      ? `글자 쌍 ${state.pair + 1}/${lm.pairs.length}: "${show(vocab[a])}" 다음에 "${show(vocab[b])}"`
      : `모든 글자 쌍의 평균으로 봅니다. 카드에는 "${show(vocab[state.row])}" 행이 보입니다.`);
    $('mode').className = state.problem ? 'warn' : '';
    $('play').setAttribute('aria-pressed', state.playing);
    $('play').textContent = state.playing ? '[P] 멈춤' : '[P] 연속 재생';
    $('lr-value').textContent = lrText();
    $('lr-warning').hidden = learningRate() < LR_WARNING;
    $('status').textContent = `${state.playing ? '재생 중' : '멈춤'} · 수정 ${state.count}회 · 평균 손실 ${lm.meanLoss().toFixed(3)}`;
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

    document.querySelectorAll('.stage').forEach((el, i) => {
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

  function buildTable() {
    const v = lm.vocab.length;
    const head = '<tr><th></th>' + lm.vocab.map((_, c) => `<th scope="col">${name(c)}</th>`).join('') + '</tr>';
    $('weights').innerHTML = head + lm.vocab.map((_, r) => `<tr><th scope="row">${name(r)}</th>` +
      lm.vocab.map((_, c) => `<td tabindex="0" data-r="${r}" data-c="${c}"></td>`).join('') + '</tr>').join('');
    $('weights').classList.toggle('wide', v > 7);
  }

  function renderTable() {
    const v = lm.vocab.length;
    const weights = lm.weights();
    document.querySelectorAll('#weights td').forEach((td, i) => {
      const [r, c, w] = [Math.floor(i / v), i % v, weights[i]];
      td.dataset.value = w;
      td.textContent = Math.abs(w) < 100 ? signed(w) : signed(w, 0);
      td.title = `"${show(lm.vocab[r])}" 다음에 "${show(lm.vocab[c])}": ${signed(w, 3)}`;
      td.style.background = `color-mix(in srgb, var(${w < 0 ? '--neg' : '--pos'}) ${Math.min(Math.abs(w) / 4, 1) * 70}%, var(--mid))`;
      td.classList.toggle('selected', r === state.row && c === state.col);
      td.parentElement.classList.toggle('active', r === state.row);
    });
  }

  function renderHand() {
    const { row, col } = state;
    const w = lm.weights()[row * lm.vocab.length + col];
    const loss = lm.meanLoss();
    $('hand-cell').innerHTML = `가중치 "${name(row)}→${name(col)}" <span class="ok">${signed(w)}</span>`;
    $('weight-slider').value = w;
    $('hand-prob').textContent = percent(lm.probs(row)[col]);
    $('hand-loss').textContent = state.handLoss === null
      ? loss.toFixed(3)
      : `${state.handLoss.toFixed(3)} → ${loss.toFixed(3)} (${signed(loss - state.handLoss, 3)})`;
    $('hand-note').textContent = lm.hasData(row) ? ''
      : `이 글에는 "${show(lm.vocab[row])}" 다음에 온 글자가 없어 배울 자료가 없습니다. 이 행은 바꿔도 손실이 그대로입니다.`;
  }

  // ---------- 손실 곡선 ----------
  const W = 800, H = 240, LEFT = 46, RIGHT = 12, TOP = 12, BOTTOM = 26;
  let scale = null;

  function renderLoss() {
    const { history } = state;
    const floor = lm.lossFloor();
    const maxLoss = history.reduce((m, h) => Math.max(m, h.loss), 0);
    const [xMax, yMax] = [Math.max(state.count, 10), maxLoss * 1.08];
    const x = n => LEFT + n / xMax * (W - LEFT - RIGHT);
    const y = loss => H - BOTTOM - loss / yMax * (H - TOP - BOTTOM);
    scale = { x, y, xMax };

    $('mean-loss').textContent = lm.meanLoss().toFixed(3);
    $('count').textContent = state.count;
    $('floor').textContent = floor.toFixed(3);
    $('pair-count').textContent = lm.pairs.length;

    const points = history.map(h => `${x(h.count).toFixed(1)},${y(h.loss).toFixed(1)}`).join(' ');
    const dots = history.filter(h => h.single)
      .map(h => `<circle cx="${x(h.count).toFixed(1)}" cy="${y(h.loss).toFixed(1)}" r="4" fill="var(--ok)"/>`).join('');
    $('curve').dataset.points = history.length;
    $('curve').dataset.max = maxLoss;
    $('curve').dataset.last = history.at(-1).loss;
    $('curve').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="수정 횟수에 따른 평균 손실">
      <path d="M${LEFT} ${TOP}V${H - BOTTOM}H${W - RIGHT}" fill="none" stroke="var(--line)"/>
      <line x1="${LEFT}" x2="${W - RIGHT}" y1="${y(floor)}" y2="${y(floor)}" stroke="var(--muted)" stroke-dasharray="5 5"/>
      <text x="${W - RIGHT}" y="${y(floor) + (floor > 0.2 * yMax ? 18 : -8)}" text-anchor="end">최저 ${floor.toFixed(3)}</text>
      <polyline points="${points}" fill="none" stroke="var(--accent)" stroke-width="2"/>${dots}
      <text x="${LEFT - 6}" y="${y(maxLoss) + 4}" text-anchor="end">${maxLoss.toFixed(2)}</text>
      <text x="${LEFT - 6}" y="${H - BOTTOM + 4}" text-anchor="end">0</text>
      <text x="${LEFT}" y="${H - 6}">0회</text>
      <text x="${W - RIGHT}" y="${H - 6}" text-anchor="end">${xMax}회</text>
      <circle id="curve-cursor" r="5" fill="var(--text)" visibility="hidden"/></svg>`;

    // 다음 글자가 여러 개인 글자가 있으면 손실이 0이 될 수 없다.
    const nexts = lm.vocab.map((_, r) => [...new Set(lm.pairs.filter(([a]) => a === r).map(([, b]) => b))]);
    const unsure = nexts.findIndex(list => list.length > 1);
    $('floor-why').textContent = unsure === -1
      ? '이 글은 앞 글자만 알면 다음 글자가 하나로 정해집니다. 그래서 손실이 0에 가까워집니다.'
      : `"${show(lm.vocab[unsure])}" 다음에 오는 글자가 여러 개입니다(${nexts[unsure].map(i => show(lm.vocab[i])).join(', ')}). ` +
        `앞 글자 하나만 봐서는 무엇이 올지 구분할 수 없어, 아무리 오래 학습해도 손실이 ${floor.toFixed(3)} 아래로 내려가지 않습니다. ` +
        '더 낮추려면 앞 글자를 더 많이 봐야 합니다. 다음 단계인 신경망에서 할 일입니다.';
  }

  $('curve').addEventListener('pointermove', event => {
    const box = $('curve').firstElementChild.getBoundingClientRect();
    const count = ((event.clientX - box.left) / box.width * W - LEFT) / (W - LEFT - RIGHT) * scale.xMax;
    const near = state.history.reduce((a, b) => (Math.abs(b.count - count) < Math.abs(a.count - count) ? b : a));
    const cursor = $('curve-cursor');
    cursor.setAttribute('cx', scale.x(near.count));
    cursor.setAttribute('cy', scale.y(near.loss));
    cursor.setAttribute('visibility', 'visible');
    $('curve-tip').textContent = `${near.count}회 · 평균 손실 ${near.loss.toFixed(3)}${near.single ? ' · 글자 쌍 하나로 수정' : ''}`;
  });
  $('curve').addEventListener('pointerleave', () => {
    $('curve-cursor').setAttribute('visibility', 'hidden');
    $('curve-tip').textContent = '';
  });

  // ---------- 단추와 단축키 ----------
  $('feed').addEventListener('submit', event => {
    event.preventDefault();
    if (loadText($('text-input').value)) $('text-input').blur();
  });
  $('step').addEventListener('click', step);
  $('play').addEventListener('click', togglePlay);

  function reset() {
    lm.load(state.text, newSeed());
    resetProgress();
    render();
  }
  $('reset').addEventListener('click', reset);
  $('lr').addEventListener('input', render);
  $('start').addEventListener('change', () => {
    $('sample-after').textContent = '';
    $('stop-reason').textContent = '';
    render();
  });
  $('weight-slider').addEventListener('input', event => setWeight(Number(event.target.value)));

  $('generate').addEventListener('click', () => {
    const text = lm.generate(Number($('start').value), SAMPLE_LEN);
    const last = [...text].at(-1);
    $('sample-after').textContent = text;
    $('stop-reason').textContent = lm.hasData(lm.vocab.indexOf(last))
      ? `${SAMPLE_LEN}글자까지 썼습니다.`
      : `"${show(last)}" 다음에 온 글자를 본 적이 없어 여기서 멈췄습니다.`;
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

  // 조작한 자리에 초점이 남으면 단축키가 그 자리에서 다르게 동작하므로 초점을 뺀다.
  document.addEventListener('click', event => {
    if (event.detail > 0) event.target.closest('button, summary')?.blur();
  });
  document.querySelectorAll('select').forEach(el => el.addEventListener('change', () => el.blur()));
  document.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target.closest('#text-input, select')) return;
    if (event.code === 'Space' && event.target.closest('button, summary')) return;
    const action = { Space: step, KeyP: togglePlay, KeyR: reset }[event.code];
    if (!action) return;
    event.preventDefault();
    if (!event.repeat) action();
  });

  loadText($('text-input').value);
})();
