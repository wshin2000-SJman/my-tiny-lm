// 2단계 화면: 신경망. 글자를 평면 위의 점으로 그리고, 학습하며 움직이는 자취를 남긴다.
function createMlp(lm, app) {
  const SIZE = 420;
  const MAX_TRAIL = 60;
  const net = () => lm.mlp;
  const embedOf = params => params.slice(0, (lm.vocab.length + 1) * 2);
  const trail = createLog(MAX_TRAIL);
  let range = 1.5;
  let dragging = null;

  const view = {
    onReset() { trail.reset({ count: 0, embed: embedOf(net().params()) }); },
    onRecord(count) { trail.push({ count, embed: embedOf(net().params()) }); },
    seen: (d, i) => (i > d.pos - 3 ? 0 : null),
    describe: d => `앞 3글자는 "${[...d.context].map(i => show(lm.vocab[i] ?? '∅')).join('')}", 정답은 "${show(lm.vocab[d.target])}"입니다.`,
    tell(d, stage, after) {
      const [answer, p] = [show(lm.vocab[d.target]), d.probs[d.target]];
      return [
        () => `앞 3글자 "${[...d.context].map(i => show(lm.vocab[i] ?? '∅')).join('')}"를 숫자로 바꿨어요. 글자마다 2개씩, 모두 6개예요.`,
        () => '뉴런 8개가 그 숫자 6개를 저마다 다르게 섞어서 새 숫자 8개를 만들었어요.',
        () => `섞은 결과로 다음 글자를 찍어 봤어요. 정답 "${answer}"에 준 확률은 ${percent(p)}예요.`,
        () => story.loss(p, d.loss),
        () => '벌점에서 출발해 거꾸로 따라가며, 어느 숫자가 벌점에 얼마나 영향을 줬는지 따져 책임을 나눴어요. 이것이 역전파예요.',
        () => `숫자 ${d.params.length}개를 조금씩 고쳤어요! ${story.fixed(p, after.probs[d.target])}`
      ][stage]();
    },
    lines() {
      const limit = net().limit();
      return limit > 0.0005 ? [{ value: limit, label: '3글자의 한계' }] : [];
    },
    render(d, { fixed, after, lr }) {
      const names = [...d.context].map(i => chapter.name(i));
      $('n-embed').innerHTML = names.map((ch, i) =>
        `<div>${ch.padEnd(ch === '␣' || ch === '∅' ? 2 : 1)} (${signed(d.x[i * 2])}, ${signed(d.x[i * 2 + 1])})</div>`).join('');
      $('n-hidden').innerHTML = strip(d.h);
      $('n-hidden-numbers').innerHTML = formula('<msub><mi>h</mi><mn>1</mn></msub>' + mo('=') + mi('tanh') + mo('(') +
        mn(plain(d.sums[0], 2)) + mo(')') + mo('≈') + mn(plain(d.h[0], 2)));

      const most = values => Math.max(...values.map(Math.abs), 1e-9);
      $('n-back').innerHTML =
        `<div class="muted">점수의 기울기<span class="math-note"> (p − y)</span></div>${strip(d.dScores, 1)}` +
        `<div class="muted">은닉층<span class="math-note"> h</span>의 기울기</div>${strip(d.dH, most(d.dH))}` +
        `<div class="muted">입력<span class="math-note"> x</span>의 기울기</div>${strip(d.dX, most(d.dX))}`;

      // 마지막 글자의 첫 번째 임베딩 값이 바뀌는 과정을 대입해 보인다.
      const index = d.context[2] * 2;
      const [w, g] = [d.params[index], d.grad[index]];
      const next = fixed ? after.params[index] : w - Number(lr) * g;
      $('n-fix-numbers').innerHTML = `<div class="muted">예: "${names[2]}"의 첫 번째 임베딩 값</div>` + formula(
        mn(plain(w)) + mo('−') + mn(lr) + mo('×') + mo('(') + mn(plain(g)) + mo(')') + mo('≈') + mn(plain(next)));

      drawPlane();
      const unused = lm.vocab.filter((_, i) => !lm.hasData(i)).map(ch => `"${show(ch)}"`);
      $('n-plane-note').textContent = unused.length === 0 ? ''
        : `글의 맨 끝에만 있는 글자(${unused.join(', ')})는 앞 글자로 쓰인 적이 없어 학습해도 움직이지 않습니다. 손으로 옮겨도 손실이 그대로입니다.`;
      const limit = net().limit();
      const bigram = lm.lossFloor();
      $('n-loss-why').textContent = limit > 0.0005
        ? `이 글에는 앞 3글자가 똑같은데 다음 글자가 다른 곳이 있습니다. 3글자만 봐서는 구분할 수 없어 손실이 ${limit.toFixed(3)} 아래로 내려가지 않습니다. 더 멀리 보려면 다음 단계인 어텐션이 필요합니다.`
        : bigram > 0.0005
          ? `1단계는 ${bigram.toFixed(3)}에서 막혔지만, 앞 3글자를 보면 다음 글자가 하나로 정해집니다. 그래서 그 아래로 내려갑니다.`
          : '이 글은 앞 글자 하나만 봐도 다음 글자가 정해집니다. 1단계와 신경망 모두 손실이 0에 가까워집니다.';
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
    $('n-plane').innerHTML = `<svg viewBox="0 0 ${SIZE} ${SIZE}" role="group" aria-label="글자 임베딩 평면">
      <path d="M0 ${SIZE / 2}H${SIZE}M${SIZE / 2} 0V${SIZE}" stroke="var(--line)"/>
      <text x="${SIZE - 4}" y="${SIZE / 2 - 6}" text-anchor="end">첫 번째 값</text>
      <text x="${SIZE / 2 + 6}" y="14">두 번째 값</text>
      ${letters.map(i => `<polyline points="${path.map(e => `${x(e[i * 2])},${y(e[i * 2 + 1])}`).join(' ')}" fill="none" stroke="var(--accent)" opacity=".45"/>`).join('')}
      ${letters.map(i => `<g data-id="${i}" tabindex="0" aria-label="${chapter.name(i)} 임베딩 ${signed(now[i * 2])}, ${signed(now[i * 2 + 1])}">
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
    if ($('ch2').hidden) dragging = null; // 끄는 중에 탭을 바꿨다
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
