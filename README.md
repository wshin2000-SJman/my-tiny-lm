<div align="center">
  <img src="assets/logo-512.png" alt="My Tiny LM 마스코트" width="168" style="border-radius: 24px;" />
  <h1>My Tiny LM</h1>
  <p>학습 과정을 직접 들여다보는 아주 작은 언어 모델</p>
</div>

ChatGPT 같은 대규모 언어 모델(LLM)은 앞에 나온 글을 보고 다음에 올 글자를 맞히는 연습을 수없이 반복하며 말을 배웁니다. My Tiny LM은 그 과정을 아주 작은 크기로 줄여, 숫자가 하나하나 바뀌는 모습을 직접 눌러 보며 확인하는 교육용 프로그램입니다.

처음에 불러오는 글은 "나는 나비 나무"이고, 1단계 모델이 배우는 숫자(가중치)는 25개뿐입니다. 그래서 AI가 무엇을 틀렸고, 어떤 숫자를 얼마나 고쳤는지 모두 눈으로 볼 수 있습니다. 수식을 몰라도 괜찮습니다. 계산마다 쉬운 설명이 있고, 수식과 실제 숫자도 함께 나옵니다.

![1-7 평균 손실 화면. 50번 고치는 동안 손실이 내려가는 그래프가 보입니다.](assets/screen-loss.png)

## 무엇을 배우나요

| 단계 | 하는 일 |
|---|---|
| **[1] 글자 하나** | 앞 글자 하나만 보고 다음 글자를 맞힙니다. 토큰, 예측, 손실, 기울기, 수정을 한 화면에 하나씩 익히고, 가중치를 손으로 고쳐 봅니다. |
| **[2] 신경망** | 앞 3글자를 함께 봅니다. 임베딩, 은닉층, 예측, 역전파, 수정을 한 화면에 하나씩 익히고, 학습하는 동안 글자들의 위치가 평면에서 움직이는 모습을 살펴봅니다. |
| **[3] 어텐션** | 앞의 모든 글자를 봅니다. 위치, 질문과 이름표, 비율을 차례로 계산해 보고, 어느 글자를 얼마나 볼지 AI가 정하는 과정을 표로 살펴봅니다. |
| **[4] 자동 미분기** | 컴퓨터가 기울기를 스스로 구하는 방법을 배웁니다. 계산 그래프로 순전파와 역전파를 한 번씩 해 보고, 구한 기울기로 값을 고칩니다. 앞 단계에서 구한 기울기가 맞는지도 검산합니다. |
| **[5] 직접 만들어보기** | 내가 쓴 글로 모델을 만듭니다. 데이터를 넣고, 모델의 구조를 정하고, 손으로 튜닝한 뒤 자동으로 학습시킵니다. 완성한 모델에 첫 글자를 골라 주면 문장을 이어 쓰고, 모델을 파일로 저장해 두었다가 다시 열 수 있습니다. |

설명 끝에 있는 "실제 LLM에서는"을 펼치면 같은 일을 실제 LLM이 어떻게 하는지 나옵니다. 모르는 용어는 왼쪽 메뉴의 **99_용어 사전**에서 찾아볼 수 있습니다.

![3-7 어텐션 표 화면. 글자마다 앞의 어느 글자를 몇 % 보는지 나옵니다.](assets/screen-attention.png)

## 어떻게 쓰나요

왼쪽에서 단계를 고르고, 가운데에서 설명과 계산을 읽고, 오른쪽에서 조작합니다. 버튼을 누르면 같은 일을 하는 명령이 오른쪽 기록에 남습니다. 명령을 직접 입력해도 됩니다.

| 명령 | 하는 일 |
|---|---|
| `train 50` | 50회 학습 |
| `lr 0.5` | 학습률 바꾸기 |
| `write 나` | "나"부터 이어 쓰기 |
| `go 1-3` | 1-3 손실 화면으로 이동 |
| `help` | 명령 목록 |

`학습 50`, `쓰기 나`처럼 한글로 써도 됩니다.

화면은 한국어와 영어로 볼 수 있습니다. 브라우저의 언어를 따르며, 왼쪽 위 로고를 누르면 나오는 소개 창에서 바꿀 수 있습니다. 영어 화면에서는 연습용 글도 "me my mom" 같은 영어입니다. 바꾸면 처음부터 시작하므로 만든 모델은 먼저 저장하세요.

## 열기

내려받아 바로 열 수 있는 파일은 아직 없습니다. Rust 1.85 이상과 Node.js를 설치한 뒤 저장소를 내려받아 빌드합니다.

```
git clone https://github.com/wshin2000-SJman/my-tiny-lm.git
cd my-tiny-lm
rustup target add wasm32-unknown-unknown
node build.mjs
```

빌드가 끝나면 `dist/my-tiny-lm.html`을 더블클릭합니다. 브라우저에서 열리고, 이 파일 하나만 있으면 인터넷 없이도 작동합니다. 입력한 글은 컴퓨터 밖으로 나가지 않습니다. Windows 11과 macOS의 데스크톱 브라우저가 대상입니다.

## 어떻게 만들었나요

예측, 손실, 기울기, 수정 계산은 모두 Rust로 직접 짰고, WebAssembly로 바꿔 브라우저에서 돌립니다. 화면은 HTML, CSS, JavaScript로만 만들었습니다. 계산에도 화면에도 외부 라이브러리를 쓰지 않습니다.

| 경로 | 내용 |
|---|---|
| `src/` | 모델과 학습 계산 (Rust) |
| `web/` | 화면과 설명. 영어 본문은 `web/en/` |
| `tests/` | 계산과 화면 시험 |
| `build.mjs` | 모두 묶어 HTML 파일 하나로 만드는 스크립트 |

## 시험

```
cargo test
node --test tests/engine.test.mjs tests/terminal.test.mjs tests/workshop.test.mjs tests/english.test.mjs
python tests/ui_check.py
python tests/ui_stages.py
python tests/ui_workshop.py
python tests/ui_english.py
```

이 저장소를 만든 맥에서는 `./check.sh`가 빌드와 시험을 한 번에 합니다(Node.js와 Playwright는 도커로 돌립니다). Python 시험 네 개에는 Python용 Playwright와 Chromium이 필요합니다. `node build.mjs`를 먼저 실행하세요.

## In English

My Tiny LM is a tiny language model you can watch as it learns. It starts with a model of just 25 weights that looks at one letter and predicts the next, then works up to a neural network, attention, and autodiff. In the last stage, you build and train a model on your own text. Every number on the screen is really calculated, and each step comes with a plain explanation, so you don't need to know the math.

The program is fully available in English. It follows your browser's language, and you can switch by clicking the logo at the top left. To build it, install Rust 1.85 or later and Node.js, run the four commands under [열기](#열기), and open `dist/my-tiny-lm.html`. It's a single file that works offline, and nothing you type leaves your computer.

![Page 1-7, Average loss, in English. The graph shows the loss falling over 50 updates.](assets/screen-english.png)

## 라이선스

코드는 [MIT 라이선스](LICENSE)입니다. 함께 넣은 글꼴 [D2Coding](https://github.com/naver/d2codingfont)(NAVER)은 SIL OFL 1.1을 따르며, 전문은 `assets/D2Coding-OFL.txt`에 있습니다.
