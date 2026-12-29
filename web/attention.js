// 3단계 화면: 어텐션. 어느 글자가 어느 글자를 얼마나 보는지 표로 그린다.
function createAttention(lm, app) {
  const SIZE = 1120; // 화면에는 절반 크기로 줄여 선명하게 그린다
  const MAX_ROWS = 7;
  const net = () => lm.attention;
  const letter = i => show([...app.text()][i]);
  let grid = { left: 0, cell: 1 };
  let ratios = []; // 지금 표에 그려진 비율

  const view = {
    seen: (d, i) => d.ratios[i],
    describe: d => `앞의 ${d.pos + 1}글자를 봅니다. 정답은 "${show(lm.vocab[d.target])}"입니다.`,
    tell(d, stage, after) {
      const [answer, p] = [show(lm.vocab[d.target]), d.probs[d.target]];
      const top = [...d.ratios.keys()].reduce((a, b) => (d.ratios[b] > d.ratios[a] ? b : a));
      const most = `"${letter(top)}"(${top + 1}번째)`;
      return [
        () => `지금 글자 "${letter(d.pos)}"와 그 글자가 ${d.pos + 1}번째라는 위치를 각각 숫자로 바꿔 합쳤어요.`,
        () => `지금까지 나온 글자마다 관련도 점수를 매겼어요. ${most}의 점수가 ${signed(d.scores[top])}로 가장 높아요.`,
        () => `점수를 합이 100%인 비율로 바꿔 어디에 집중할지 정했어요. ${most}를 ${percent(d.ratios[top])}로 가장 많이 봐요.`,
        () => `그 비율대로 앞 글자의 정보를 섞어 다음 글자를 찍어 봤어요. 정답 "${answer}"에 준 확률은 ${percent(p)}예요.`,
        () => story.loss(p, d.loss),
        () => `벌점의 책임을 거꾸로 나눠 숫자 ${d.params.length}개를 고쳤어요! ${story.fixed(p, after.probs[d.target])}`
      ][stage]();
    },
    lines: () => [],
    render(d, { fixed, after, lr }) {
      const id = lm.pairs[d.pos][0];
      const parts = net().split(d.params);
      const row = (all, i) => all.slice(i * 8, i * 8 + 8);
      $('a-embed').innerHTML =
        `<div class="muted">글자 "${chapter.name(id)}"</div>${strip(row(parts.embed, id))}` +
        `<div class="muted">위치 ${d.pos + 1}</div>${strip(row(parts.place, d.pos))}`;

      // 글이 길면 많이 보는 글자만 골라 원래 순서로 늘어놓는다.
      const shown = [...d.ratios.keys()].sort((a, b) => d.ratios[b] - d.ratios[a]).slice(0, MAX_ROWS).sort((a, b) => a - b);
      const top = shown.reduce((a, b) => (d.ratios[b] > d.ratios[a] ? b : a));
      const rest = d.ratios.length - shown.length;
      const rows = (line, note) => shown.map(i =>
        `<div class="${i === top ? 'ok' : ''}">${escape(cell([...app.text()][i]))} ${String(i + 1).padStart(2)}번째 ${line(i)}</div>`).join('') +
        (rest > 0 ? `<div class="muted">${note}</div>` : '');
      $('a-scores').innerHTML = rows(i => signed(d.scores[i]).padStart(6), `나머지 ${rest}글자는 줄였습니다`);
      $('a-ratios').innerHTML = rows(i => `${bar(d.ratios[i])} ${percent(d.ratios[i]).padStart(6)}`,
        `나머지 ${rest}글자의 합 ${percent(1 - shown.reduce((s, i) => s + d.ratios[i], 0))}`);
      $('a-mixed').innerHTML = `<div class="muted">섞은 결과</div>${strip(d.mixed)}`;

      const grads = net().split(d.grad);
      const size = values => Math.hypot(...values);
      const groups = [['글자 임베딩', grads.embed], ['위치 임베딩', grads.place], ['Q (질문)', grads.query],
        ['K (이름표)', grads.key], ['V (내용)', grads.value], ['출력층', [...grads.out, ...grads.outBias]]];
      $('a-back').innerHTML = groups.map(([label, values]) =>
        `<div class="pair"><span>${label}</span><span>${size(values).toFixed(4)}</span></div>`).join('') +
        (d.pos === 0 ? '<div class="muted">볼 글자가 하나뿐이라 비율이 늘 100%입니다. 그래서 위치, Q, K의 기울기는 0입니다.</div>' : '');
      const index = [...grads.value.keys()].reduce((a, b) => (Math.abs(grads.value[b]) > Math.abs(grads.value[a]) ? b : a), 0);
      const at = parts.embed.length + parts.place.length + parts.query.length + parts.key.length + index;
      const [w, g] = [d.params[at], d.grad[at]];
      $('a-fix-numbers').innerHTML = '<div class="muted">예: V에서 기울기가 가장 큰 값</div>' + formula(
        mn(plain(w)) + mo('−') + mn(lr) + mo('×') + mo('(') + mn(plain(g)) + mo(')') + mo('≈') + mn(plain(fixed ? after.params[at] : w - Number(lr) * g)));

      drawTable(d.pos, d.ratios);
      $('a-top').textContent = `"${letter(d.pos)}"(${d.pos + 1}번째) 다음을 맞힐 때 가장 많이 보는 글자는 "${letter(top)}"(${top + 1}번째)입니다. 비율은 ${percent(d.ratios[top])}입니다.`;
      const [mean, without] = [net().meanLoss(), net().lossWithoutMixing()];
      $('a-loss-extra').innerHTML = `<p class="muted">앞 글자를 못 보게 하면</p><p id="a-without">${without.toFixed(3)}</p>`;
      const limit = lm.mlp.limit();
      $('a-loss-why').textContent = (limit > 0.0005
        ? `신경망은 이 글에서 ${limit.toFixed(3)} 아래로 내려가지 못합니다. 어텐션은 앞의 모든 글자와 그 위치를 볼 수 있어 그 아래로도 내려갑니다. `
        : '') + (mean < without / 2
        ? '앞 글자를 못 보게 하면 손실이 크게 오릅니다. 맞히는 데 어텐션을 실제로 쓰고 있다는 뜻입니다.'
        : '학습이 진행되면 "앞 글자를 못 보게 하면"의 손실과 차이가 벌어집니다.');
    }
  };

  const chapter = createNetChapter({ p: 'a', root: $('ch3'), lm, app, net, view, lrWarning: 1.2 });

  // ---------- 어텐션 표 ----------
  // 고른 행은 카드와 같은 값(수정 카드에서는 고치기 전 비율)으로 그린다.
  function drawTable(pos, row) {
    const canvas = $('a-table');
    const g = canvas.getContext('2d');
    const css = getComputedStyle(document.documentElement);
    const color = name => css.getPropertyValue(name).trim();
    const t = net().positions;
    ratios = net().ratios();
    ratios.set(row, pos * t);
    const left = 64;
    const size = Math.min((SIZE - left) / t, 110);
    grid = { left, cell: size };
    canvas.width = canvas.height = Math.ceil(left + size * t);
    canvas.style.maxWidth = `${canvas.width / 2}px`;
    canvas.dataset.pos = pos;
    canvas.dataset.row = [...ratios.slice(pos * t, pos * t + pos + 1)].join(',');
    g.font = `${Math.min(28, size * 0.9)}px D2Coding`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let r = 0; r < t; r++) {
      const y = left + r * size;
      g.fillStyle = color(r === pos ? '--accent' : '--muted');
      g.fillText(letter(r), left / 2, y + size / 2);
      g.fillStyle = color(r === pos ? '--accent' : '--muted');
      g.fillText(letter(r), y + size / 2, left / 2);
      for (let c = 0; c < t; c++) {
        const x = left + c * size;
        if (c > r) continue; // 뒤 글자는 볼 수 없다
        const ratio = ratios[r * t + c];
        g.globalAlpha = 1;
        g.fillStyle = color('--mid');
        g.fillRect(x, y, size - 2, size - 2);
        g.globalAlpha = ratio;
        g.fillStyle = color('--accent');
        g.fillRect(x, y, size - 2, size - 2);
        g.globalAlpha = 1;
        if (size >= 60) {
          g.fillStyle = color(ratio > 0.5 ? '--bg' : '--text');
          g.fillText(Math.round(ratio * 100), x + size / 2, y + size / 2);
        }
      }
    }
    g.strokeStyle = color('--text');
    g.lineWidth = 3;
    g.strokeRect(left, left + pos * size, size * (pos + 1) - 2, size - 2);
  }

  const cellAt = event => {
    const canvas = $('a-table');
    const rect = canvas.getBoundingClientRect();
    const at = (client, start, length) => Math.floor(((client - start) / length * canvas.width - grid.left) / grid.cell);
    const [row, col] = [at(event.clientY, rect.top, rect.height), at(event.clientX, rect.left, rect.width)];
    return row >= 0 && row < net().positions ? { row, col } : null;
  };
  $('a-table').addEventListener('click', event => {
    const hit = cellAt(event);
    if (hit) chapter.select(hit.row);
  });
  $('a-table').addEventListener('pointermove', event => {
    const hit = cellAt(event);
    $('a-table-tip').textContent = !hit || hit.col < 0 || hit.col >= net().positions ? ''
      : hit.col > hit.row ? '뒤에 올 글자라서 볼 수 없습니다.'
        : `"${letter(hit.row)}"(${hit.row + 1}번째)가 "${letter(hit.col)}"(${hit.col + 1}번째)를 ${percent(ratios[hit.row * net().positions + hit.col])} 봅니다.`;
  });
  $('a-table').addEventListener('pointerleave', () => { $('a-table-tip').textContent = ''; });
  $('a-table').addEventListener('keydown', event => {
    const by = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (!by) return;
    event.preventDefault();
    chapter.select(chapter.state.pos + by);
  });
  return chapter;
}
