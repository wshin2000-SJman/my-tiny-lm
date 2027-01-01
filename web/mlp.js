// 2단계 화면: 신경망. 글자를 평면 위의 점으로 그리고, 학습하며 움직이는 자취를 남긴다.
function createMlp(lm, app) {
  const SIZE = 420;
  const MAX_TRAIL = 60;
  const net = () => lm.mlp;
  const embedOf = params => params.slice(0, (lm.vocab.length + 1) * 2);
  const trail = createLog(MAX_TRAIL);
  let range = 1.5;
  let dragging = null;

  // 앞 3글자를 HTML에 넣지 않고 글자로만 쓸 때
  const contextText = context => [...context].map(i => show(lm.vocab[i] ?? '∅')).join('');

  // 2-1: 앞 글자 하나로는 구분할 수 없는 자리에서 앞 3글자를 견준다. 그런 자리가 없으면 글의 앞부분을 보인다.
  function buildContexts() {
    const MAX_ROWS = 8;
    const unsure = findUnsure(lm);
    const all = lm.pairs.map(([from, target], pos) => ({ from, target, context: [...net().inspect(pos).context] }))
      .filter(row => !unsure || row.from === unsure.id);
    const rows = all.slice(0, unsure ? MAX_ROWS : 3);
    $('n-contexts').innerHTML = say('<tr><th>앞 3글자</th><th>다음 글자</th></tr>',
      '<tr><th>Last 3 letters</th><th>Next letter</th></tr>') + rows.map(({ context, target }) =>
      `<tr><td>${context.map((i, at) => `<span class="token${at === 2 ? ' from' : ''}">${chapter.name(i)}</span>`).join('')}</td>` +
      `<td><span class="token to">${chapter.name(target)}</span></td></tr>`).join('') +
      (all.length > rows.length && unsure ? say(`<tr><th colspan="2">나머지 ${all.length - rows.length}곳은 생략했습니다</th></tr>`,
        `<tr><th colspan="2">${all.length - rows.length} more not shown</th></tr>`) : '');
    const same = all.find((a, i) => all.slice(0, i).some(b => b.target !== a.target && String(b.context) === String(a.context)));
    $('n-contexts-why').textContent = !unsure
      ? say('이 글은 바로 앞 글자 하나만 봐도 다음 글자가 정해집니다. 앞 3글자를 봐도 마찬가지입니다.',
        'In this text, the letter right before is enough to know the next one, so looking at the last 3 letters gives the same answer.')
      : same
        ? say(`앞 3글자가 똑같이 "${contextText(same.context)}"인데 다음 글자가 다른 곳이 있습니다. 이런 곳은 3글자를 봐도 구분할 수 없습니다.`,
          `In some places the last 3 letters are the same, "${contextText(same.context)}", but the next letter is different. Even with 3 letters, there's no way to tell these places apart.`)
        : say(`바로 앞 글자는 모두 "${show(lm.vocab[unsure.id])}"이지만, 앞 3글자까지 보면 다음 글자를 하나로 정할 수 있습니다.`,
          `In every row of this table, the letter right before is "${show(lm.vocab[unsure.id])}", but once you look at the last 3 letters, there's only one possible next letter.`);
    return unsure
      ? say(`지금 글에서 "${show(lm.vocab[unsure.id])}" 다음에 올 수 있는 글자는 ${unsure.nexts.map(i => `"${show(lm.vocab[i])}"`).join(', ')}입니다. `,
        `In this text, "${show(lm.vocab[unsure.id])}" can be followed by ${listed(unsure.nexts.map(i => `"${show(lm.vocab[i])}"`), 'or')}. `) +
        say(`앞 글자 하나만 봐서는 이 중 무엇인지 알 수 없습니다. 그래서 1단계의 평균 손실은 ${lm.lossFloor().toFixed(3)} 아래로 내려가지 못했습니다.`,
          `One letter isn't enough to tell which it will be, and that's why the average loss in stage 1 couldn't go below ${lm.lossFloor().toFixed(3)}.`)
      : say('지금 글은 앞 글자 하나만 봐도 다음 글자가 정해지지만, 대부분의 글은 그렇지 않습니다. 같은 글자 다음에도 여러 글자가 올 수 있기 때문입니다.',
        'In this text, one letter is enough to know the next. Most texts aren\'t like that, because the same letter can be followed by different ones.');
  }
  let why = '';

  // 곱해서 더하는 과정을 표로 적는다. 합은 Rust가 구한 값을 그대로 쓴다.
  const products = (heads, rows, ends) => `<tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr>` +
    rows.map(([label, a, b]) => `<tr><th>${label}</th><td>${plain(a)}</td><td>${plain(b)}</td><td data-value="${a * b}">${plain(a * b)}</td></tr>`).join('') +
    ends.map(([label, value, kind]) => `<tr><th colspan="3">${label}</th><td class="${kind === 'result' ? 'ok' : ''}" data-${kind}="${value}">${plain(value)}</td></tr>`).join('');

  const view = {
    pages: say(['앞 3글자', '임베딩', '은닉층', '예측과 손실', '역전파', '수정', '임베딩 지도', '평균 손실'],
      ['Last 3 letters', 'Embedding', 'Hidden layer', 'Prediction and loss', 'Backpropagation', 'Update', 'Embedding map', 'Average loss']),
    pageOf: [1, 2, 3, 3, 4, 5],
    guides: [
      say('앞 3글자가 어떻게 다른지 살펴봅니다. 학습할 글을 바꿔 봐도 됩니다.',
        'See how the last 3 letters differ. You can also change the training text.'),
      say('글자가 어떤 숫자로 바뀌었는지 확인하고 [다음]을 누릅니다.', 'See which numbers each letter turned into, then press [Next].'),
      say('첫 번째 뉴런의 계산 과정을 확인하고 [다음]을 누릅니다.', 'See how the first neuron gets its result, then press [Next].'),
      say('[다음]을 한 번 누르면 예측을, 한 번 더 누르면 손실을 계산합니다.', 'Press [Next] once for the prediction, and once more for the loss.'),
      say('기울기가 어떻게 전달되는지 확인하고 [다음]을 누릅니다.', 'See how the gradient is passed back, then press [Next].'),
      say('학습률로 고치는 폭을 정하고 [다음]을 눌러 숫자를 고칩니다.',
        'Set the size of the update with the learning rate, then press [Next] to update the numbers.'),
      say('글자를 끌어서 옮겨 보고, [P] 재생으로 학습하면 어디로 움직이는지 봅니다.',
        'Drag the letters around, then press [P] Play to see where training moves them.'),
      say('[50회 학습]으로 손실을 줄인 뒤 [이어 쓰기]로 글을 쓰게 해 봅니다.', 'Lower the loss with [Train 50], then let the AI write with [Write].')
    ],
    groups: v => [[say('글자 임베딩(∅ 포함)', 'Letter embeddings (with ∅)'), v + 1, 2], [say('은닉층 가중치 W', 'Hidden layer weights W'), 8, 6], [say('은닉층 편향 b', 'Hidden layer biases b'), 8, 1], [say('출력층 가중치 U',
      'Output layer weights U'), v, 8], [say('출력층 편향 c',
      'Output layer biases c'), v, 1]],
    onReset() {
      trail.reset({ count: 0, embed: embedOf(net().params()) });
      why = buildContexts();
      $('n-plane-first').textContent = net().meanLoss().toFixed(3);
    },
    onRecord(count) { trail.push({ count, embed: embedOf(net().params()) }); },
    seen: (d, i) => (i > d.pos - 3 ? 0 : null),
    describe: d => say(`앞 3글자는 "${contextText(d.context)}", 정답은 "${show(lm.vocab[d.target])}"입니다.`,
      `The last 3 letters are "${contextText(d.context)}" and the correct answer is "${show(lm.vocab[d.target])}".`),
    tell(d, stage, after) {
      const [answer, p] = [show(lm.vocab[d.target]), d.probs[d.target]];
      return [
        () => say(`앞 3글자 "${contextText(d.context)}"를 숫자로 바꿨어요. 글자마다 2개씩, 모두 6개예요.`,
          `Turned the last 3 letters, "${contextText(d.context)}", into numbers: 2 for each letter, 6 in all.`),
        () => say('뉴런 8개가 그 숫자 6개로 각자 계산해서 새 숫자 8개를 만들었어요.',
          'Each of the 8 neurons used those 6 numbers to calculate a result of its own, which makes 8 new numbers.'),
        () => say(`뉴런의 결과로 다음 글자를 예측해 봤어요. 정답 "${answer}"에 준 확률은 ${percent(p)}예요.`,
          `Used the neurons' results to predict the next letter. The correct answer, "${answer}", got ${percent(p)}.`),
        () => story.loss(p, d.loss),
        () => say('벌점에서 출발해 거꾸로 따라가며, 어느 숫자가 벌점에 얼마나 영향을 줬는지 계산했어요. 이것이 역전파예요.',
          'Started from the loss and worked backward to find out how much each number affected it. This is backpropagation.'),
        () => say(`숫자 ${d.params.length}개를 조금씩 고쳤어요! ${story.fixed(p, after.probs[d.target])}`,
          `Updated ${d.params.length} numbers a little! ${story.fixed(p, after.probs[d.target])}`)
      ][stage]();
    },
    lines() {
      const limit = net().limit();
      return limit > 0.0005 ? [{ value: limit, label: say('3글자의 한계', '3-letter limit') }] : [];
    },
    render(d, { fixed, after, lr }) {
      const names = [...d.context].map(i => chapter.name(i));
      $('n-embed').innerHTML = names.map((ch, i) =>
        `<div>${ch.padEnd(ch === '␣' || ch === '∅' ? 2 : 1)} (${signed(d.x[i * 2])}, ${signed(d.x[i * 2 + 1])})</div>`).join('');
      $('n-hidden').innerHTML = strip(d.h);
      $('n-hidden-numbers').innerHTML = formula('<msub><mi>h</mi><mn>1</mn></msub>' + mo('=') + mi('tanh') + mo('(') +
        mn(plain(d.sums[0])) + mo(')') + mo('≈') + mn(plain(d.h[0])));

      const v = lm.vocab.length;
      const parts = net().split(d.params);
      const [bias, h] = [parts.hiddenBias[0], d.h[0]];
      $('n-neuron').innerHTML = products([say('입력', 'Input'), say('값', 'Value'), say('가중치', 'Weight'), say('① 곱한 값', '① Product')],
        [...d.x].map((x, i) => [say(`"${names[i >> 1]}"의 ${i % 2 === 0 ? '첫' : '두'} 번째 값`,
          `${i % 2 === 0 ? '1st' : '2nd'} number of "${names[i >> 1]}"`), x, parts.hidden[i]]),
        [[say('편향', 'Bias'), bias, 'value'], [say('② 모두 더한 값', '② Sum'), d.sums[0], 'sum'], [say('③ tanh에 넣은 결과', '③ After tanh'), h, 'result']]);
      $('n-blame').innerHTML = products([say('글자', 'Letter'), say('점수의 기울기', 'Gradient of the score'), say('가중치', 'Weight'), say('곱한 값', 'Product')],
        [...d.dScores].map((g, i) => [chapter.name(i), g, parts.out[i * 8]]),
        [[say('모두 더한 값 = 첫 번째 뉴런의 기울기', 'Sum = gradient of the first neuron'), d.dH[0], 'result']]);
      fillLive($('ch2'), {
        why, kinds: v, cube: v ** 3, context: contextText(d.context), answer: show(lm.vocab[d.target]),
        chance: percent(d.probs[d.target]), outputs: v * 8 + v, params: d.params.length
      });
      $('n-plane-loss').textContent = net().meanLoss().toFixed(3);

      const most = values => Math.max(...values.map(Math.abs), 1e-9);
      $('n-back').innerHTML =
        say(`<div class="muted">점수의 기울기 (p − y)</div>${strip(d.dScores, 1)}`,
          `<div class="muted">Gradients of the scores (p − y)</div>${strip(d.dScores, 1)}`) +
        say(`<div class="muted">은닉층 h의 기울기</div>${strip(d.dH, most(d.dH))}`,
          `<div class="muted">Gradients of the hidden layer h</div>${strip(d.dH, most(d.dH))}`) +
        say(`<div class="muted">입력 x의 기울기</div>${strip(d.dX, most(d.dX))}`,
          `<div class="muted">Gradients of the input x</div>${strip(d.dX, most(d.dX))}`);

      // 마지막 글자의 첫 번째 임베딩 값이 바뀌는 과정을 대입해 보인다.
      const index = d.context[2] * 2;
      const [w, g] = [d.params[index], d.grad[index]];
      const next = fixed ? after.params[index] : w - Number(lr) * g;
      $('n-fix-numbers').innerHTML = say(`<div class="muted">예: "${names[2]}"의 첫 번째 임베딩 값</div>`,
        `<div class="muted">Example: the 1st embedding number of "${names[2]}"</div>`) + formula(
        mn(plain(next)) + mo('←') + mn(plain(w)) + mo('−') + mn(lr) + mo('×') + mo('(') + mn(plain(g)) + mo(')'));

      drawPlane();
      const unused = lm.vocab.filter((_, i) => !lm.hasData(i)).map(ch => `"${show(ch)}"`);
      $('n-plane-note').textContent = unused.length === 0 ? ''
        : say(`글의 맨 끝에만 있는 글자(${unused.join(', ')})는 뒤에 이어지는 글자가 없어서 학습해도 움직이지 않습니다. 직접 옮겨도 손실이 바뀌지 않습니다.`,
          `The letter ${unused.join(', ')} appears only at the very end of the text, so nothing comes after it. That's why it doesn't move during training, and moving it by hand doesn't change the loss either.`);
      const limit = net().limit();
      const bigram = lm.lossFloor();
      $('n-loss-why').textContent = limit > 0.0005
        ? say(`이 글에는 앞 3글자가 똑같은데 다음 글자가 다른 곳이 있습니다. 3글자만 봐서는 구분할 수 없어 손실이 ${limit.toFixed(3)} 아래로 내려가지 않습니다. 더 멀리 보려면 다음 단계인 어텐션이 필요합니다.`,
          `In this text, some places have the same last 3 letters but a different next letter. With only 3 letters, there's no way to tell them apart, so the loss can't go below ${limit.toFixed(3)}. Looking further back takes attention, the topic of the next stage.`)
        : bigram > 0.0005
          ? say(`1단계는 ${bigram.toFixed(3)}에서 막혔지만, 앞 3글자를 보면 다음 글자가 하나로 정해집니다. 그래서 그 아래로 내려갑니다.`,
            `Stage 1 got stuck at ${bigram.toFixed(3)}, but the last 3 letters leave only one possible next letter, so the loss can go lower than that.`)
          : say('이 글은 앞 글자 하나만 봐도 다음 글자가 정해집니다. 1단계와 신경망 모두 손실이 0에 가까워집니다.',
            'In this text, one letter is enough to know the next, so the loss gets close to 0 in both stage 1 and the neural network.');
    }
  };

  const chapter = createNetChapter({ p: 'n', root: $('ch2'), lm, app, net, view, lrWarning: 1.9 });

  // ---------- 임베딩 평면 ----------
  const toScreen = v => SIZE / 2 + v / range * (SIZE / 2 - 22);
  const toValue = px => (px - SIZE / 2) / (SIZE / 2 - 22) * range;

  function drawPlane() {
    const now = trail.list.at(-1).embed = embedOf(net().params());
    const path = trail.list.map(point => point.embed);
    const focused = document.activeElement?.closest?.('#n-plane g')?.dataset.id;
    if (dragging === null) range = Math.max(1.5, ...path.flatMap(e => [...e]).map(v => Math.abs(v) * 1.12));
    const x = v => toScreen(v).toFixed(1);
    const y = v => toScreen(-v).toFixed(1);
    const letters = [...lm.vocab.keys(), lm.vocab.length];
    $('n-plane').innerHTML = `<svg viewBox="0 0 ${SIZE} ${SIZE}" role="group" aria-label="${say('글자 임베딩 평면', 'Map of the letter embeddings')}">
      <path d="M0 ${SIZE / 2}H${SIZE}M${SIZE / 2} 0V${SIZE}" stroke="var(--line)"/>
      <text x="${SIZE - 4}" y="${SIZE / 2 - 6}" text-anchor="end">${say('첫 번째 값', '1st number')}</text>
      <text x="${SIZE / 2 + 6}" y="14">${say('두 번째 값', '2nd number')}</text>
      ${letters.map(i => `<polyline points="${path.map(e => `${x(e[i * 2])},${y(e[i * 2 + 1])}`).join(' ')}" fill="none" stroke="var(--accent)" opacity=".45"/>`).join('')}
      ${letters.map(i => `<g data-id="${i}" tabindex="0" aria-label="${chapter.name(i)}${say(' 임베딩', ', embedding')} ${signed(now[i * 2])}, ${signed(now[i * 2 + 1])}">
        <circle cx="${x(now[i * 2])}" cy="${y(now[i * 2 + 1])}" r="15"/>
        <text class="letter" x="${x(now[i * 2])}" y="${(toScreen(-now[i * 2 + 1]) + 5).toFixed(1)}" text-anchor="middle">${chapter.name(i)}</text></g>`).join('')}</svg>`;
    if (focused !== undefined) $('n-plane').querySelector(`g[data-id="${focused}"]`).focus({ preventScroll: true });
  }

  function move(id, x, y) {
    const limit = v => Math.min(Math.max(v, -range), range);
    net().setParam(id * 2, limit(x));
    net().setParam(id * 2 + 1, limit(y));
    chapter.edited();
  }
  $('n-plane').addEventListener('pointerdown', event => {
    const g = event.target.closest('g[data-id]');
    if (!g) return;
    event.preventDefault();
    dragging = Number(g.dataset.id);
    $('n-plane').setPointerCapture(event.pointerId);
  });
  $('n-plane').addEventListener('pointermove', event => {
    if (!$('n-plane').offsetParent) dragging = null; // 끄는 중에 다른 화면으로 옮겼다
    if (dragging === null) return;
    const rect = $('n-plane').firstElementChild.getBoundingClientRect();
    move(dragging, toValue((event.clientX - rect.left) / rect.width * SIZE), -toValue((event.clientY - rect.top) / rect.height * SIZE));
  });
  const drop = () => {
    if (dragging === null) return;
    dragging = null;
    chapter.render();
  };
  $('n-plane').addEventListener('pointerup', drop);
  $('n-plane').addEventListener('pointercancel', drop);
  $('n-plane').addEventListener('keydown', event => {
    const g = event.target.closest('g[data-id]');
    const by = { ArrowUp: [0, 0.1], ArrowDown: [0, -0.1], ArrowLeft: [-0.1, 0], ArrowRight: [0.1, 0] }[event.key];
    if (!g || !by) return;
    event.preventDefault();
    const id = Number(g.dataset.id);
    const now = embedOf(net().params());
    move(id, now[id * 2] + by[0], now[id * 2 + 1] + by[1]);
  });
  return chapter;
}
