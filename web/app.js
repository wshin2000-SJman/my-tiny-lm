// 글을 불러와 네 단계에 나눠 주고, 탭과 단축키를 처리한다.
(async () => {
  const bytes = Uint8Array.from(atob(WASM_BASE64), ch => ch.charCodeAt(0));
  const lm = await TinyLM.create(bytes);
  let text = '';
  let current = 0;

  const app = {
    text: () => text,
    showStatus: () => { $('status').textContent = chapters[current].status(); }
  };
  const chapters = [];
  chapters.push(createBigram(lm, app), createMlp(lm, app), createAttention(lm, app), createAutodiff(lm, app));

  function loadText(raw) {
    chapters.forEach(c => c.pause());
    const result = lm.load(raw, newSeed());
    if (!result.ok) {
      $('text-error').textContent = `서로 다른 글자가 ${result.count}종입니다. 띄어쓰기를 포함해 2~12종으로 맞춰 주세요.`;
      chapters[current].render();
      return false;
    }
    text = normalizeText(raw);
    const cut = raw.normalize('NFC').replace(/\s+/g, ' ').trim() !== text;
    $('text-error').textContent = cut ? '글이 길어 앞 60글자만 불러왔습니다.' : '';
    $('summary').textContent = `토큰 ${lm.vocab.length}종을 찾았고 다음 글자 맞히기 문제 ${lm.pairs.length}개를 만들었습니다.`;
    chapters.forEach(c => c.onText());
    chapters[current].render();
    return true;
  }

  function open(index) {
    chapters[current].pause();
    current = index;
    document.querySelectorAll('.chapter').forEach((el, i) => { el.hidden = i !== index; });
    document.querySelectorAll('#tabs button').forEach((el, i) => el.setAttribute('aria-pressed', i === index));
    chapters[index].onOpen?.();
    chapters[index].render();
  }

  for (const [id, easy] of [['mode-easy', true], ['mode-full', false]]) {
    $(id).addEventListener('click', () => {
      setEasy(easy);
      chapters[current].render();
    });
  }
  $('tabs').addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button) open(Number(button.dataset.chapter));
  });
  document.querySelectorAll('.go').forEach(button => button.addEventListener('click', () => {
    open(Number(button.dataset.chapter));
    $('tabs').scrollIntoView();
  }));
  $('feed').addEventListener('submit', event => {
    event.preventDefault();
    if (loadText($('text-input').value)) $('text-input').blur();
  });
  document.querySelectorAll('.use-text').forEach(button => button.addEventListener('click', () => {
    $('text-input').value = button.dataset.text;
    loadText(button.dataset.text);
  }));

  // 조작한 자리에 초점이 남으면 단축키가 그 자리에서 다르게 동작하므로 초점을 뺀다.
  document.addEventListener('click', event => {
    if (event.detail > 0) event.target.closest('button, summary')?.blur();
  });
  document.addEventListener('change', event => {
    if (event.target.matches('select')) event.target.blur();
  });
  document.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target.closest('#text-input, select')) return;
    if (event.code === 'Space' && event.target.closest('button, summary')) return;
    const chapter = chapters[current];
    const tab = /^Digit([1-4])$/.exec(event.code);
    const action = tab ? () => open(Number(tab[1]) - 1)
      : { Space: chapter.step, KeyP: chapter.togglePlay, KeyR: chapter.reset }[event.code];
    if (!action) return;
    event.preventDefault();
    if (!event.repeat) action();
  });

  loadText($('text-input').value);
  document.fonts.ready.then(() => chapters[current].render()); // 글꼴을 읽은 뒤 어텐션 표의 글자를 다시 그린다
})();
