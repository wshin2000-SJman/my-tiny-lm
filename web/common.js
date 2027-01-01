// 네 단계의 화면이 함께 쓰는 부품: 표시 형식, 수식, 손실 곡선, 연속 재생.
const SAMPLE_LEN = 20;
const MAX_POINTS = 2000;

const $ = id => document.getElementById(id);
const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];

// ---------- 표시 형식 ----------
const show = ch => (ch === ' ' ? '␣' : ch);
const mark = ch => (ch === '\n' ? '↵' : show(ch)); // 줄바꿈은 5단계에만 나온다
const cell = ch => (ch === ' ' ? say('␣ ', '␣') : ch); // 한글은 두 칸 폭이라 띄어쓰기 기호 뒤를 채운다
const signed = (v, digits = 2) => (v < 0 ? '−' : '+') + Math.abs(v).toFixed(digits);
const plain = (v, digits = 3) => {
  const text = Math.abs(v).toFixed(digits);
  return (v < 0 && Number(text) !== 0 ? '−' : '') + text; // −0.000으로 적지 않는다
};
const percent = v => (v * 100).toFixed(1) + '%';
const bar = v => '█'.repeat(Math.round(v * 12)).padEnd(12, '░');
const escape = ch => ch.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const rateText = lr => (lr < 1 ? lr.toFixed(3) : lr.toFixed(lr < 10 ? 2 : 1));
const tint = (v, limit) => `color-mix(in srgb, var(${v < 0 ? '--neg' : '--pos'}) ${Math.min(Math.abs(v) / limit, 1) * 70}%, var(--mid))`;

// 숫자 여러 개를 색칠한 칸으로 늘어놓는다. 칸이 좁아 큰 수는 소수 자리를 줄인다.
const strip = (values, limit = 1) => `<div class="strip">${[...values].map(v => {
  const size = Math.abs(v);
  const digits = size >= 100 ? 0 : size >= 10 || values.length > 9 ? 1 : limit < 0.1 ? 3 : 2;
  return `<span style="background:${tint(v, limit)}" title="${signed(v, 4)}">${signed(v, digits)}</span>`;
}).join('')}</div>`;

// ---------- 수식 ----------
const mn = v => `<mn>${v}</mn>`;
const mo = v => `<mo>${v}</mo>`;
const mi = v => `<mi>${v}</mi>`;
const sub = (base, text) => `<msub><mi>${base}</mi><mtext>${text}</mtext></msub>`;
const formula = body => `<math display="block">${body}</math>`;

// ---------- 일상어 해설 ----------
// 카드에 보이는 숫자를 같은 형식으로 넣어, 지금 일어난 일을 한두 문장으로 풀어 쓴다.
const story = {
  start: say('[Space]를 누르면 한 번에 한 단계씩 따라갈 수 있어요.', 'Press [Space] to follow along, one step at a time.'),
  loss: (p, loss) => (p < 0.5
    ? say(`정답에 준 확률이 ${percent(p)}로 낮아서 벌점(손실)이 ${loss.toFixed(3)}점 나왔어요. 0점에 가까울수록 잘 맞힌 거예요.`,
      `The correct answer got only ${percent(p)}, so the loss is ${loss.toFixed(3)}. The closer to 0, the better the prediction.`)
    : say(`정답에 준 확률이 ${percent(p)}라서 벌점(손실)은 ${loss.toFixed(3)}점이에요. 0점에 가까울수록 잘 맞힌 거예요.`,
      `The correct answer got ${percent(p)}, so the loss is ${loss.toFixed(3)}. The closer to 0, the better the prediction.`)),
  // 고친 뒤 정답 확률이 어떻게 바뀌었는지
  fixed(before, after) {
    const [a, b] = [percent(before), percent(after)];
    if (a === b) return say(`정답에 준 확률은 ${a} 그대로예요. 이번에는 거의 바뀌지 않았어요.`,
      `The probability of the correct answer stayed at ${a}. This update hardly changed anything.`);
    return after > before
      ? say(`정답에 준 확률이 ${a} → ${b}로 올랐어요.`, `The probability of the correct answer went up: ${a} → ${b}.`)
      : say(`정답에 준 확률이 ${a} → ${b}로 내려갔어요. 한 번에 너무 많이 고쳐서 알맞은 지점을 지나쳤어요.`,
        `The probability of the correct answer went down: ${a} → ${b}. The update was too big and stepped past the best point.`);
  },
  // 연속 재생이나 손으로 고칠 때
  overall: (count, first, now) => (count === 0
    ? say(`아직 공부를 시작하지 않았어요. 지금 평균 벌점(손실)은 ${now.toFixed(3)}점이에요.`,
      `Training hasn't started yet. The average loss is now ${now.toFixed(3)}.`)
    : say(`${count}번 고치는 동안 평균 벌점(손실)이 ${first.toFixed(3)}점에서 ${now.toFixed(3)}점이 됐어요.`,
      `After ${many(count, 'update')}, the average loss went from ${first.toFixed(3)} to ${now.toFixed(3)}.`))
};

