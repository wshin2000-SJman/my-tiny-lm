// 3단계 화면: 어텐션. 어느 글자가 어느 글자를 얼마나 보는지 표로 그린다.
function createAttention(lm, app) {
  const SIZE = 1120; // 화면에는 절반 크기로 줄여 선명하게 그린다
  const MAX_ROWS = 7;
  const net = () => lm.attention;
  const letter = i => show([...app.text()][i]);
  let grid = { left: 0, cell: 1 };
  let ratios = []; // 지금 표에 그려진 비율
  let twins = null; // 설명에 쓸 예. 글이 바뀔 때 다시 찾는다

  // 바로 앞이 가장 길게 똑같은데 서로 다른 두 글자를 찾는다. 둘을 구분하는 단서는 똑같은 부분의 바로 앞 글자다.
  function findTwins() {
    const text = [...app.text()];
    let best = null;
    for (let b = 2; b < text.length; b++) {
      for (let a = 1; a < b; a++) {
        if (text[a] === text[b]) continue;
        let same = 0;
        while (same < a && text[a - 1 - same] === text[b - 1 - same]) same++;
        if (same > (best?.same ?? 0)) best = { a, b, same };
      }
    }
    if (!best) return null;
    const clues = [best.a, best.b].map(i => i - 1 - best.same).filter(i => i >= 0);
    // 앞 글자가 글의 맨 앞까지 똑같으면 단서는 뒤 글자에만 있다.
    return { ...best, clues, word: clues.length === 2 ? best.a : best.b };
  }

  const at = i => `"${letter(i)}"(${i + 1}번째)`;
  const twinsText = ({ a, b, same, clues }) => `${at(a)}와 ${at(b)}는 바로 앞 ${same}글자가 똑같습니다. ` +
    `둘을 구분하는 단서는 더 앞에 있는 ${clues.map(at).join('와 ')}입니다. `;

  // 3-1: 앞 3글자로 막히는 자리가 있는지 지금 글에서 찾아 적는다.
  const farText = () => (!twins
    ? '이 글은 지금 글자만 알아도 다음 글자가 정해집니다. 멀리 볼 필요가 없는 글입니다. 아래 버튼을 눌러 신경망이 맞히지 못한 글로 바꿔 보세요.'
    : twinsText(twins) + (twins.same >= 3
      ? '신경망이 보는 앞 3글자 안에는 이 단서가 없습니다. 그래서 신경망은 둘을 구분하지 못합니다.'
      : '이 단서는 앞 3글자 안에 있어 신경망으로도 맞힐 수 있습니다. 아래 버튼을 눌러 단서가 더 멀리 있는 글로 바꿔 보세요.'));

  // 지금 글에서 찾은 예를 표와 같은 숫자로 풀어 쓴다.
  function example(d) {
    if (!twins) return '이 글은 지금 글자만 알아도 다음 글자가 정해집니다. 그래서 앞의 어느 글자를 많이 보든 맞힐 수 있습니다.';
    const { clues, word } = twins;
    const pos = word - 1;
    const row = ratios.slice(pos * net().positions, pos * net().positions + word);
    const top = row.indexOf(Math.max(...row));
    const p = (pos === d.pos ? d.probs : net().inspect(pos).probs)[lm.pairs[pos][1]];
    const enough = '학습한 글이 하나뿐이라 몇 번째 글자인지만 알아도 답을 구분할 수 있';
    const lesson = ' 많은 글을 학습해야 위치가 아니라 내용을 보고 맞히게 됩니다.';
    return twinsText(twins) +
      `지금 모델은 ${at(word)}를 맞힐 때 ${at(top)}를 ${percent(row[top])}로 가장 많이 봅니다. 정답에 준 확률은 ${percent(p)}입니다. ` +
      (p < 0.8 ? '아직 학습이 부족합니다. 학습시키면서 어느 글자의 비율이 높아지는지 살펴보세요.'
        : letter(top) !== letter(clues[0]) ? `가장 많이 보는 글자가 단서가 아닌데도 정답을 맞힙니다. ${enough}기 때문입니다.${lesson}`
          : `이번에는 단서를 가장 많이 보고 정답을 맞힙니다. 하지만 ${enough}어서, 시작값에 따라서는 다른 글자를 보고 맞히기도 합니다.${lesson}`);
  }

  const view = {
    pages: ['멀리 보기', '위치', '질문과 이름표', '비율', '섞어서 예측', '손실과 수정', '어텐션 표', '평균 손실'],
    pageOf: [1, 2, 3, 4, 5, 5],
    guides: [
      '가운데 버튼을 눌러 신경망이 맞히지 못한 글을 불러와 보세요.',
      '글자와 위치가 더해진 숫자를 확인하고 [다음]을 누릅니다.',
      '어느 글자의 관련도 점수가 가장 높은지 확인하고 [다음]을 누릅니다.',
      '점수가 비율로 바뀐 것을 확인하고 [다음]을 누릅니다.',
      '비율대로 섞은 결과와 정답의 확률을 확인하고 [다음]을 누릅니다.',
      '[다음]을 한 번 누르면 손실을 구하고, 한 번 더 누르면 숫자를 모두 고칩니다.',
      '가운데 표에서 행을 눌러 보고, [P] 재생으로 비율이 바뀌는 모습을 살펴봅니다.',
      '[50회 학습]을 여러 번 눌러 손실을 줄인 뒤 [이어 쓰기]로 글을 쓰게 해 봅니다.'
    ],
    groups: v => [['글자 임베딩', v, 8], ['위치 임베딩', net().positions, 8], ['Q (질문)', 8, 8], ['K (이름표)', 8, 8],
      ['V (내용)', 8, 8], ['출력층 가중치 U', v, 8], ['출력층 편향 c', v, 1]],
    onReset() {
      twins = findTwins();
      $('a-far').textContent = farText();
    },
    seen: (d, i) => d.ratios[i],
    describe: d => `앞의 ${d.pos + 1}글자를 봅니다. 정답은 "${show(lm.vocab[d.target])}"입니다.`,
    tell(d, stage, after) {
      const [answer, p] = [show(lm.vocab[d.target]), d.probs[d.target]];
      const top = [...d.ratios.keys()].reduce((a, b) => (d.ratios[b] > d.ratios[a] ? b : a));
      const most = `"${letter(top)}"(${top + 1}번째)`;
      return [
        () => `지금 글자 "${letter(d.pos)}"와 그 글자가 ${d.pos + 1}번째라는 위치를 각각 숫자로 바꿔서 더했어요.`,
        () => `지금까지 나온 글자마다 관련도 점수를 매겼어요. ${most}의 점수가 ${signed(d.scores[top], 3)}로 가장 높아요.`,
        () => `점수를 합이 100%인 비율로 바꿔 어느 글자에 집중할지 정했어요. ${most}를 ${percent(d.ratios[top])}로 가장 많이 봐요.`,
        () => `그 비율대로 앞 글자의 정보를 섞어 다음 글자를 예측해 봤어요. 정답 "${answer}"에 준 확률은 ${percent(p)}예요.`,
        () => story.loss(p, d.loss),
        () => `역전파로 기울기를 구해 숫자 ${d.params.length}개를 고쳤어요! ${story.fixed(p, after.probs[d.target])}`
      ][stage]();
    },
    lines: () => [],
    render(d, { fixed, after, lr }) {
      const id = lm.pairs[d.pos][0];
      const parts = net().split(d.params);
      const row = (all, i) => all.slice(i * 8, i * 8 + 8);
      $('a-embed').innerHTML =
        `<div class="muted">글자 "${chapter.name(id)}"</div>${strip(row(parts.embed, id))}` +
        `<div class="muted">위치 ${d.pos + 1}</div>${strip(row(parts.place, d.pos))}` +
        `<div class="muted">더한 값</div>${strip(row(parts.embed, id).map((e, i) => e + row(parts.place, d.pos)[i]))}`;

      // 글이 길면 많이 보는 글자만 골라 원래 순서로 늘어놓는다.
      const shown = [...d.ratios.keys()].sort((a, b) => d.ratios[b] - d.ratios[a]).slice(0, MAX_ROWS).sort((a, b) => a - b);
      const top = shown.reduce((a, b) => (d.ratios[b] > d.ratios[a] ? b : a));
      const rest = d.ratios.length - shown.length;
      const rows = (line, note) => shown.map(i =>
        `<div class="${i === top ? 'ok' : ''}">${escape(cell([...app.text()][i]))} ${String(i + 1).padStart(2)}번째 ${line(i)}</div>`).join('') +
        (rest > 0 ? `<div class="muted">${note}</div>` : '');
      $('a-scores').innerHTML = rows(i => signed(d.scores[i], 3).padStart(7), `나머지 ${rest}글자는 생략했습니다`);
      $('a-ratios').innerHTML = rows(i => `${bar(d.ratios[i])} ${percent(d.ratios[i]).padStart(6)}`,
        `나머지 ${rest}글자의 합 ${percent(1 - shown.reduce((s, i) => s + d.ratios[i], 0))}`);
      $('a-mixed').innerHTML = `<div class="muted">섞은 결과</div>${strip(d.mixed)}`;

      // 3-3: 질문과 가장 잘 맞는 이름표를 칸마다 곱해 더한다.
      const best = row(d.keys, top);
      const products = [...d.query].map((q, i) => q * best[i]);
      const line = (label, values, mark = '') => `<tr><th>${label}</th>${[...values].map(v => `<td${mark && ` ${mark}="${v}"`}>${plain(v)}</td>`).join('')}</tr>`;
      const sum = d.scores[top] * Math.sqrt(8);
      $('a-match').innerHTML = line('질문', d.query) + line('이름표', best) + line('곱한 값', products, 'data-value') +
        `<tr><th>모두 더한 값</th><td colspan="8" data-sum="${sum}">${plain(sum)}</td></tr>` +
        `<tr><th>÷ √8 (약 2.828)</th><td colspan="8" class="ok">${plain(d.scores[top])}</td></tr>`;

      // 3-5: 내용의 첫 번째 숫자를 비율대로 섞는다.
      const part = i => d.ratios[i] * d.values[i * 8];
      const others = d.mixed[0] - shown.reduce((s, i) => s + part(i), 0);
      $('a-mix').innerHTML = '<tr><th>글자</th><th>비율</th><th>내용의 첫 번째 값</th><th>곱한 값</th></tr>' + shown.map(i =>
        `<tr><th>"${escape(letter(i))}" ${i + 1}번째</th><td>${percent(d.ratios[i])}</td><td>${plain(d.values[i * 8])}</td><td data-value="${part(i)}">${plain(part(i))}</td></tr>`).join('') +
        (rest > 0 ? `<tr><th colspan="3">나머지 ${rest}글자</th><td data-value="${others}">${plain(others)}</td></tr>` : '') +
        `<tr><th colspan="3">모두 더한 값 = 섞은 결과의 첫 번째 값</th><td class="ok" data-sum="${d.mixed[0]}">${plain(d.mixed[0])}</td></tr>`;

      fillLive($('ch3'), {
        letter: letter(d.pos), place: d.pos + 1, best: letter(top), bestPlace: top + 1, bestRatio: percent(d.ratios[top]),
        answer: show(lm.vocab[d.target]), chance: percent(d.probs[d.target]),
        count: chapter.state.count, mean: net().meanLoss().toFixed(3)
      });

      const grads = net().split(d.grad);
      const size = values => Math.hypot(...values);
      const groups = [['글자 임베딩', grads.embed], ['위치 임베딩', grads.place], ['Q (질문)', grads.query],
        ['K (이름표)', grads.key], ['V (내용)', grads.value], ['출력층', [...grads.out, ...grads.outBias]]];
      $('a-back').innerHTML = groups.map(([label, values]) =>
        `<div class="pair"><span>${label}</span><span>${size(values).toFixed(4)}</span></div>`).join('') +
        (d.pos === 0 ? '<div class="muted">볼 수 있는 글자가 하나뿐이라 비율이 항상 100%입니다. 그래서 위치, Q, K의 기울기는 0입니다.</div>' : '');
      const index = [...grads.value.keys()].reduce((a, b) => (Math.abs(grads.value[b]) > Math.abs(grads.value[a]) ? b : a), 0);
      const at = parts.embed.length + parts.place.length + parts.query.length + parts.key.length + index;
      const [w, g] = [d.params[at], d.grad[at]];
      $('a-fix-numbers').innerHTML = '<div class="muted">예: V에서 기울기가 가장 큰 값</div>' + formula(
        mn(plain(fixed ? after.params[at] : w - Number(lr) * g)) + mo('←') + mn(plain(w)) + mo('−') + mn(lr) + mo('×') + mo('(') + mn(plain(g)) + mo(')'));

      drawTable(d.pos, d.ratios);
      $('a-example').textContent = example(d);
      $('a-top').textContent = `"${letter(d.pos)}"(${d.pos + 1}번째) 다음을 맞힐 때 가장 많이 보는 글자는 "${letter(top)}"(${top + 1}번째)입니다. 비율은 ${percent(d.ratios[top])}입니다.`;
      const [mean, without] = [net().meanLoss(), net().lossWithoutMixing()];
      $('a-loss-extra').innerHTML = `<p class="muted">앞 글자를 못 보게 하면</p><p id="a-without">${without.toFixed(3)}</p>`;
      const limit = lm.mlp.limit();
      $('a-loss-why').textContent = (limit > 0.0005
        ? `신경망은 이 글에서 ${limit.toFixed(3)} 아래로 내려가지 못합니다. 어텐션은 앞의 모든 글자와 그 위치를 볼 수 있어 그 아래로도 내려갑니다. `
        : '') + (mean < without / 2
        ? '앞 글자를 못 보게 하면 손실이 크게 오릅니다. 다음 글자를 맞힐 때 어텐션을 실제로 쓰고 있다는 뜻입니다.'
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
