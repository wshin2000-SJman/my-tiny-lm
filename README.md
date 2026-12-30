<div align="center">
  <img src="assets/logo-512.png" alt="My Tiny LM 마스코트" width="168" style="border-radius: 24px;" />
  <h1>My Tiny LM</h1>
  <p>다음 글자를 맞히는 아주 작은 언어 모델</p>
</div>

LLM이 학습하는 과정을 직접 조작하며 볼 수 있는 교육용 프로그램입니다. 짧은 글을 넣고, 가중치를 손으로 고쳐 보고, 예측 → 손실 → 기울기 → 수정이 반복되는 모습을 한 단계씩 지켜볼 수 있습니다. 처음에는 수식을 숨긴 쉬운 보기로 열리고, 단추 하나로 수식과 실제 LLM에서 쓰는 방식까지 펼쳐 볼 수 있습니다.

## 화면

화면은 세 칸입니다. 왼쪽에서 단계를 고르고, 가운데에서 계산 과정을 보고, 오른쪽 터미널 패널에서 조작합니다. 단추를 누르면 같은 일을 하는 명령이 기록에 남고, 명령을 직접 입력할 수도 있습니다.

```
$ train 50
$ lr 0.5
$ write 나
```

`학습 50`처럼 한글로 써도 됩니다. 전체 목록은 `help`로 볼 수 있습니다.

## 다섯 단계

1. **글자 하나:** 앞 글자 하나로 다음 글자를 맞히며 학습의 기본 순서를 익힙니다. 토큰, 예측, 손실, 기울기, 수정, 가중치, 평균 손실을 한 화면에 하나씩 설명합니다. 가중치를 손으로 고쳐 볼 수 있습니다.
2. **신경망:** 앞 3글자를 봅니다. 글자가 평면 위에서 움직이는 모습으로 임베딩과 역전파를 봅니다.
3. **어텐션:** 앞의 모든 글자 중 무엇을 얼마나 볼지 학습으로 정합니다. 어느 글자가 어느 글자를 보는지 표로 나타냅니다.
4. **자동 미분기:** 계산 그래프를 한 칸씩 앞뒤로 따라가며 기울기를 구합니다. 1~3단계의 기울기가 맞는지도 검산합니다.
5. **직접 만들어보기:** 내가 쓴 글로 모델 하나를 처음부터 끝까지 만듭니다. 데이터를 넣고, 앞 글자를 몇 개 볼지와 어텐션을 넣을지를 정하고, 손으로 튜닝한 뒤 자동 학습에 맡깁니다. 빈칸의 단서를 직접 골라 모델의 어텐션과 비교하고, 완성한 모델은 파일로 저장해 다시 열 수 있습니다.

모르는 용어는 왼쪽 메뉴의 **99_용어 사전**에서 표로 찾아볼 수 있습니다.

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
node --test tests/engine.test.mjs tests/terminal.test.mjs tests/workshop.test.mjs
python tests/ui_check.py
python tests/ui_stages.py
python tests/ui_workshop.py
```

Python 시험 세 개에는 Python용 Playwright와 Chromium이 필요합니다. `node build.mjs`를 먼저 실행하세요.

## 라이선스

코드는 [MIT 라이선스](LICENSE)입니다. 함께 넣은 글꼴 [D2Coding](https://github.com/naver/d2codingfont)(NAVER)은 SIL OFL 1.1을 따르며, 전문은 `assets/D2Coding-OFL.txt`에 있습니다.