// 설명 속 예시를 지금 글과 계산에 맞춘다. 채울 자리는 HTML의 data-live에 이름으로 적어 둔다.
function fillLive(root, values) {
  root.querySelectorAll('[data-live]').forEach(el => { el.textContent = values[el.dataset.live]; });
}

// 글에서 다음 글자가 여러 가지인 첫 글자를 찾는다. 앞 글자 하나로는 맞힐 수 없는 자리다.
function findUnsure(lm) {
  const nexts = lm.vocab.map((_, r) => [...new Set(lm.pairs.filter(([a]) => a === r).map(([, b]) => b))]);
  const id = nexts.findIndex(list => list.length > 1);
  return id === -1 ? null : { id, nexts: nexts[id] };
}

// 지금 계산한 카드가 가려져 있으면 중앙 칸을 스크롤해 보여준다.
const revealStage = root => root.querySelector('.stage.now')?.scrollIntoView({ block: 'nearest' });

// ---------- 작은 메뉴 ----------
// 한 단계(0부터 센 번호)를 여러 화면으로 나눈다. data-pages에 적힌 번호의 화면에서만 보인다.
function showPages(stage, page) {
  const mine = el => el.closest('[data-for]').dataset.for === String(stage);
  [...document.querySelectorAll('[data-pages]')].filter(mine).forEach(el => {
    el.hidden = !el.dataset.pages.split(' ').includes(String(page));
  });
  [...document.querySelectorAll('.pages button')].filter(mine).forEach((el, i) => el.setAttribute('aria-pressed', i === page));
  $('viewer').scrollTop = 0;
}

// ---------- 학습률 ----------
// 슬라이더는 정해진 눈금으로만 움직이므로 값은 따로 둔다. 그래야 lr 0.5가 정확히 0.5가 된다.
function createRate(slider, app, render) {
  const rate = { value: 10 ** Number(slider.value) };
  slider.addEventListener('input', () => {
    rate.value = 10 ** Number(slider.value);
    render();
  });
  slider.addEventListener('change', () => app.echo(`lr ${rateText(rate.value)}`));
  rate.set = value => {
    const [min, max] = [slider.min, slider.max].map(v => Number((10 ** Number(v)).toPrecision(3)));
    if (value < min || value > max) {
      app.print(say(`이 단계의 학습률은 ${min}~${max} 사이로 적어 주세요.`,
        `In this stage, the learning rate must be between ${min} and ${max}.`), 'warn');
      return;
    }
    rate.value = value;
    slider.value = Math.log10(value);
    render();
    app.print(say(`이제 학습률: ${rateText(value)}`, `The learning rate is now ${rateText(value)}`));
  };
  return rate;
}

// ---------- 손실 기록 ----------
// 점이 max개를 넘으면 기록 간격을 두 배로 늘린다. 처음부터 끝까지 고르게 남고, 마지막 점은 늘 있다.
function createLog(max) {
  const log = { list: [] };
  let every = 1;
  const keep = point => point.count % every === 0;
  log.push = point => {
    if (log.list.length > 0 && !keep(log.list.at(-1))) log.list.pop();
    log.list.push(point);
    if (log.list.length > max) {
      every *= 2;
      log.list = log.list.filter((p, i) => keep(p) || i === log.list.length - 1);
    }
  };
  log.reset = point => {
    every = 1;
    log.list = [point];
  };
  return log;
}

