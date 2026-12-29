# My Tiny LM 1단계 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 앞 글자 하나로 다음 글자를 맞히는 언어 모델의 학습 과정을 직접 조작하며 보는 HTML 파일 하나를 만든다.

**Architecture:** Rust가 모든 계산을 하고 WebAssembly로 빌드된다. `engine.js`가 WebAssembly 메모리를 읽어 JavaScript 값으로 바꾸고, `app.js`가 화면을 그린다. `build.mjs`가 전부를 `dist/my-tiny-lm.html` 하나로 묶는다.

**Tech Stack:** Rust 1.100.1(edition 2024), `wasm32-unknown-unknown`, 순수 HTML·CSS·JavaScript, Node 24(빌드와 `node --test`), Python Playwright 1.64.1(화면 확인, 이미 설치됨)

**Spec:** `docs/superpowers/specs/2026-12-29-stage1-bigram-design.md`

## Global Constraints

- Rust crate, npm 패키지, CDN을 쓰지 않는다. 실행 중 네트워크 요청이 없어야 한다.
- 계산은 Rust에서만 한다. JavaScript는 값을 읽어 그리기만 한다.
- 결과물은 `file://`로 더블클릭해 열린다. 그래서 `fetch`와 `<script type="module" src>`를 쓰지 않는다.
- 화면 이름은 `My Tiny LM`, 패키지와 폴더 이름은 `my-tiny-lm`.
- 화면에 `W`를 단독으로 쓰지 않는다. "벌점"도 쓰지 않는다. 용어는 스펙의 용어 표를 따른다.
- 서로 다른 글자는 띄어쓰기를 포함해 2~12종. 기본 예문은 `나는 나비 나무`.
- `C:\Users\user\myproject\studymd-ai`의 파일은 읽기만 한다.
- 시험은 한 번에 하나씩 포그라운드로 돌린다(PC 메모리가 적음).
- 커밋 메시지는 임시 파일에 써서 `git commit -F`로 넘긴다. 푸시는 하지 않는다.

## Review Focus

1. 맥에서 복사한 글처럼 자음·모음이 분리된 한글(NFD): 보통 한글과 같은 글자로 센다. → Task 2
2. 줄바꿈이나 연속 공백이 섞인 붙여넣기: 공백 하나로 합친다. → Task 2
3. 연속 재생 중에 가중치를 손으로 바꾸거나 새 글을 넣음: 재생을 멈추고 새 상태를 그린다. → Task 4
4. 문장 끝에만 나온 글자(예문의 `무`)로 글쓰기 시작: 오류 없이 그 글자에서 멈추고 이유를 보여준다. → Task 1, 4
5. 한 글자가 반복되는 `가가가`처럼 1종뿐인 글: 1종이라고 알려주고 이전 모델은 그대로 둔다. → Task 2, 4

## 파일 구조

| 파일 | 맡은 일 |
|---|---|
| `Cargo.toml`, `src/lib.rs` | 패키지 설정(`cdylib`, `rlib`), 모듈 선언 |
| `src/model.rs` | 토큰화, 확률, 손실, 기울기, 수정, 글 생성, 난수 |
| `src/wasm.rs` | JavaScript가 부르는 함수. 계산은 `model.rs`에 맡긴다 |
| `web/engine.js` | WebAssembly를 감싼 `TinyLM` 클래스와 글 정리 |
| `web/index.html`, `web/style.css`, `web/app.js` | 화면 |
| `build.mjs` | `dist/my-tiny-lm.html` 생성 |
| `tests/engine.test.mjs`, `tests/ui_check.py` | 엔진 시험, 화면 시험 |
| `README.md`, `.gitignore` | 여는 법·빌드법, `target/`과 `dist/` 제외 |

---

### Task 1: Rust 모델

**Files:** Create `Cargo.toml`, `.gitignore`, `src/lib.rs`, `src/model.rs`(시험은 같은 파일의 `mod tests`)

**Interfaces — Produces:**

