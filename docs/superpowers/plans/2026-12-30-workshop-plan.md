# [5] 직접 만들어보기 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `01_언어모델` 아래에 일곱 화면짜리 [5] 직접 만들어보기를 더해, 사용자가 데이터·설계·손 튜닝·학습·어텐션을 거쳐 모델 하나를 완성하고 저장하게 한다.

**Architecture:** Rust에 크기를 바꿀 수 있는 모델 `Workshop`을 새로 더하고 `work_*` 함수로 내보낸다. `web/engine.js`의 `Workshop` 클래스가 이를 감싸고, 화면과 무관한 규칙(문제 고르기, 비율 나누기, 파일 읽기)은 `web/workshop-model.js`에, 화면은 `web/workshop.html`·`web/workshop.js`에 둔다. 1~4단계의 모델 코드(`model.rs`, `mlp.rs`, `attention.rs`, `autodiff.rs`)는 고치지 않는다.

**Tech Stack:** Rust 2024(의존성 0) → wasm32, 순수 HTML/CSS/JS, `node --test`, Python Playwright

**Spec:** `docs/superpowers/specs/2026-12-30-workshop-design.md` · 시안 `docs/mockups/workshop-v1.html`

## Global Constraints

- 외부 라이브러리와 새 프로그램 설치 없음. 결과는 `dist/my-tiny-lm.html` 하나.
- 1~4단계의 계산과 화면 동작은 바꾸지 않는다. 글 한도 60글자·12종도 그대로다.
- [5]의 한도: 줄바꿈 포함 300글자, 2~40종(↵ 포함). 앞 글자 1·3·8·16, 숫자 4·8·16·32. 처음 값은 8, 어텐션 넣기, 16, 학습률 1(0.1~3).
- 화면 문구는 격식체, 오른쪽 기록은 "~예요"체. 카드에는 "손실"만 쓰고 "벌점"은 따라 해보기·기록에만 쓴다. 일곱 화면마다 "실제 LLM에서는"을 하나 이상 둔다.
- 파일 내용은 신뢰하지 않는다. 이름·글은 `textContent`나 `escape`로만 화면에 넣는다.
- 무거운 시험은 한 번에 하나씩 돌린다. 푸시와 릴리스는 하지 않는다.

## Review Focus

1. 학습 중(재생 중)에 다른 화면·단계로 옮기거나 데이터를 바꿈 → 재생이 멈추고 모델이 어긋나지 않는다. (작업 4)
2. 한도를 넘는 글, 빈 글, 빈 줄만 있는 글, 한 글자 글을 붙여 넣음 → 직전 모델이 남고 까닭이 보인다. (작업 1, 4)
3. 다른 프로그램의 JSON, 잘린 파일, 숫자가 `null`인 파일, 이름에 태그가 든 파일을 엶 → 지금 모델 그대로, 태그는 글자로 보인다. (작업 2, 4)
4. 학습률 3에서 숫자가 넘침 → 멈추고 바로 전 상태로 되돌린다. (작업 4)
5. 입력칸·이름 칸에서 Space·숫자를 침 → 단축키가 듣지 않는다. (작업 4)

## 계획 검토에서 고친 것 (아래 작업의 본문보다 우선한다)

- **글 한도:** `"\n" + 줄들 + "\n"` 전체를 세어 300글자까지. 글자는 ↵를 빼고 2종 이상, ↵를 넣어 40종까지. Rust는 `TextError` 대신 자체 `TextProblem {Few, Many, Long}`을 쓰고 `work_load`는 각각 −1, −2, −3을 돌려준다.
- **출력층 0 초기화:** 미리 재 본 실험 코드도 0에서 시작했다. 200번에 0.245라는 값은 이 조건의 결과다.
- **`look(i, ratios)`:** 화면 순서(왼쪽부터, ↵ 제외)로 받아 JS가 뒤집고 ↵ 자리에 0을 넣는다. 돌려주는 비율도 화면 순서다. ↵가 있는 문맥과 없는 문맥을 모두 시험한다.
- **설계 조합:** 앞 글자 1개와 어텐션 넣기는 함께 고를 수 없다. 화면과 파일 검사가 모두 막는다.
- **5-4:** 학습한 모델이면 슬라이더를 숨기고 [학습 전으로 되돌리기]를 보인다. [처음으로]와 같은 명령이다.
- **5-6 안내 순서:** 어텐션 없음 → 학습 전 → 맞는 문제 없음. 모델이 10%도 보지 않는 글자에 내 비율을 절반 이상 주고 손실이 모델보다 1 이상 크면 "이 글자를 단서로 배우지 않았다"고 알린다.
- **넘침:** 2·3단계와 같이 손실이나 가중치가 1000을 넘으면 되돌린다.
- **단계 객체:** `pause, onText(아무 일도 안 함), render, status, playing, step, reset, togglePlay, train, setRate, write, openPage, pageCount`를 모두 갖춘다. `TITLES`도 다섯 개다.
- **`createRate`:** 다듬은 뒤 `Number`로 되돌려 비교와 문구에 함께 쓴다.
- **파일:** `vocab`도 저장하고, 글에서 만든 것과 다르면 거부한다.
- **5-6의 글자:** HTML `<button>`으로 만들어 `[role=button]` 예외를 없앤다. 슬라이더에서 누른 Space는 화면을 넘기지 않는다.
- **UI 시험:** 긴 문장 대신 id와 상태로 확인한다. 문구를 다듬은 뒤 다시 돌린다.
- **따르지 않은 것:** `work_*`를 모델 없이 불렀을 때의 방어는 넣지 않는다. 화면이 열릴 때 `make`를 먼저 하며, 1~4단계의 `with_models`도 같은 방식이다. `work_size`는 화면이 식을 따로 갖지 않도록 남긴다.