function createCurve(box, tip, singleLabel) {
  const W = 800, H = 240, LEFT = 46, RIGHT = 12, TOP = 12, BOTTOM = 26;
  let history = [];
  let scale = null;

  // lines: 비교할 가로선 [{ value, label }]
  function draw(points, count, lines) {
    history = points;
    const maxLoss = history.reduce((m, h) => Math.max(m, h.loss), 0);
    const [xMax, yMax] = [Math.max(count, 10), Math.max(maxLoss, ...lines.map(l => l.value)) * 1.08];
    const x = n => LEFT + n / xMax * (W - LEFT - RIGHT);
    const y = loss => H - BOTTOM - loss / yMax * (H - TOP - BOTTOM);
    scale = { x, y, xMax };
    const path = history.map(h => `${x(h.count).toFixed(1)},${y(h.loss).toFixed(1)}`).join(' ');
    const dots = history.filter(h => h.single)
      .map(h => `<circle cx="${x(h.count).toFixed(1)}" cy="${y(h.loss).toFixed(1)}" r="4" fill="var(--ok)"/>`).join('');
    const guides = lines.map(({ value, label }, i) => `
      <line x1="${LEFT}" x2="${W - RIGHT}" y1="${y(value)}" y2="${y(value)}" stroke="var(--muted)" stroke-dasharray="5 5"/>
      <text x="${W - RIGHT - i * 260}" y="${y(value) + (value > 0.2 * yMax ? 18 : -8)}" text-anchor="end">${label} ${value.toFixed(3)}</text>`).join('');
    Object.assign(box.dataset, { points: history.length, max: maxLoss, last: history.at(-1).loss });
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${say('수정 횟수에 따른 평균 손실', 'Average loss by number of updates')}">
      <path d="M${LEFT} ${TOP}V${H - BOTTOM}H${W - RIGHT}" fill="none" stroke="var(--line)"/>${guides}
      <polyline points="${path}" fill="none" stroke="var(--accent)" stroke-width="2"/>${dots}
      <text x="${LEFT - 6}" y="${y(maxLoss) + 4}" text-anchor="end">${maxLoss.toFixed(2)}</text>
      <text x="${LEFT - 6}" y="${H - BOTTOM + 4}" text-anchor="end">0</text>
      <text x="${LEFT}" y="${H - 6}">${say('0회', '0')}</text>
      <text x="${W - RIGHT}" y="${H - 6}" text-anchor="end">${xMax}${say('회', ' updates')}</text>
      <circle class="cursor" r="5" fill="var(--text)" visibility="hidden"/></svg>`;
  }

  box.addEventListener('pointermove', event => {
    const rect = box.firstElementChild.getBoundingClientRect();
    const count = ((event.clientX - rect.left) / rect.width * W - LEFT) / (W - LEFT - RIGHT) * scale.xMax;
    const near = history.reduce((a, b) => (Math.abs(b.count - count) < Math.abs(a.count - count) ? b : a));
    const cursor = box.querySelector('.cursor');
    cursor.setAttribute('cx', scale.x(near.count));
    cursor.setAttribute('cy', scale.y(near.loss));
    cursor.setAttribute('visibility', 'visible');
    tip.textContent = say(`${near.count}회 · 평균 손실 ${near.loss.toFixed(3)}${near.single ? ` · ${singleLabel}` : ''}`,
      `${many(near.count, 'update')} · average loss ${near.loss.toFixed(3)}${near.single ? ` · ${singleLabel}` : ''}`);
  });
  box.addEventListener('pointerleave', () => {
    box.querySelector('.cursor').setAttribute('visibility', 'hidden');
    tip.textContent = '';
  });
  return draw;
}

// ---------- 연속 재생 ----------
// tick(할 수 있는가)를 초당 speed()번 부르고, 화면은 한 프레임에 한 번만 다시 그린다.
function createPlayer({ speed, tick, render }) {
  const FRAME_BUDGET = 25; // ms. 계산이 밀리면 횟수를 줄여 화면이 멈추지 않게 한다.
  const player = { playing: false };
  let lastTime = 0;
  let owed = 0;
  let frame = 0;
  let left = Infinity; // 남은 횟수
  let rate = null; // 횟수를 정했을 때의 속도
  let after = {};

  function loop(now) {
    if (!player.playing) return;
    // 다른 탭에 다녀와도 밀린 횟수를 한꺼번에 돌리지 않는다.
    owed += Math.min(Math.max(now - lastTime, 0) / 1000, 0.25) * (rate ?? speed());
    lastTime = now;
    const times = Math.floor(owed);
    owed -= times;
    const start = performance.now();
    for (let i = 0; i < times && player.playing; i++) {
      tick();
      left -= 1;
      if (player.playing) after.onTick?.();
      if (player.playing && left === 0) {
        player.pause();
        after.onDone();
      }
      if (performance.now() - start > FRAME_BUDGET) break;
    }
    if (times > 0) render();
    if (player.playing) frame = requestAnimationFrame(loop);
  }

  player.pause = () => {
    player.playing = false;
    cancelAnimationFrame(frame);
  };
  // count를 주면 속도 선택과 상관없이 몇 초 안에 그만큼만 돌고 onDone을 부른다.
  // 도중에 멈추거나 발산하면 onDone을 부르지 않는다.
  player.start = ({ count, onTick, onDone } = {}) => {
    player.pause();
    left = count ?? Infinity;
    rate = count ? Math.max(60, count / 5) : null;
    after = { onTick, onDone };
    player.playing = true;
    lastTime = performance.now();
    owed = 0;
    frame = requestAnimationFrame(loop);
  };
  return player;
}

const TOO_BIG = say('숫자가 너무 커져 계산을 멈췄습니다. 학습률을 낮추고 [R]로 처음부터 시작해 주세요.',
  'The numbers got too large, so the calculation stopped. Lower the learning rate, then press [R] to start over.');

function showPlaying(button, playing) {
  button.setAttribute('aria-pressed', playing);
  button.textContent = playing ? say('[P] 멈춤', '[P] Pause') : say('[P] 재생', '[P] Play');
}

// 횟수를 정해 학습하며 손실을 다섯 번쯤 나눠 찍는다.
// info()는 지금의 { count, loss }이다.
function trainFor(times, { player, app, info }) {
  const from = info();
  const every = Math.ceil(times / 5);
  player.start({
    count: times,
    onTick() {
      const now = info();
      const done = now.count - from.count;
      if (done % every === 0 && done < times) app.print(say(`${done}회  평균 손실 ${now.loss.toFixed(3)}`,
        `${many(done, 'update')}  average loss ${now.loss.toFixed(3)}`), 'muted');
    },
    onDone() {
      app.print(say(`${times}번 고쳐서 평균 벌점(손실)이 ${from.loss.toFixed(3)}점에서 ${info().loss.toFixed(3)}점이 됐어요.`,
        `${many(times, 'update')} took the average loss from ${from.loss.toFixed(3)} to ${info().loss.toFixed(3)}.`));
    }
  });
}

// 학습 전과 지금 모델이 쓴 글을 위아래로 견준다.
function printSample(app, lm, before, after) {
  app.print(say(`학습 전  ${before}`, `before  ${before}`), 'muted');
  app.print(say(`지금     ${after}`, `now     ${after}`), 'ok');
  app.print(stopReason(lm, after), 'muted');
}

// "AI가 쓴 글" 창. 최근에 쓴 글을 위에 두고, 멈춘 까닭은 방금 쓴 글에만 적는다.
function createWritten(box) {
  const MAX = 5;
  let list = [];
  const render = () => {
    box.innerHTML = list.length === 0
      ? say('<p class="muted">아직 쓴 글이 없습니다. 오른쪽 [이어 쓰기]를 누르면 여기에 나옵니다. 학습하기 전과 후에 한 번씩 눌러 비교해 보세요.</p>',
        '<p class="muted">Nothing written yet. Press [Write] on the right and the text will appear here. Try it once before training and once after, then compare.</p>')
      : list.map(({ text, count, note }, i) =>
        say(`<div class="line${i === 0 ? ' ok' : ''}"><span class="muted">수정 ${count}회</span><span>${escape(text)}</span></div>`,
          `<div class="line${i === 0 ? ' ok' : ''}"><span class="muted">${many(count, 'update')}</span><span>${escape(text)}</span></div>`) +
        (i === 0 ? `<p class="muted small">${escape(note)}</p>` : '')).join('');
  };
  return {
    clear() {
      list = [];
      render();
    },
    add(text, count, note) {
      list = [{ text, count, note }, ...list].slice(0, MAX);
      render();
      box.parentElement.scrollIntoView({ block: 'nearest' });
    }
  };
}

// 글쓰기가 왜 멈췄는지 알려준다.
function stopReason(lm, text) {
  const last = [...text].at(-1);
  return lm.hasData(lm.vocab.indexOf(last))
    ? say(`${SAMPLE_LEN}글자까지 썼습니다.`, `Stopped after ${SAMPLE_LEN} letters.`)
    : say(`"${show(last)}" 다음에 온 글자를 본 적이 없어 여기서 멈췄습니다.`,
      `Stopped here, because the AI has never seen anything come after "${show(last)}".`);
}