```rust
pub enum TextError { TooFew(usize), TooMany(usize) }   // 서로 다른 글자 수
pub struct Model { /* vocab: Vec<char>, weights: Vec<f64>(행 우선, V×V), pairs: Vec<(usize, usize)>, rng */ }
impl Model {
    pub fn new(text: &str, seed: u32) -> Result<Self, TextError>;
    pub fn vocab(&self) -> &[char];            // 처음 나온 순서
    pub fn pairs(&self) -> &[(usize, usize)];  // (지금 글자, 다음 글자)
    pub fn weights(&self) -> &[f64];
    pub fn set_weight(&mut self, row: usize, col: usize, value: f64);
    pub fn probs(&self, row: usize) -> Vec<f64>;
    pub fn pair_loss(&self, pair: usize) -> f64;
    pub fn mean_loss(&self) -> f64;
    pub fn loss_floor(&self) -> f64;           // 이 글에서 가능한 최저 평균 손실
    pub fn pair_grad(&self, pair: usize) -> Vec<f64>;  // 해당 행의 V개
    pub fn mean_grad(&self) -> Vec<f64>;       // V×V개
    pub fn step_pair(&mut self, pair: usize, lr: f64);
    pub fn step_all(&mut self, lr: f64);
    pub fn has_data(&self, row: usize) -> bool; // 다음 글자를 본 적이 있는가
    pub fn generate(&mut self, start: usize, max_len: usize) -> Vec<usize>; // start 포함
}
```

- [ ] **Step 0:** 저장소가 아니므로 `git init` 후 스펙·계획·아이콘을 첫 커밋으로 남긴다(사용자 승인 후)
- [ ] **Step 1: 실패하는 시험을 쓴다**

```rust
const TEXT: &str = "나는 나비 나무";
fn model() -> Model { Model::new(TEXT, 1).ok().unwrap() }

#[test] fn builds_vocab_and_pairs() {
    let m = model();
    assert_eq!(m.vocab(), ['나', '는', ' ', '비', '무']);
    assert_eq!(m.pairs(), [(0,1),(1,2),(2,0),(0,3),(3,2),(2,0),(0,4)]);
}
#[test] fn rejects_vocab_out_of_range() {
    assert!(matches!(Model::new("가가가", 1), Err(TextError::TooFew(1))));
    assert!(matches!(Model::new("", 1), Err(TextError::TooFew(0))));
    assert!(matches!(Model::new("가나다라마바사아자차카타파", 1), Err(TextError::TooMany(13))));
    assert!(Model::new("가나다라마바사아자차카타", 1).is_ok());
}
#[test] fn starts_with_small_distinct_random_weights() {
    let m = model();
    assert!(m.weights().iter().all(|w| w.abs() <= 0.01));
    assert!(m.weights().windows(2).any(|w| w[0] != w[1]));
    assert_eq!(m.weights(), model().weights()); // 같은 seed는 같은 값
    assert!((m.mean_loss() - 5f64.ln()).abs() < 0.03);
}
#[test] fn gradient_matches_numeric_slope() {
    let m = model();
    let (g, h) = (m.mean_grad(), 1e-5);
    for r in 0..5 { for c in 0..5 {
        let w = m.weights()[r * 5 + c];
        let (mut up, mut down) = (model(), model());
        up.set_weight(r, c, w + h); down.set_weight(r, c, w - h);
        let slope = (up.mean_loss() - down.mean_loss()) / (2.0 * h);
        assert!((slope - g[r * 5 + c]).abs() < 1e-7);
    }}
}
#[test] fn pair_gradients_average_to_mean_gradient() {
    let m = model();
    let mut sum = vec![0.0; 25];
    for (i, &(r, _)) in m.pairs().iter().enumerate() {
        for (c, g) in m.pair_grad(i).iter().enumerate() { sum[r * 5 + c] += g / 7.0; }
    }
    assert!(sum.iter().zip(m.mean_grad()).all(|(a, b)| (a - b).abs() < 1e-12));
}
#[test] fn step_pair_changes_only_its_row() {
    let mut m = model();
    let (before, loss) = (m.weights().to_vec(), m.pair_loss(0));
    m.step_pair(0, 1.0);
    assert!(m.pair_loss(0) < loss);
    assert_eq!(m.weights()[5..], before[5..]);
}
#[test] fn training_approaches_floor() {
    let mut m = model();
    assert!((m.loss_floor() - 0.470834).abs() < 1e-6);
    for _ in 0..1000 { m.step_all(1.0); }
    assert!(m.mean_loss() > m.loss_floor() && m.mean_loss() < 0.48);
}
#[test] fn huge_learning_rate_makes_loss_jump_but_stay_finite() {
    let mut m = model();
    let first = m.mean_loss();
    let mut worst = first;
    for _ in 0..1000 { m.step_all(100.0); worst = worst.max(m.mean_loss()); }
    assert!(worst > first && worst.is_finite());
}
#[test] fn extreme_weight_does_not_overflow() {
    let mut m = model();
    m.set_weight(0, 0, 1000.0);
    assert!(m.probs(0).iter().all(|p| p.is_finite()));
    assert!(m.mean_loss().is_finite());
}
#[test] fn generation_stops_at_character_without_next() {
    let mut m = model();
    assert!(!m.has_data(4));
    assert_eq!(m.generate(4, 20), [4]);
    assert!(m.generate(0, 20).len() <= 20);
}
```

