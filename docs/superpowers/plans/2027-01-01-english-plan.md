# My Tiny LM 영어 화면 구현 계획

> 설계: `docs/superpowers/specs/2027-01-01-english-design.md`. 이 세션에서 차례로 만들고, 마지막에 새 검토자 한 명이 전체를 검토한다(사용자 승인 2027-01-01).

**목표:** 파일 하나로 한국어와 영어 화면을 모두 보여 준다. Rust와 한국어 글은 바꾸지 않는다.

**구조:** `web/index.html`은 껍데기, 본문은 `web/page.html`(한국어, 지금의 본문을 그대로 옮김)과 `web/en/page.html`. 단계별 `mlp·attention·autodiff·workshop.html`도 `web/en/`에 짝을 둔다. 빌드가 두 본문을 `<template>` 두 개에 넣고 `web/lang.js`가 하나만 놓는다. 코드 안의 글은 `say('한국어', 'English')`.

## 작업
1. **뼈대**: `lang.js`(`pickLang(search, browser)`, `LANG`, `say`, `many(n, word)`), `page.html` 분리, `build.mjs`. 시험: `pickLang`의 값, 한국어 시험 전부 통과.
2. **HTML 번역**: `web/en/*.html` 다섯 개. 시험(`tests/english.test.mjs`): 태그·`id`·`data-*` 차례가 한국어와 같음(연습용 글 `value`, `data-text`만 예외), 한글 없음.
3. **코드 안의 글**: `say`로 바꾼다. 시험: 코드의 한글 문자열은 모두 `say`의 첫 번째 값이거나 한글 명령이다.
4. **영어 예문**: 시험: `me my mom`, `sun is hot ice is not`, 5단계 샘플 셋의 학습 결과와 어텐션 문제.
5. **언어 버튼과 화면 시험**: `tests/ui_english.py`가 모든 화면을 돌며 한글, 넘친 글, 콘솔 오류를 찾고 언어 버튼과 파일 열기를 확인한다. 화면마다 캡처해 눈으로 본다.
6. **검토와 마무리**: 새 검토자 → 고치기 → 사용자에게 보여 주기 → 승인 뒤 push와 PR → Workbench에 다시 가져오기.

## 특히 볼 것
- `?lang`이 없거나 이상할 때, 두 번 적혔을 때
- 영어 글이 길어 좁은 메뉴, 단추, 그래프 노드에서 잘리는 곳
- 숫자가 1일 때의 복수형(1 updates)
- 한국어 화면에서 저장한 모델을 영어 화면에서 열기
- Workbench 안에서 언어 버튼을 누른 뒤 뒤로 가기
