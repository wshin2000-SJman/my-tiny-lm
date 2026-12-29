// 4단계 화면: 계산 그래프를 한 칸씩 앞으로, 다시 뒤로 따라가며 기울기를 채운다.
function createAutodiff(lm, app) {
  const LIMIT = 3; // 슬라이더 범위
  const LR = 0.1;
  const STEP_MS = 900;

  const EXAMPLES = [
    { inputs: [['a', 2], ['b', 1.5], ['c', -1]], learn: [0, 1, 2],
      formula: mi('L') + mo('=') + '<msup><mrow>' + mo('(') + mi('a') + mo('×') + mi('b') + mo('+') + mi('c') + mo(')') + '</mrow><mn>2</mn></msup>',
      note: '가장 단순한 예입니다. 곱하고, 더하고, 제곱합니다.' },
    { inputs: [['w₁', 0.5], ['x₁', 1], ['w₂', -1], ['x₂', 0.5], ['b', 0.2], ['정답', 1]], learn: [0, 2, 4],
      formula: mi('L') + mo('=') + '<msup><mrow>' + mo('(') + mi('tanh') + mo('(') + mi('w₁') + mi('x₁') + mo('+') + mi('w₂') + mi('x₂') + mo('+') + mi('b') + mo(')') + mo('−') + '<mtext>정답</mtext>' + mo(')') + '</mrow><mn>2</mn></msup>',
      note: 'tanh까지는 2단계의 뉴런과 같은 모양이고 그 뒤에 정답과의 차이를 제곱해 손실로 삼습니다. 여기서는 x를 고정된 데이터로 둡니다. 2단계에서는 x(임베딩)도 학습합니다.' },
    { inputs: [['w₁', 0.5], ['w₂', 1], ['w₃', -0.5]], learn: [0, 1, 2],
      formula: mi('L') + mo('=') + mo('−') + mi('ln') + '<mfrac><msup><mi>e</mi><mi>w₁</mi></msup><mrow><msup><mi>e</mi><mi>w₁</mi></msup>' + mo('+') + '<msup><mi>e</mi><mi>w₂</mi></msup>' + mo('+') + '<msup><mi>e</mi><mi>w₃</mi></msup></mrow></mfrac>',
      note: '1단계의 소프트맥스와 손실입니다. 정답은 첫 번째 글자입니다. 다 채우고 나면 기울기가 p − y와 같은지 확인해 보세요.' }
  ];
  const OPS = {
    add: ['+', '덧셈', '두 입력 모두 1'], sub: ['−', '뺄셈', '앞은 1, 뒤는 −1'], mul: ['×', '곱셈', '서로 상대의 값'],
    div: ['÷', '나눗셈', '위는 1/b, 아래는 −a/b²'], square: ['( )²', '제곱', '2 × 입력'], exp: ['exp', '지수', '결과값 그대로'],
    ln: ['ln', '로그', '1 ÷ 입력'], tanh: ['tanh', 'tanh', '1 − 결과²'], neg: ['× (−1)', '부호 바꾸기', '−1']
  };
  const unary = op => ['square', 'exp', 'ln', 'tanh', 'neg'].includes(op);

  // done: 지금까지 채운 칸 수. 앞으로 갈 때 연산마다 한 칸, 뒤로 갈 때 연산마다 한 칸이다.
  const state = { kind: 0, inputs: [], done: 0, timer: 0 };
  let nodes = [];
  const example = () => EXAMPLES[state.kind];
  const labels = () => example().inputs.map(([label]) => label);
  const num = v => (Math.abs(v) >= 1000 ? v.toExponential(1).replace('-', '−') : plain(v, 2));

  function choose(kind) {
    pause();
    Object.assign(state, { kind, inputs: EXAMPLES[kind].inputs.map(([, value]) => value), done: 0 });
    $('d-inputs').innerHTML = example().inputs.map(([label], i) =>
      `<label class="input-row"><span>${label}</span><input type="range" min="-${LIMIT}" max="${LIMIT}" step="0.1" data-i="${i}"><output></output></label>`).join('');
    render();
  }

  const opNodes = () => nodes.map((n, i) => ({ ...n, i })).filter(n => n.op !== 'leaf');

  // 지금 단계까지 도착한 기울기만 더한다. 끝까지 가면 Rust가 구한 기울기와 같다.
  function progress() {
    const ops = opNodes();
    const forward = Math.min(state.done, ops.length);
    const backward = Math.max(state.done - ops.length, 0);
    const known = new Set(nodes.flatMap((n, i) => (n.op === 'leaf' ? [i] : [])));
    ops.slice(0, forward).forEach(n => known.add(n.i));
    const grads = new Map();
    if (forward === ops.length) grads.set(nodes.length - 1, 1);
    const send = (to, value) => grads.set(to, (grads.get(to) ?? 0) + value);
    const passed = ops.slice(ops.length - backward).reverse();
    for (const n of passed) {
      const back = grads.get(n.i);
      send(n.a, back * n.da);
      if (!unary(n.op)) send(n.b, back * n.db);
    }
    const now = backward > 0 ? passed.at(-1) : forward > 0 ? ops[forward - 1] : null;
    return { ops, known, grads, now, backward, finished: backward === ops.length };
  }

  function step() {
    pause();
    advance();
    app.print(explain(progress()));
  }

  function advance() {
    const total = opNodes().length * 2;
    state.done = state.done === total ? 0 : state.done + 1;
    render();
    return state.done < total;
  }

  function pause() {
    clearInterval(state.timer);
    state.timer = 0;
  }

  function togglePlay() {
    if (state.timer) {
      pause();
      app.print('멈췄어요.');
    } else {
      if (state.done === opNodes().length * 2) state.done = 0;
      state.timer = setInterval(() => {
        if (!advance()) {
          pause();
          render();
          app.print('끝까지 갔어요. 모든 입력의 기울기가 나왔어요.');
        }
      }, STEP_MS);
    }
    render();
  }

  function reset() {
    choose(state.kind);
    app.print(`처음으로 돌아갔어요. ${story.start}`);
  }

  // 기울기의 반대쪽으로 입력을 조금 옮긴다. 모델이 배우는 과정과 같다.
  function descend() {
    if (!progress().finished) return;
    for (const i of example().learn) {
      state.inputs[i] = Math.min(Math.max(state.inputs[i] - LR * nodes[i].grad, -LIMIT), LIMIT);
    }
    const before = nodes.at(-1).value;
    render();
    $('d-descend-note').textContent = `L이 ${plain(before)}에서 ${plain(nodes.at(-1).value)}로 바뀌었습니다.`;
    app.print($('d-descend-note').textContent);
  }

  // ---------- 그래프 그리기 ----------
  const [BOX_W, BOX_H, GAP_X, GAP_Y] = [118, 72, 38, 16];

  // 입력을 왼쪽에 세우고, 연산은 자기 입력보다 한 칸 오른쪽에 둔다.
  function layout() {
    const place = [];
    nodes.forEach((n, i) => {
      if (n.op === 'leaf') place.push({ col: 0, row: i });
      else place.push({
        col: 1 + Math.max(place[n.a].col, place[n.b].col),
        row: (place[n.a].row + place[n.b].row) / 2
      });
    });
    return place.map(({ col, row }) => ({ x: 8 + col * (BOX_W + GAP_X), y: 8 + row * (BOX_H + GAP_Y) }));
  }

  function drawGraph({ known, grads, now, backward }) {
    const at = layout();
    const width = Math.max(...at.map(p => p.x)) + BOX_W + 8;
    const height = Math.max(...at.map(p => p.y)) + BOX_H + 8;
    const edges = nodes.flatMap((n, i) => n.op === 'leaf' ? [] : (unary(n.op) ? [n.a] : [n.a, n.b]).map(from => {
      const active = now?.i === i;
      const [x1, y1, x2, y2] = [at[from].x + BOX_W, at[from].y + BOX_H / 2, at[i].x, at[i].y + BOX_H / 2];
      // 여러 칸을 건너뛰는 선은 사이에 있는 상자를 피해 바깥쪽으로 돌아간다.
      const far = x2 - x1 > BOX_W;
      const bow = !far ? 0 : y1 < y2 ? -70 : 50;
      const reach = far ? 60 : 24;
      return `<path d="M${x1} ${y1}C${x1 + reach} ${y1 + bow} ${x2 - reach} ${y2 + bow} ${x2} ${y2}" fill="none" stroke-width="${active ? 2.5 : 1}" stroke="var(${active ? backward ? '--warn' : '--ok' : '--line'})"/>`;
    }));
    const boxes = nodes.map((n, i) => {
      const { x, y } = at[i];
      const root = i === nodes.length - 1;
      const title = n.op === 'leaf' ? labels()[i] : OPS[n.op][0] + (root ? ' = L' : '');
      return `<g data-node="${i}"${grads.has(i) ? ` data-grad="${grads.get(i)}"` : ''}>
        <rect x="${x}" y="${y}" width="${BOX_W}" height="${BOX_H}" fill="var(--bg)" stroke="var(${now?.i === i ? backward ? '--warn' : '--ok' : '--line'})" stroke-width="${now?.i === i ? 2 : 1}"/>
        <text x="${x + 10}" y="${y + 20}" class="title">${title}</text>
        <text x="${x + 10}" y="${y + 41}" class="value">${known.has(i) ? `값 ${num(n.value)}` : ''}</text>
        <text x="${x + 10}" y="${y + 61}" class="grad">${grads.has(i) ? `기울기 ${num(grads.get(i))}` : ''}</text></g>`;
    });
    // 글자가 읽히도록 85%까지만 줄이고, 넘치면 그래프만 가로로 스크롤해 지금 칸을 따라간다.
    const box = $('d-graph');
    box.innerHTML = `<svg viewBox="0 0 ${width} ${height}" style="max-width:${width}px;min-width:${width * 0.85}px" role="img" aria-label="계산 그래프">${edges.join('')}${boxes.join('')}</svg>`;
    if (now) box.scrollLeft = (at[now.i].x + BOX_W / 2) / width * box.scrollWidth - box.clientWidth / 2;
    else box.scrollLeft = 0;
  }

  // 지금 채운 칸을 말로 풀어 쓴다.
  function explain({ ops, grads, now, backward, finished }) {
    if (!now) return '앞으로 갈 때는 결과를 계산하고, 뒤로 갈 때는 어느 숫자가 그 결과에 얼마나 영향을 줬는지 찾습니다. [Space]를 누르면 왼쪽부터 한 칸씩 계산합니다.';
    const [, name, rule] = OPS[now.op];
    if (backward === 0) {
      const inputs = unary(now.op) ? num(nodes[now.a].value) : `${num(nodes[now.a].value)}, ${num(nodes[now.b].value)}`;
      return `앞으로 ${state.done}/${ops.length}, 결과를 계산하는 중: ${name}. ${inputs} → ${num(now.value)}` +
        (state.done === ops.length ? '. 끝까지 왔습니다. L을 L로 미분하면 1이므로 여기서 1을 들고 뒤로 돌아갑니다.' : '');
    }
    const back = grads.get(now.i);
    const send = (d) => `${num(back)} × ${num(d)} = ${num(back * d)}`;
    return `뒤로 ${backward}/${ops.length}, 원인을 거슬러 찾는 중: ${name}의 미분은 "${rule}"입니다. 뒤에서 온 기울기에 곱해 앞으로 넘깁니다: ` +
      (unary(now.op) ? send(now.da) : `${send(now.da)}, ${send(now.db)}`) +
      (finished ? '. 모든 입력의 기울기가 나왔습니다.' : '');
  }

  function render() {
    nodes = lm.graph(state.kind, state.inputs);
    const p = progress();
    document.querySelectorAll('#d-examples button').forEach((button, i) => button.setAttribute('aria-pressed', i === state.kind));
    $('d-formula').innerHTML = `<math class="formula" display="block">${example().formula}</math>`;
    $('d-note').textContent = example().note;
    document.querySelectorAll('#d-inputs input').forEach((input, i) => {
      input.value = state.inputs[i];
      input.nextElementSibling.textContent = signed(state.inputs[i]);
    });
    $('d-descend').disabled = !p.finished;
    $('d-descend-note').textContent = p.finished ? '' : '기울기를 끝까지 채우면 누를 수 있습니다.';
    showPlaying($('d-play'), state.timer !== 0);
    $('d-explain').textContent = explain(p);
    drawGraph(p);
    app.showStatus();
  }

  const status = () => {
    const ops = opNodes().length;
    return `${state.timer ? '재생 중' : '멈춤'} · 앞으로 ${Math.min(state.done, ops)}/${ops} · 뒤로 ${Math.max(state.done - ops, 0)}/${ops}`;
  };

  // ---------- 검산 ----------
  const tiny = gap => {
    if (gap === 0) return '0';
    if (!Number.isFinite(gap)) return '계산할 수 없음';
    const [head, power] = gap.toExponential(1).split('e');
    return `${head} × 10<sup>${power.replace('-', '−').replace('+', '')}</sup>`;
  };
  $('d-verify').addEventListener('click', () => {
    const rows = ['1 글자 하나', '2 신경망', '3 어텐션'].map((title, i) => ({ title, ...lm.verify(i + 1) }));
    const same = rows.every(r => r.gap < 1e-9);
    $('d-report').innerHTML = `<table><tr><th>모델</th><th>파라미터</th><th>적어 둔 값</th><th>가장 큰 차이</th></tr>${rows.map(r =>
      `<tr data-gap="${r.gap}"><td>${r.title}</td><td>${r.params.toLocaleString()}개</td><td>${r.nodes.toLocaleString()}개</td><td>${tiny(r.gap)}</td></tr>`).join('')}</table>
      <p class="${same ? 'ok' : 'warn'}">${same
        ? '두 방법으로 구한 기울기가 같습니다. 남은 차이는 컴퓨터가 소수를 반올림하며 생긴 것입니다.'
        : '차이가 큽니다. 파라미터가 너무 커져 계산이 정확하지 않을 수 있습니다. 1~3단계에서 [R]을 누른 뒤 다시 해보세요.'}</p>`;
    app.print(same ? '검산했어요. 두 방법으로 구한 기울기가 같아요.' : '검산했어요. 두 방법의 차이가 커요. 가운데 표를 확인해 주세요.', same ? 'ok' : 'warn');
    $('d-check').scrollIntoView({ block: 'nearest' });
  });

  $('d-examples').addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button) choose(Number(button.dataset.kind));
  });
  $('d-inputs').addEventListener('input', event => {
    pause();
    state.inputs[Number(event.target.dataset.i)] = Number(event.target.value);
    render();
  });
  $('d-step').addEventListener('click', () => app.act('step'));
  $('d-play').addEventListener('click', () => app.act(state.timer ? 'stop' : 'play'));
  $('d-reset').addEventListener('click', () => app.act('reset'));
  $('d-descend').addEventListener('click', descend);

  function onText() {
    $('d-report').innerHTML = '';
    choose(state.kind);
  }
  // 다른 단계에서 모델이 바뀌었을 수 있으니 예전 검산 결과를 지운다.
  const onOpen = () => { $('d-report').innerHTML = ''; };
  return { onText, onOpen, render, step, togglePlay, reset, playing: () => state.timer !== 0, pause, status };
}