- [ ] **Step 2:** `cargo test` → 컴파일 오류(`Model` 없음)로 실패하는지 확인
- [ ] **Step 3: `src/model.rs` 구현.** 시작 가중치는 [-0.01, 0.01] 균등 난수이고, 난수는 xorshift32(seed 0은 1로 바꿈)를 쓴다. 손실은 확률의 로그를 구하지 말고 log-sum-exp(행의 최댓값을 먼저 뺌)로 바로 계산한다. 그래야 확률이 0에 가까워도 무한대가 되지 않는다. 핵심 수식 옆에는 배우는 사람을 위한 한국어 주석을 단다.
- [ ] **Step 4:** `cargo test` → 10개 통과
- [ ] **Step 5:** 커밋 `feat: add bigram model with hand-derived gradients`

### Task 2: WebAssembly 연결과 `engine.js`

**Files:** Create `src/wasm.rs`, `web/engine.js`, `tests/engine.test.mjs`; Modify `src/lib.rs`

**Interfaces — Consumes:** Task 1의 `Model`
**Produces:** 전역 이름을 쓰는 일반 스크립트. Node 시험을 위해 파일 끝에서 `globalThis.TinyLM`, `globalThis.normalizeText`로도 내보낸다.

```js
normalizeText(raw)            // NFC, 공백·줄바꿈 묶음을 공백 하나로, 양끝 제거, 앞 60글자만
class TinyLM {
  static async create(wasmBytes)
  load(raw, seed)             // {ok:true} 또는 {ok:false, reason:'few'|'many', count}; 실패하면 이전 모델 유지. 안에서 normalizeText를 부른다
  vocab                       // string[]
  pairs                       // [from, to][]
  weights()                   // Float64Array 사본, V*V
  probs(row)  pairGrad(i)  meanGrad()        // Float64Array 사본
  pairLoss(i) meanLoss() lossFloor() hasData(row)
  setWeight(row, col, value)  stepPair(i, lr)  stepAll(lr, times)
  generate(startIndex, maxLen)               // string
}
```

- [ ] **Step 1: 실패하는 시험을 쓴다** (`target/wasm32-unknown-unknown/release/my_tiny_lm.wasm`을 읽어 `create`에 넘긴다)