---

### 작업 1: Rust 모델과 engine.js

**Files:** Create `src/workshop.rs` · Modify `src/lib.rs`, `src/wasm.rs`, `web/engine.js` · Test `src/workshop.rs`(내부), `tests/workshop.test.mjs`

**Produces (Rust):**
```rust
pub const MAX_LETTERS: usize = 300; pub const MAX_KINDS: usize = 40;
pub struct Design { pub context: usize, pub size: usize, pub attention: bool }
impl Design { pub fn param_count(&self, kinds: usize) -> usize }
pub struct Problem { pub context: Vec<usize>, pub target: usize } // 가까운 글자가 앞. 같은 줄만, 줄 시작 ↵ 포함
impl Workshop {
  pub fn new(text: &str, design: Design, seed: u32) -> Result<Self, TextError>; // text는 "\n…\n"
  pub fn loss(&self) -> f64; pub fn grad(&self) -> Vec<f64>; pub fn step(&mut self, lr: f64);
  pub fn look(&self, problem: usize, ratios: Option<&[f64]>) -> (Vec<f64>, Vec<f64>); // (비율, 확률)
  pub fn generate(&mut self, max_len: usize) -> Vec<usize>; // ↵에서 시작, ↵가 나오면 멈춤(↵는 빼고 돌려줌)
}
```
- 가중치 순서: 임베딩 `v*d` · (어텐션: 위치 `k*d`, 질문·이름표·내용 `3*d*d` / 없음: 은닉 `k*d*d`) · 출력 `v*d` · 편향 `v`. 출력과 편향은 0, 나머지는 ±1/√d 난수.
- 어텐션: `z_j = 임베딩 + 위치[j]`, 질문은 `z_0`에서, 이름표는 `z_j`에서, 내용은 임베딩에서. `h = 임베딩[0] + Σ 비율·내용`. 문맥이 2글자 이상이고 맨 끝이 ↵면 그 비율은 0. 문맥이 짧으면 있는 글자만 쓴다.
- 어텐션 없음: `h = tanh(Σ_j 은닉_j · 임베딩_j)`.

**Produces (wasm):** `work_load(len, context, size, attention, seed) -> i32`(`load`와 같은 규칙) · `work_vocab()` · `work_problems()`(문제마다 `정답, n, 문맥 n개`) · `work_size(kinds, context, size, attention)` · `work_param_count()` · `work_params_ptr() -> *mut f64` · `work_loss()` · `work_step(lr)` · `work_look(problem, given: bool)`(`비율 n + 확률 v`; given이면 `numbers`의 값을 비율로 씀) · `work_generate(max_len)`. `INPUT_LEN`은 512, `INPUT_NUMBERS`는 16으로 늘린다.

**Produces (JS):** `lm.workshop`: `make(text, design, seed) → {ok, reason, count}`, `text, design, vocab, problems[{context, target}]`, `params()`, `setParams(values)`, `setBias(i, value)`, `loss()`, `step(lr)`, `look(i, ratios?) → {ratios, probs}`, `write(maxLen)`, `size(design, kinds)`; 전역 `normalizeLines(raw)`(NFC, 줄마다 공백 하나로·앞뒤 자름, 빈 줄 버림, 자르지 않음), `WORK_LIMITS {letters: 300, kinds: 40}`. `reason`은 `'few' | 'many' | 'long'`.

