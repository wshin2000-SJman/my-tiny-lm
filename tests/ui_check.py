"""dist/my-tiny-lm.html을 실제 브라우저로 열어 확인한다.

사용법: python tests/ui_check.py [스크린샷을 둘 폴더]
"""
import re
import sys
import unicodedata
from pathlib import Path

from playwright.sync_api import sync_playwright

PAGE = Path(__file__).resolve().parent.parent / "dist" / "my-tiny-lm.html"
TERMS = ["가중치", "토큰", "예측 확률", "손실", "기울기", "학습률"]


def weights(page):
    return page.eval_on_selector_all("#weights td", "els => els.map(e => Number(e.dataset.value))")


def mean_loss(page):
    return float(page.inner_text("#mean-loss"))


def count(page):
    return int(page.inner_text("#count"))


def expert_text(page):
    """초심자용 안내를 뺀 화면 글. 여기에는 "벌점"이 아니라 "손실"만 쓴다."""
    return page.evaluate("""() => {
        const style = document.createElement('style');
        style.textContent = '.story, .mission, .glossary, .intro, .question, .bridge, .analogy { display: none !important; }';
        document.head.append(style);
        const text = document.body.innerText;
        style.remove();
        return text;
    }""")


def set_range(page, selector, value):
    page.eval_on_selector(
        selector,
        "(e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }",
        str(value),
    )


def load(page, text):
    page.fill("#text-input", text)
    page.click("#load")


def playing(page):
    return page.get_attribute("#play", "aria-pressed") == "true"


def check_page(page):
    assert len(weights(page)) == 25
    assert page.inner_text("#mean-loss").startswith("1.6")
    assert page.evaluate("document.fonts.load('15px D2Coding').then(f => f.length)") == 1
    assert "SIL OPEN FONT LICENSE" in page.inner_text("#font-license", timeout=1000) or \
        "SIL OPEN FONT LICENSE" in page.text_content("#font-license")
    for width in (1280, 900):
        page.set_viewport_size({"width": width, "height": 900})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
        clipped = page.evaluate(
            "[...document.querySelectorAll('.box')].filter(e => e.scrollWidth > e.clientWidth + 1)"
            ".map(e => e.innerText.slice(0, 30))"
        )
        assert not clipped, (width, clipped)
    page.set_viewport_size({"width": 1280, "height": 900})


def check_text(page):
    load(page, "가가가")
    assert "1종" in page.inner_text("#text-error")
    assert len(weights(page)) == 25
    load(page, "바나나")
    assert len(weights(page)) == 4
    assert page.inner_text("#text-error") == ""
    load(page, unicodedata.normalize("NFD", "나는\n나비  나무"))
    assert len(weights(page)) == 25
    load(page, "가나다라마바사아자차카타")  # 가장 큰 표도 화면을 넘지 않는다
    assert len(weights(page)) == 144
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert page.evaluate(
        "[...document.querySelectorAll('.box')].every(e => e.scrollWidth <= e.clientWidth + 1)"
    )
    load(page, "나는 나비 나무")


def check_hand(page):
    page.click('#weights td[data-r="0"][data-c="3"]')
    set_range(page, "#weight-slider", 3)
    assert abs(weights(page)[3] - 3) < 1e-9
    assert float(page.inner_text("#hand-prob").rstrip("%")) > 80
    page.focus('#weights td[data-r="0"][data-c="3"]')
    page.keyboard.press("ArrowDown")
    assert abs(weights(page)[3] - 2.9) < 1e-9
    assert count(page) == 0
    page.click('#weights td[data-r="4"][data-c="0"]')
    assert "배울 자료가 없습니다" in page.inner_text("#hand-note")
    page.click("#reset")
    assert max(map(abs, weights(page))) <= 0.01


def check_steps(page):
    before = weights(page)
    for _ in range(3):
        page.click("#step")
    assert weights(page) == before and count(page) == 0
    # 대입한 식의 숫자는 카드에 보이는 값과 같다.
    loss = page.inner_text("#pair-loss")
    assert loss in page.text_content("#loss-numbers")
    page.click("#step")
    after = weights(page)
    assert after[:5] != before[:5] and after[5:] == before[5:]
    assert count(page) == 1

    page.click("#reset")
    set_range(page, "#lr", 1)  # 눈금 1은 학습률 10
    start = mean_loss(page)
    for _ in range(4):
        page.keyboard.press("Space")
    assert mean_loss(page) > start
    assert page.is_visible("#mean-rose")
    set_range(page, "#lr", 0)
    page.click("#reset")
    assert not page.is_visible("#mean-rose")

    page.focus("#text-input")
    page.keyboard.press("Space")
    page.keyboard.press("r")
    assert page.locator(".stage.now").count() == 0  # 글을 쓰는 동안 단축키는 듣지 않는다
    page.fill("#text-input", "나는 나비 나무")
    page.locator("#text-input").blur()


