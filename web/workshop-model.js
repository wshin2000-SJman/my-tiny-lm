// 5단계의 규칙 가운데 화면과 상관없는 것: 샘플, 비율 나누기, 어텐션 문제 고르기, 모델 파일.
// Node 시험에서도 쓰므로 engine.js가 내놓은 것만 쓴다.
(() => {
  const SAMPLES = say({
    동물: '나비가 꽃에 앉는다\n새가 나무에 앉는다\n고양이가 집에 앉는다\n나비가 꽃을 본다\n새가 나무를 본다\n고양이가 집을 본다',
    날씨: '비가 온다\n눈이 온다\n비가 그친다\n해가 뜬다\n바람이 분다',
    인사: '안녕 나는 나비야\n안녕 나는 새야\n만나서 반가워\n또 만나자'
  }, {
    Animals: 'a cat in a box\na bird in a nest\na bee in a rose\na cat on a box\na bird on a nest\na bee on a rose',
    Weather: 'it rains\nit snows\nthe rain stops\nthe sun rises\nthe wind blows',
    Greetings: 'hello i am a bee\nhello i am a bird\nglad to meet you\nsee you again'
  });
  const CONTEXTS = [1, 3, 8, 16];
  const SIZES = [4, 8, 16, 32];
  const MAX_NAME = 20;
  const TOO_LARGE = 1000; // 가중치나 손실이 이보다 커지면 계산이 터진 것으로 본다

  // 정리한 글이 한도 안인지 본다. 모델을 만들지 않고 미리 알려줄 때 쓴다(기준은 workshop.rs와 같다).
  function inspectText(text) {
    const tokens = [...`\n${text}\n`];
    const kinds = new Set(tokens).size;
    const reason = kinds < 3 ? 'few' : tokens.length > WORK_LIMITS.letters ? 'long' : kinds > WORK_LIMITS.kinds ? 'many' : null;
    return { letters: tokens.length, kinds, reason };
  }

  // ---------- 볼 비율 ----------
  // i번 글자를 value만큼 보고, 남은 몫은 켜 둔 다른 글자들이 지금 비율대로 나눠 갖는다.
  function setShare(shares, i, value) {
    const rest = shares.reduce((sum, v, j) => (j === i ? sum : sum + v), 0);
    return shares.map((v, j) => (j === i ? value : rest > 0 ? v / rest * (1 - value) : 0));
  }

  function toggleShare(shares, i) {
    if (shares[i] > 0) return setShare(shares, i, 0);
    return setShare(shares, i, 1 / (shares.filter(v => v > 0).length + 1));
  }

  // 정수 %로 나타낸다. 반올림해서 어긋난 만큼은 가장 큰 몫에서 맞춰 합이 늘 100이다.
  function percents(shares) {
    const list = shares.map(v => Math.round(v * 100));
    if (shares.some(v => v > 0)) list[shares.indexOf(Math.max(...shares))] += 100 - list.reduce((a, b) => a + b, 0);
    return list;
  }

  // ---------- 어텐션 문제 ----------
  // 바로 앞 글자가 같아도 정답이 갈리고, 모델이 다른 글자까지 봐서 손실을 많이 줄인 문제를 고른다.
  function pickQuizzes(w) {
    const answers = {}; // 바로 앞 글자 → 뒤에 온 글자들
    for (const { context, target } of w.problems) (answers[context[0]] ??= new Set()).add(target);
    const found = [];
    w.problems.forEach(({ context, target }, i) => {
      const clues = w.clues(i);
      if (clues.length < 2 || answers[context[0]].size < 2 || [' ', '\n'].includes(w.vocab[target])) return;
      const p = w.look(i).probs[target];
      const alone = clues.map((_, j) => w.look(i, clues.map((_, k) => Number(k === j))).probs[target]);
      const gain = Math.log(p) - Math.log(Math.max(alone.at(-1), 1e-300));
      // 답이 반반인 자리("나는 새야/나는 나비야")는 어디를 봐도 풀리지 않으므로 뺀다.
      // 글자 하나를 잘 골라도 풀리지 않는 자리 역시 맞게 골라도 틀린 것처럼 보이므로 뺀다.
      if (p >= 0.7 && gain >= 0.5 && Math.max(...alone) >= 0.7) found.push({ i, target, gain });
    });
    found.sort((a, b) => b.gain - a.gain);
    return found.filter((q, at) => found.findIndex(other => other.target === q.target) === at).slice(0, 4).map(q => q.i);
  }

  // ---------- 모델 파일 ----------
  const FORMAT = 'my-tiny-lm-workshop';

  function toFile({ name, text, design, vocab, params, hand, first, count, curve }) {
    return JSON.stringify({
      format: FORMAT, version: 1, name, text, design, vocab, hand, first, count,
      curve: curve.map(p => [p.count, p.loss]), params: [...params]
    });
  }

  // 파일은 누가 고쳤을지 모르므로 하나하나 확인한다. 틀리면 { error }를 돌려준다.
  function fromFile(json, w) {
    let f;
    try {
      f = JSON.parse(json);
    } catch {
      return { error: say('모델 파일이 아니거나 내용이 잘렸어요.', 'This is not a model file, or part of it is missing.') };
    }
    if (f?.format !== FORMAT) return { error: say('My Tiny LM에서 저장한 모델 파일이 아니에요.',
      'This is not a model file saved by My Tiny LM.') };
    if (f.version !== 1) return { error: say('이 프로그램에서 열 수 없는 버전의 파일이에요.',
      'This program cannot open this version of the file.') };
    const numbers = (list, length) => Array.isArray(list) && list.length === length && list.every(v => Number.isFinite(v) && Math.abs(v) <= TOO_LARGE);
    const { name, text, design, first, count } = f;
    if (typeof name !== 'string' || name.trim() === '' || [...name].length > MAX_NAME || typeof first !== 'string') return { error: say('파일에 저장된 이름이나 글이 올바르지 않아요.',
      'The name or text saved in the file is not valid.') };
    if (typeof text !== 'string' || normalizeLines(text) !== text) return { error: say('파일에 저장된 학습 글이 올바르지 않아요.',
      'The training text saved in the file is not valid.') };
    const vocab = [...new Set(`\n${text}\n`)];
    if (inspectText(text).reason || JSON.stringify(vocab) !== JSON.stringify(f.vocab)) return { error: say('파일에 저장된 학습 글이 올바르지 않아요.',
      'The training text saved in the file is not valid.') };
    if (!CONTEXTS.includes(design?.context) || !SIZES.includes(design.size) || typeof design.attention !== 'boolean' ||
      (design.context === 1 && design.attention)) return { error: say('파일에 저장된 모델 설계가 올바르지 않아요.',
        'The model design saved in the file is not valid.') };
    const shape = { context: design.context, size: design.size, attention: design.attention };
    if (!numbers(f.params, w.size(shape, vocab.length)) || !numbers(f.hand, vocab.length)) return { error: say('파일에 가중치가 모자라거나 잘못된 숫자가 있어요.',
      'The file is missing some weights or has invalid numbers.') };
    const curve = Array.isArray(f.curve) ? f.curve : [];
    const rising = curve.every((p, i) => Array.isArray(p) && Number.isSafeInteger(p[0]) && Number.isFinite(p[1]) && p[1] >= 0 &&
      (i === 0 ? p[0] === 0 : p[0] > curve[i - 1][0]));
    if (!Number.isSafeInteger(count) || curve.length === 0 || !rising || curve.at(-1)[0] !== count) return { error: say('파일에 저장된 학습 기록이 올바르지 않아요.',
      'The training record saved in the file is not valid.') };
    return {
      name, text, design: shape, vocab, params: Float64Array.from(f.params), hand: f.hand, first, count,
      curve: curve.map(([at, loss]) => ({ count: at, loss }))
    };
  }

  globalThis.workshopModel = { SAMPLES, CONTEXTS, SIZES, MAX_NAME, TOO_LARGE, inspectText, setShare, toggleShare, percents, pickQuizzes, toFile, fromFile };
})();