- [ ] **Step 1:** Rust 시험을 먼저 쓴다: `grad_matches_slope`(어텐션 있음/없음, 학습 50번 뒤, 오차 1e-7), `untrained_model_depends_only_on_bias`(손실 = ln 19, 편향만 바꾼 손실 = 글자 빈도로 계산한 값), `learns_animals`(200번, 학습률 1, 손실 < 0.4), `line_start_is_hidden`(문맥 2글자 이상이면 ↵ 비율 0), `given_ratios_match`(모델의 비율을 넣으면 확률이 같음), `contexts_stay_in_line`, `param_count`(19종·8·16·어텐션 = 1523; 없음 = 2675), `text_limits`(빈 글, 41종, 301글자).
- [ ] **Step 2:** `cargo test workshop` → 컴파일 실패를 확인하고 구현한 뒤 통과를 확인한다.
- [ ] **Step 3:** `tests/workshop.test.mjs`에 `make`가 줄바꿈을 살리는지, 한도 까닭 세 가지, `setParams(params())` 왕복, 실패한 `make`가 이전 모델을 남기는지, 1단계 `lm`과 서로 영향이 없는지를 쓰고 실패 → 구현 → `node build.mjs` 뒤 통과를 확인한다.
- [ ] **Step 4:** `cargo test`와 `node --test tests/*.test.mjs` 전체 통과 → 커밋 "크기를 바꿀 수 있는 [5]용 모델을 더한다".

### 작업 2: 화면과 무관한 규칙

**Files:** Create `web/workshop-model.js` · Test `tests/workshop.test.mjs`

**Produces (전역 `workshopModel`):**
- `SAMPLES {동물, 날씨, 인사}`: 시안의 글 그대로.
- `toggleShare(shares, i)`, `setShare(shares, i, value)`: 새 배열을 돌려준다. 합은 1(모두 끄면 0). 나머지는 지금 비율대로 나눈다.
- `percents(shares)`: 합이 꼭 100인 정수(가장 큰 나머지부터 올림).
- `pickQuizzes(workshop) → [{problem, letters, target, loss}]` 최대 4개. 조건: 정답이 ␣·↵가 아님, 앞 글자(↵ 제외) 2개 이상, 바로 앞 글자가 같은 문제들의 정답이 둘 이상으로 갈림, 모델이 정답에 50% 이상, 바로 앞 글자만 볼 때보다 손실이 0.5 이상 줄어듦. 많이 줄어드는 순, 정답이 겹치면 앞의 것만.
- `toFile(model)`, `fromFile(text, workshop) → {error} | {name, text, design, params, hand, first, curve, count}`. 형식 `{format: 'my-tiny-lm-workshop', version: 1, …}`. 검사: 형식·버전, 이름 1~20글자, 글이 `normalizeLines`한 모양 그대로이며 한도 안, 설계가 정해진 값, `params` 길이 = `size`, `hand` 길이 = 글자 종류 수, 모두 유한한 숫자, `curve`는 `[횟수, 손실]`이 0에서 시작해 늘어나고 마지막 횟수가 `count`와 같음.

- [ ] **Step 1:** 시험: 비율(켜기·끄기·90%로 올리기·99% 뒤에 다시 고르기), `percents([1/3,1/3,1/3])`의 합 100, 동물 샘플 200번 학습 뒤 문제가 1개 이상이고 정답이 겹치지 않음, 저장 → 열기 왕복에서 손실과 가중치가 같음, 망가진 파일 여덟 가지(`JSON 아님`, 다른 형식, 버전 2, 가중치 하나 모자람, `null`, 모르는 설계, 41종 글, 횟수 불일치)가 모두 `error`.
- [ ] **Step 2:** 실패 확인 → 구현 → 통과 확인 → 커밋 "[5]의 문제 고르기와 모델 파일 규칙을 더한다".

### 작업 3: 5단계 메뉴와 명령

**Files:** Modify `web/index.html`, `web/app.js`, `web/terminal.js`, `web/common.js`, `web/bigram.js`, `web/autodiff.html`, `build.mjs` · Create `web/workshop.html`, `web/workshop.js`(화면 전환만) · Test `tests/terminal.test.mjs`, `tests/ui_check.py`, `tests/ui_stages.py`

