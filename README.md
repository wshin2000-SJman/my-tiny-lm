<div align="center">
  <img src="assets/logo-512.png" alt="My Tiny LM 마스코트" width="168" style="border-radius: 24px;" />
  <h1>My Tiny LM</h1>
  <p>앞 글자 하나로 다음 글자를 맞히는 아주 작은 언어 모델</p>
</div>

LLM이 학습하는 과정을 직접 조작하며 볼 수 있는 교육용 프로그램입니다. 짧은 글을 넣고, 가중치를 손으로 고쳐 보고, 예측 → 손실 → 기울기 → 수정이 반복되는 모습을 한 단계씩 지켜볼 수 있습니다. 단계마다 수식과 실제 LLM에서 쓰는 방식을 함께 설명합니다.

계산은 라이브러리 없이 Rust로 짰고 WebAssembly로 브라우저에서 돕니다. 입력한 글은 컴퓨터 밖으로 나가지 않습니다.

## 열기

아래 방법으로 빌드한 뒤 `dist/my-tiny-lm.html`을 더블클릭하면 브라우저에서 열립니다. 이 파일 하나만 있으면 인터넷 없이도 됩니다. Windows 11과 macOS의 데스크톱 브라우저가 대상입니다.

## 빌드

Rust 1.85 이상과 Node.js가 필요합니다.

```
rustup target add wasm32-unknown-unknown
node build.mjs
```

## 시험

```
cargo test
node --test tests/engine.test.mjs
python tests/ui_check.py
```

마지막 시험에는 Python용 Playwright와 Chromium이 필요합니다. `node build.mjs`를 먼저 실행하세요.

## 다음 단계

1. 앞 글자 하나로 맞히기 (지금)
2. 신경망
3. 어텐션
4. 자동 미분기

## 라이선스

코드는 [MIT 라이선스](LICENSE)입니다. 함께 넣은 글꼴 [D2Coding](https://github.com/naver/d2codingfont)(NAVER)은 SIL OFL 1.1을 따르며, 전문은 `assets/D2Coding-OFL.txt`에 있습니다.