```js
test('예문을 읽는다', () => {
  assert.deepEqual(lm.load('나는 나비 나무', 1), { ok: true });
  assert.deepEqual(lm.vocab, ['나', '는', ' ', '비', '무']);
  assert.equal(lm.pairs.length, 7);
  assert.ok(Math.abs(lm.lossFloor() - 0.470834) < 1e-6);
});
test('분리된 한글과 줄바꿈을 정리한다', () => {
  assert.equal(normalizeText('  나는\r\n\t 나비 '.normalize('NFD')), '나는 나비');
  assert.equal([...normalizeText('가'.repeat(80))].length, 60);
});
test('load가 글을 직접 정리한다', () => {
  assert.deepEqual(lm.load('나는\n나비  나무'.normalize('NFD'), 1), { ok: true });
  assert.deepEqual(lm.vocab, ['나', '는', ' ', '비', '무']);
});
test('잘못된 글은 이전 모델을 남긴다', () => {
  lm.load('나는 나비 나무', 1);
  assert.deepEqual(lm.load('가가가', 1), { ok: false, reason: 'few', count: 1 });
  assert.deepEqual(lm.load('가나다라마바사아자차카타파', 1), { ok: false, reason: 'many', count: 13 });
  assert.equal(lm.vocab.length, 5);
});
test('학습하면 손실이 최저값에 다가간다', () => {
  lm.load('나는 나비 나무', 1);
  lm.stepAll(1, 1000);
  assert.ok(lm.meanLoss() > lm.lossFloor() && lm.meanLoss() < 0.48);
});
test('가중치 변경이 확률에 반영되고 사본은 그대로다', () => {
  lm.load('나는 나비 나무', 1);
  const copy = lm.weights();
  lm.setWeight(0, 3, 5);
  assert.ok(lm.probs(0)[3] > 0.9 && Math.abs(copy[3]) <= 0.01);
});
test('다음 글자를 모르면 거기서 멈춘다', () => {
  assert.equal(lm.hasData(4), false);
  assert.equal(lm.generate(4, 20), '무');
});
```

- [ ] **Step 2:** `cargo build --release --target wasm32-unknown-unknown` 다음 `node --test tests/engine.test.mjs` → `engine.js` 없음으로 실패 확인
- [ ] **Step 3: 구현.** 모델은 `thread_local!`의 `RefCell<Option<Model>>` 하나로 둔다. 함수는 `#[unsafe(no_mangle)] pub extern "C"`로 내보낸다. 입력은 `u32` 코드포인트 64칸 버퍼로 받고, Rust에서도 길이를 64로 제한한다. 배열 결과는 고정 크기 출력 버퍼(가장 큰 것은 12×12개 `f64`)에 써서 포인터를 돌려준다. `engine.js`는 메모리가 늘어날 때를 대비해 읽을 때마다 뷰를 새로 만들고 사본을 돌려준다.
- [ ] **Step 4:** 같은 명령 → 7개 통과. `cargo test`도 10개 통과
- [ ] **Step 5:** 커밋 `feat: expose model to JavaScript through WebAssembly`

### Task 3: 단일 HTML 빌드와 화면 뼈대·브랜딩

**Files:** Create `build.mjs`, `web/index.html`, `web/style.css`, `web/app.js`, `tests/ui_check.py`, `README.md`

**Interfaces — Produces:**
- `node build.mjs`: cargo wasm 빌드 → CSS·JS·로고·wasm(base64)을 `web/index.html`의 자리 표시에 넣음 → `dist/my-tiny-lm.html`
- 시험이 쓰는 요소: `#text-input`, `#load`, `#text-error`, `#weights td[data-r][data-c]`, `#mean-loss`
- `render()`: 현재 상태로 화면 전체를 다시 그리는 함수(Task 4가 확장)

**정해진 모양**
- 위에서부터: 머리(로고 192px 파일을 84px로, `My Tiny LM`) → ① 글 먹이기 → ② 손으로 학습 도구와 ③ 자동 학습 도구(나란히) → 예측·손실·기울기·수정 카드 네 장(왼쪽에서 오른쪽, 배치 B) → 가중치 표 → 손실 곡선 → ④ 글 써보기. ②와 ③은 같은 카드와 표를 함께 쓴다. 폭 1000px 이하에서는 카드를 두 줄로 놓는다.
- 글꼴은 `D2Coding` 하나다. `studymd-ai`의 ttf를 woff2로 압축해 `assets/D2Coding.woff2`와 `assets/D2Coding-OFL.txt`로 두고, 빌드 때 HTML에 넣는다.
- 파비콘은 `logo-32.png`.
- 모양은 `docs/mockups/terminal-v1.html`의 색, 테두리, 막대, 상태 줄을 따른다. 어두운 테마 하나만 만든다. 단축키는 Space(다음 계산), P(연속 재생), R(초기화)이고, 입력 칸에 글을 쓰는 동안에는 듣지 않는다.
- 수식은 MathML로 쓴다. 스펙의 수식 5개를 `<math>`로 넣고, 네 카드에서는 지금 숫자를 대입한 식도 보여준다.
- 표의 색: 양수 `#338ced`, 음수 `#eb6263`, 0은 `#1e293b`. 띄어쓰기는 `␣`로 보인다. 칸마다 숫자를 적어 색만으로 구분하지 않게 한다.

