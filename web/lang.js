// 화면의 언어. 주소의 ?lang=이 먼저이고, 없으면 브라우저의 언어를 따른다. 켜져 있는 동안에는 바뀌지 않는다.
function pickLang(search, browser) {
  const asked = new URLSearchParams(search).get('lang');
  if (asked === 'ko' || asked === 'en') return asked;
  return /^ko\b/i.test(browser ?? '') ? 'ko' : 'en';
}

const LANG = globalThis.document ? pickLang(location.search, navigator.language) : 'ko';

// 코드 안의 글은 쓰는 자리에 두 언어를 나란히 적는다.
const say = (ko, en) => (LANG === 'en' ? en : ko);
// 영어의 단수와 복수: many(1, 'update') → '1 update'
const many = (n, word) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`;
// 영어로 늘어놓기: listed(['a', 'b', 'c'], 'or') → 'a, b, or c'
const listed = (items, word) => new Intl.ListFormat('en', { type: word === 'or' ? 'disjunction' : 'conjunction' }).format(items);

if (globalThis.document) {
  document.documentElement.lang = LANG;
  for (const page of document.querySelectorAll('template[data-lang]')) {
    if (page.dataset.lang === LANG) page.replaceWith(page.content);
    else page.remove();
  }
}
Object.assign(globalThis, { pickLang, LANG, say, many, listed }); // Node 시험에서도 쓴다