def check_play(page):
    old_sample = page.inner_text("#sample-before")
    page.select_option("#speed", "60")
    page.click("#play")
    page.wait_for_timeout(5000)
    page.click("#play")
    assert mean_loss(page) < 0.60, mean_loss(page)
    stopped = count(page)
    page.wait_for_timeout(300)
    assert count(page) == stopped > 100
    assert page.is_visible("#floor-why") and "는, 비, 무" in page.inner_text("#floor-why")
    page.locator("#curve svg").hover()
    assert re.search(r"\d+회", page.inner_text("#curve-tip"))

    page.click("#reset")
    assert count(page) == 0 and page.inner_text("#mean-loss").startswith("1.6")
    assert page.get_attribute("#curve", "data-points") == "1"
    samples = {old_sample}
    for _ in range(5):
        page.click("#reset")
        samples.add(page.inner_text("#sample-before"))
    assert len(samples) > 1

    for stop in (
        lambda: set_range(page, "#weight-slider", 1),
        lambda: load(page, "바나나"),
        lambda: page.click("#reset"),
        lambda: page.click("#step"),
    ):
        page.keyboard.press("p")
        assert playing(page)
        stop()
        assert not playing(page)
    load(page, "바나나")
    assert not page.is_visible("#floor-why") or "여러 개" not in page.inner_text("#floor-why")
    load(page, "나는 나비 나무")

    set_range(page, "#lr", 2)
    assert page.is_visible("#lr-warning")
    page.click("#play")
    page.wait_for_timeout(5000)
    page.click("#play")
    assert float(page.get_attribute("#curve", "data-max")) > 1.7
    set_range(page, "#lr", 0)
    assert not page.is_visible("#lr-warning")
    page.click("#reset")


def check_bad_text_while_playing(page):
    page.keyboard.press("p")
    load(page, "가가가")
    assert not playing(page) and "멈춤" in page.inner_text("#status")
    load(page, "나는 나비 나무")


def check_hand_drag(page):
    """끌기 전체의 손실 변화를 보여주고, 곡선에도 손으로 바꾼 손실이 남는다."""
    page.click('#weights td[data-r="0"][data-c="3"]')
    start = page.inner_text("#mean-loss")
    for value in (0.5, 1, 1.5, 2):
        set_range(page, "#weight-slider", value)
    assert page.inner_text("#hand-loss").startswith(start + " →")
    assert abs(float(page.get_attribute("#curve", "data-last")) - mean_loss(page)) < 0.001
    page.click("#reset")


def check_large_weight_arrow(page):
    set_range(page, "#lr", 2)
    for _ in range(4):
        page.click("#step")
    big = weights(page)[1]
    assert big > 5
    page.focus('#weights td[data-r="0"][data-c="1"]')
    page.keyboard.press("ArrowUp")
    assert weights(page)[1] == big
    set_range(page, "#lr", 0)
    page.click("#reset")


def check_lr_warning(page):
    set_range(page, "#lr", 0.9)  # 학습률 7.9부터 손실이 튀는 글이 있다
    assert page.is_visible("#lr-warning")
    set_range(page, "#lr", 0)


def check_focus(page):
    page.locator("details.real-llm summary").first.click()
    page.keyboard.press("Space")
    assert page.locator(".stage.now").count() == 1
    page.locator("details.real-llm summary").first.click()
    page.focus("#speed")
    page.select_option("#speed", "10")
    page.keyboard.press("p")
    assert playing(page)
    page.keyboard.press("p")
    page.focus("#text-input")
    page.keyboard.press("Enter")
    page.keyboard.press("Space")
    assert page.input_value("#text-input") == "나는 나비 나무"
    assert page.locator(".stage.now").count() == 1
    page.evaluate("scrollTo(0, 0)")
    for _ in range(4):
        page.keyboard.down("Space")  # 두 번째부터는 누르고 있는 반복 입력
    page.keyboard.up("Space")
    page.wait_for_timeout(300)
    assert page.evaluate("scrollY") == 0
    page.click("#reset")


def check_single_loop(page):
    page.evaluate("""() => {
        const original = window.requestAnimationFrame;
        window.frames_asked = 0;
        window.requestAnimationFrame = f => { window.frames_asked++; return original(f); };
    }""")
    for _ in range(4):
        page.evaluate("document.getElementById('play').click()")
    page.evaluate("for (let i = 0; i < 9; i++) document.getElementById('play').click()")
    page.evaluate("window.frames_asked = 0")
    frames = page.evaluate("""() => new Promise(done => {
        let n = 0;
        const count = () => { if (++n === 20) done(window.frames_asked); else setTimeout(count, 16); };
        count();
    })""")
    page.click("#play")
    assert frames <= 40, frames  # 루프가 여러 개면 100번을 넘는다


def check_write(page):
    page.select_option("#start", "4")
    page.click("#generate")
    assert page.inner_text("#sample-after") == "무"
    assert "본 적이 없어" in page.inner_text("#stop-reason")
    page.select_option("#start", "0")
    page.click("#generate")
    assert page.inner_text("#sample-after").startswith("나")