- [ ] **Step 1: 실패하는 화면 시험을 쓴다.** `ui_check.py`는 `dist/my-tiny-lm.html`을 `file://`로 열고 아래를 `assert`한다.
  - 콘솔 오류와 `http(s)` 요청이 0건
  - 처음 열면 가중치 25칸, `#mean-loss`가 `1.6`으로 시작
  - `가가가`를 넣으면 `#text-error`에 `1종`이 보이고 25칸이 그대로 남음
  - `바나나`를 넣으면 4칸
  - 글꼴 D2Coding이 HTML 안에서 불러와지고(`document.fonts`), 라이선스 전문이 들어 있음
  - 1280px과 900px 폭에서 `document.documentElement.scrollWidth <= innerWidth`
- [ ] **Step 2:** `python tests/ui_check.py` → 파일 없음으로 실패 확인
- [ ] **Step 3:** 위 파일들을 구현. README에는 여는 법, 빌드 명령, 시험 명령만 적는다.
- [ ] **Step 4:** `node build.mjs` 다음 `python tests/ui_check.py` → 통과. 스크린샷을 직접 보고 겹침과 잘림을 확인
- [ ] **Step 5:** 커밋 `feat: build single-file page with My Tiny LM branding`

### Task 4: 손으로 학습, 자동 학습, 글 써보기

**Files:** Modify `web/index.html`, `web/style.css`, `web/app.js`, `tests/ui_check.py`

**Interfaces — Consumes:** Task 2의 `TinyLM`, Task 3의 `render()`

**동작**
- **손으로 학습:** 표의 칸을 누르면 선택되고 슬라이더 `#weight-slider`(-5~5, 0.1 간격)나 위아래 화살표 키로 바꾼다. 해당 행의 확률과 평균 손실, 직전 대비 변화를 바로 보여준다. 다음 글자를 본 적 없는 행에는 배울 자료가 없다고 표시한다. `#reset`은 가중치를 새 난수로 되돌린다.
- **초기화 규칙:** 새 글과 `#reset`은 수정 횟수, 손실 곡선, 글자 쌍 순서, 단계 표시를 처음으로 돌리고 "학습 전 글"도 새 가중치로 다시 만든다.
- **한 단계씩:** `#step`을 누를 때마다 예측 → 손실 → 기울기 → 수정으로 넘어간다. 가중치는 네 번째에서만 `stepPair`로 바뀐다. 다음에 누르면 다음 글자 쌍의 예측으로 간다. 수정 카드에는 이 글자 쌍의 손실과 평균 손실을 각각 전→후로 보여준다. 평균이 올랐으면 다른 글자 쌍에는 손해일 수 있고, 그래서 연속 재생은 모든 쌍의 평균으로 고친다고 설명한다. 지금 보는 글자 쌍을 원문에서 강조한다.
- **연속 재생:** `#play`가 재생과 멈춤을 오간다. 초당 횟수 `#speed`는 1, 10, 60이고 `stepAll`을 쓴다. 카드에는 "모든 글자 쌍의 평균"으로 수정 중이라고 표시한다. 손으로 바꾸기, 새 글, 초기화, `#step`은 재생을 멈춘다.
- **학습률:** `#lr`은 0.01~100 로그 눈금, 기본값 1. 30 이상이면 손실이 튈 수 있다고 알린다.
- **손실 곡선:** `#step`의 수정과 연속 재생의 수정을 똑같이 1회로 세고, `#step`으로 생긴 점에는 표시를 단다. 손으로 바꾼 것은 세지 않는다. 평균 손실을 SVG로 그리고(시안의 막대 문자 대신, 값을 짚어 볼 수 있게) 최저값을 점선으로 함께 그린다. 점은 최대 2,000개이고 넘으면 하나 걸러 버린다. 마우스를 올리면 횟수와 손실을 보여준다. 최저값 설명은 불러온 글에 맞춰 쓴다. 앞 글자 하나로는 다음 글자 여럿을 구분할 수 없어 더 돌려도 내려가지 않으며, 앞 글자를 더 많이 보는 다음 단계가 필요하다는 이유를 넣는다(최저값이 0에 가까우면 한계 설명을 숨김).
- **글 써보기:** 시작 글자를 고르고 `#generate`를 누르면 최대 20글자를 쓴다. 글을 불러올 때 학습 전 글을 하나 만들어 두고 지금 모델의 글과 나란히 보여준다. 본 적 없는 글자에서 멈추면 이유를 적는다.
- **계산 불가:** 손실이나 가중치가 유한하지 않으면 재생을 멈추고 학습률을 낮춰 초기화하라고 알린다. 정상 범위에서는 일어나지 않으므로 `Number.isFinite` 검사만 둔다.