- `common.js`에 `showPages(stage, page)`: 가장 가까운 `[data-for]`가 `stage`인 `[data-pages]`와 `.pages button`만 바꾼다. `bigram.js`의 `showPage`가 이를 쓴다(지금은 문서 전체를 바꿔 [5]와 부딪힌다).
- `app.js`: `button[data-page]`는 가장 가까운 `[data-for]`에서 단계를 읽는다. `Digit1~5`. 단축키를 막는 자리에 `textarea`, `#w-name`, `[role=button]`(Space만)을 더한다. 단계 객체에 `ownText`가 있으면 `#text-box`(글 입력칸 묶음)를 숨기고 `text`는 "5-1에서 여러 줄로 넣어 주세요"라고 알리며 `write`의 글자 검사를 건너뛴다. `intro`가 있으면 `go`의 안내로 쓴다. `save`·`open`은 그 함수가 있는 단계에서만 듣는다.
- `terminal.js`: `go`는 `/^[1-5](-[1-9])?$/`, `save`/`저장`, `open`/`열기`, 도움말 두 줄.
- `createRate`의 최소·최대는 `toPrecision(3)`으로 다듬는다(3이 2.9999로 보이지 않게).
- 5단계의 `step`(Space)은 다음 화면으로 넘어간다. 지나온 화면은 `.done`으로 ✓를 붙인다.
- `autodiff.html` 끝에 [5]로 가는 `.bridge`를 둔다. 하단 문구 "1~5 단계".
- 기존 시험은 [5] 때문에 달라지는 것만 고친다: 메뉴 개수 4→5, `.pages button[aria-pressed=true]`를 1단계로 한정, "1234" 반복에 5 더하기.

- [ ] **Step 1:** 명령 시험(`go 5`, `go 5-3`, `save`, `저장`, `open`, `열기`)과 `tests/ui_workshop.py`의 `check_menu`(메뉴·`5` 키·`go 5-3`·Space·✓·1단계 화면이 그대로인지·글 입력칸이 숨는지)를 쓰고 실패를 확인한다.
- [ ] **Step 2:** 구현 → `check_menu`와 기존 `ui_check.py`, `ui_stages.py` 통과 → 커밋 "[5] 직접 만들어보기 메뉴를 더한다".

### 작업 4: 일곱 화면

**Files:** Modify `web/workshop.html`, `web/workshop.js`, `web/style.css`, `web/index.html`(조작 칸·따라 해보기) · Test `tests/ui_workshop.py`

상태: `{page, seen, name, draftText, draftDesign, count, hand[], first, saved, quiz, shares, revealed, incoming}`와 `createLog`의 곡선. 손으로 낮춘 손실은 곡선의 첫 점이다.

- `build(text, design)`: `make` → 편향 0으로 `startLoss`와 `first`를 구함 → (글이 그대로면) `hand`를 넣음 → 곡선·횟수·문제를 비움.
- 학습한 모델이 있으면 5-1·5-3의 바뀐 내용은 `draft`에만 두고 그 화면에 확인 상자를 보인다. 5-7의 [모델 열기]는 저장하지 않았을 때만 같은 상자를 보인다. 상자의 [모델 저장]은 저장하지 않았을 때만 있다.
- 재생은 5-5를 떠나면 멈춘다. 다른 화면에서 `train`·`play`를 하면 5-5로 옮긴다. 손실이 유한하지 않으면 멈추고 직전 가중치로 되돌린다.
- 5-6의 화면 왼쪽→오른쪽 순서와 엔진의 가까운 순서는 `look`에 넣을 때 한 번만 뒤집는다. 슬라이더를 끄는 동안 그 슬라이더 요소는 다시 만들지 않는다.

- [ ] **Step 1:** `tests/ui_workshop.py`에 `check_data`, `check_tokens`, `check_design`, `check_hand`, `check_train`, `check_attention`, `check_finish`(저장·열기 왕복 포함), `check_guard`, `check_bad_files`, `check_shortcuts`, `check_layout`(900·1100·1280·1920px), `check_big_model_stops`(300글자·40종·16·32로 학습 중 1초 안에 멈춤)를 쓰고 실패를 확인한다.
- [ ] **Step 2:** 화면을 차례로 구현하며 하나씩 통과시킨다.
- [ ] **Step 3:** 일곱 화면의 스크린샷을 눈으로 확인한다. 커밋 "직접 만들어보기 일곱 화면을 더한다".

### 작업 5: 문구와 마무리

**Files:** Modify `web/workshop.html`, `web/workshop.js`, `README.md`

- [ ] **Step 1:** 새 화면 문구를 모아 humanize-korean(가볍게, 격식체·용어·숫자 보존)으로 다듬고 반영한다.
- [ ] **Step 2:** README의 "네 단계"를 "다섯 단계"로 바꾸고 [5]와 `ui_workshop.py`를 적는다.
- [ ] **Step 3:** `cargo test`, `node --test`, UI 시험 세 개를 모두 돌린다. 새 눈으로 브랜치 전체를 검토받고 중요한 지적을 고친다. 커밋하고 브라우저로 연다. 푸시는 사용자 승인 뒤에 한다.