def check_explanations(page):
    assert page.locator("#ch1 details.real-llm").count() == 7
    assert page.locator("details.real-llm:not([open])").count() == 0
    assert page.locator("#ch1 math.formula").count() == 5
    assert all(term in page.inner_text("body") for term in TERMS)
    assert "벌점" not in expert_text(page)


def open_full(page):
    """새로 열고 수식까지 보기로 바꾼다. 기존 시험은 모두 이 상태에서 돈다."""
    page.goto(PAGE.as_uri())
    page.wait_for_selector("#weights td")
    page.click("#mode-full")


def check_easy_mode(page):
    """처음 열면 쉬운 보기다. 수식은 숨고 핵심 용어와 한 줄 정의는 남는다."""
    page.reload()
    page.wait_for_selector("#weights td")
    assert page.get_attribute("#mode-easy", "aria-pressed") == "true"
    assert "다음 글자 맞히기" in page.inner_text(".intro")
    text = page.inner_text("body")
    assert all(term in text for term in TERMS)
    for key in "1234":
        page.keyboard.press(key)
        assert page.locator("math.formula:visible, .numbers:visible, .math-note:visible").count() == 0, key
        for width in (1280, 900):
            page.set_viewport_size({"width": width, "height": 900})
            assert page.evaluate(
                "document.documentElement.scrollWidth <= innerWidth && "
                "[...document.querySelectorAll('.box, .strip span')].every(e => e.scrollWidth <= e.clientWidth + 1)"
            ), (key, width)
    page.set_viewport_size({"width": 1280, "height": 900})
    assert page.locator("details.real-llm[open]").count() == 0
    page.click("#mode-full")
    assert page.locator("#ch4 math.formula:visible").count() > 0  # 보기 모드는 탭을 옮겨도 이어진다
    page.keyboard.press("1")
    assert page.locator("#ch1 math.formula:visible").count() == 5
    assert page.locator("details.real-llm:not([open])").count() == 0


def check_story(page):
    """일상어 해설의 숫자는 카드에 보이는 숫자와 같다."""
    page.click("#reset")
    assert "[Space]" in page.inner_text("#story")
    story = {}
    for i in range(4):
        page.keyboard.press("Space")
        story[i] = page.inner_text("#story")
    answer = page.inner_text("#card-probs .ok").split()[-1]
    assert '"나" 다음' in story[0] and answer in story[0]
    assert answer in story[1] and page.inner_text("#pair-loss") + "점" in story[1]
    assert "올리고" in story[2] and "기울기" in story[2]
    before, after = re.search(r"([\d.]+)% → ([\d.]+)%", story[3]).groups()
    assert before + "%" == answer and float(after) > float(before)
    page.click("#mode-easy")
    page.click("#reset")
    for _ in range(3):
        page.keyboard.press("Space")
    assert "올리고" in page.inner_text("#story") and "기울기" not in page.inner_text("#story")
    page.click("#mode-full")
    page.select_option("#speed", "60")
    page.keyboard.press("p")
    page.wait_for_timeout(800)
    page.keyboard.press("p")
    assert f"{count(page)}번" in page.inner_text("#story")
    assert page.inner_text("#mean-loss") + "점이 됐어요" in page.inner_text("#story")
    # 잘 맞히는 글자에는 "낮아서"라고 하지 않는다
    assert "낮아서" not in page.evaluate("story.loss(0.9, 0.105)")
    assert "내려갔어요" in page.evaluate("story.fixed(0.9, 0.1)")
    page.click("#reset")


CHECKS = (check_easy_mode, check_story, check_page, check_text, check_hand, check_steps, check_play, check_bad_text_while_playing,
          check_hand_drag, check_large_weight_arrow, check_lr_warning, check_focus,
          check_single_loop, check_write, check_explanations)


def take_shots(page, folder):
    for _ in range(4):
        page.click("#step")
    page.screenshot(path=folder / "step.png", full_page=True)
    page.click("#play")
    page.wait_for_timeout(1500)
    page.click("#play")
    page.click("#generate")
    page.screenshot(path=folder / "play.png", full_page=True)


def run(checks, take_shots):
    shots = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    problems, failed = [], []
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        page.set_default_timeout(5000)
        page.on("console", lambda m: problems.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: problems.append(str(e)))
        page.on("request", lambda r: problems.append(r.url) if r.url.startswith("http") else None)
        open_full(page)
        for check in checks:
            try:
                check(page)
                print("ok", check.__name__)
            except Exception as error:  # 하나가 실패해도 나머지를 마저 확인한다
                failed.append(check.__name__)
                print("실패", check.__name__, repr(error)[:200])
                page.set_viewport_size({"width": 1280, "height": 900})
                open_full(page)
        if shots:
            take_shots(page, shots)
        browser.close()
    assert not problems, problems
    assert not failed, failed
    print("모두 통과")


if __name__ == "__main__":
    run(CHECKS, take_shots)