- [ ] **Step 1: 실패하는 화면 시험을 더한다**
  - `나→비` 칸을 골라 슬라이더를 3으로 올리면 "비" 확률이 80%를 넘음
  - `#step` 세 번까지 가중치 불변, 네 번째에 `나` 행만 바뀜
  - 60회/초로 5초 재생하면 평균 손실이 0.60 미만, 다시 누르면 횟수가 멈춤
  - 재생 중 슬라이더를 움직이거나 새 글을 넣으면 재생이 멈춤
  - 학습률 100으로 5초 재생한 손실 기록에 시작값보다 큰 값이 있음
  - 재생 뒤 `#reset`을 누르면 횟수 0, 손실 약 1.6, 곡선 점 1개, "학습 전 글"이 새로 만들어짐
  - 예문의 첫 쌍 `나→는`을 학습률 10으로 한 번 수정하면 평균 손실이 오르고 설명이 보임
  - 시작 글자 `무`로 쓰면 결과가 `무`이고 멈춘 이유가 보임
- [ ] **Step 2:** 빌드 후 `python tests/ui_check.py` → 새 항목에서 실패 확인
- [ ] **Step 3:** 구현
- [ ] **Step 4:** 빌드 후 같은 시험 통과. 스크린샷 확인
- [ ] **Step 5:** 커밋 `feat: add manual training, automatic training and generation`

### Task 5: "실제 LLM에서는" 설명과 문구 다듬기

**Files:** Modify `web/index.html`, `web/style.css`, `tests/ui_check.py`

- [ ] **Step 1: 실패하는 시험을 더한다**
  - `details.real-llm`이 스펙 표와 같은 8개이고 모두 `open`
  - `<math>`로 스펙의 수식 5개가 있고, 대입한 식의 숫자가 카드의 값과 같음
  - 본문에 스펙 용어 6개(가중치, 토큰, 예측 확률, 손실, 기울기, 학습률)가 모두 있고 `벌점`은 없음
- [ ] **Step 2:** 시험 실패 확인
- [ ] **Step 3:** 스펙의 "실제 LLM에서는" 표 8행을 각 구역의 `<details class="real-llm" open>`에 문장으로 옮긴다. 표에 없는 수치나 모델 이름은 더하지 않는다. 시안처럼 `# 실제 LLM에서는`으로 시작하는 주석 모양으로 보인다. 수식과 기호 설명도 이 단계에서 넣는다.
- [ ] **Step 4:** 화면의 모든 한국어 문구에 `humanize-korean` 스킬을 돌리고, 원문과 대조해 뜻이 바뀐 제안은 버린다.
- [ ] **Step 5:** `cargo test`, `node build.mjs`, `node --test tests/engine.test.mjs`, `python tests/ui_check.py`를 차례로 돌려 모두 통과. 완성 파일을 사용자의 브라우저로 연다.
- [ ] **Step 6:** 커밋 `feat: explain how each step works in real LLMs`
