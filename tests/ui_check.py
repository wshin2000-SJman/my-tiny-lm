"""dist/my-tiny-lm.html을 실제 브라우저로 열어 확인한다.

사용법: python tests/ui_check.py [스크린샷을 둘 폴더]
"""
import re
import sys
import unicodedata
from pathlib import Path

from playwright.sync_api import sync_playwright

PAGE = Path(__file__).resolve().parent.parent / "dist" / "my-tiny-lm.html"
OPEN_PAGE = '.pages[data-for="0"] button[aria-pressed=true]'  # 1단계에서 열려 있는 작은 메뉴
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
        style.textContent = '.log, .glossary, .intro, .question, .bridge, .analogy { display: none !important; }';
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


def show_tool(page, selector):
    """1단계의 조작은 쓰는 화면에만 있다. 안 보이면 그 화면을 연다."""
    if not page.is_visible(selector):
        open_page(page, {"#text-input": 1, "#lr": 5}.get(selector, 7))


def load(page, text):
    """지금 단계에서 글 칸이 있는 화면을 열고 글을 불러온다."""
    if not page.is_visible("#text-input"):
        stage = next((n for n in range(1, 5) if page.is_visible(f"#ch{n}")), 1)  # 5단계는 글을 따로 받는다
        open_page(page, 5 if stage == 4 else 1, stage)
    page.fill("#text-input", text)
    page.click("#load")


def log_lines(page):
    """기록의 모든 줄. 명령 줄은 "$ "로 시작한다."""
    return page.eval_on_selector_all(
        "#log > div", "els => els.map(e => (e.className === 'echo' ? '$ ' : '') + e.textContent)")


def told(page):
    return log_lines(page)[-1]


def command(page, line):
    page.fill("#cmd", line)
    page.press("#cmd", "Enter")


def open_page(page, number, stage=1):
    """작은 메뉴 stage-number를 연다."""
    button = f'.pages[data-for="{stage - 1}"] button >> nth={number - 1}'
    if not page.is_visible(button):
        page.click(f'#tabs [data-chapter="{stage - 1}"]')
    page.click(button)


def pages_text(page, read):
    """1단계의 일곱 화면을 차례로 열어 글을 모은다."""
    texts = []
    for number in range(1, 8):
        open_page(page, number)
        texts.append(read(page))
    return "\n".join(texts)


def leave_command(page):
    page.press("#cmd", "Escape")


def playing(page):
    return page.get_attribute("#play", "aria-pressed") == "true"


def check_page(page):
    assert len(weights(page)) == 25
    assert page.inner_text("#mean-loss").startswith("1.6")
    assert page.evaluate("document.fonts.load('15px D2Coding').then(f => f.length)") == 1
    assert "SIL OPEN FONT LICENSE" in page.inner_text("#font-license", timeout=1000) or \
        "SIL OPEN FONT LICENSE" in page.text_content("#font-license")
    for width in (1920, 1280, 1100, 900):
        page.set_viewport_size({"width": width, "height": 900})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
        clipped = page.evaluate(
            "[...document.querySelectorAll('.box, .side, .viewer, .controls, .log')].filter(e => e.scrollWidth > e.clientWidth + 1)"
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
    open_page(page, 6)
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


def check_loss_beside_table(page):
    """가중치 표 옆의 평균 손실은 손으로 고치거나 재생하는 동안 함께 바뀐다."""
    open_page(page, 6)
    page.click("#reset")
    shown = lambda: float(page.inner_text("#weight-loss"))
    start = shown()
    assert f"학습 전 {start:.3f}" in page.inner_text("#weight-loss-first") and "−" not in page.inner_text("#weight-loss-first")
    table, loss = page.locator("#weights").bounding_box(), page.locator("#weight-loss").bounding_box()
    assert loss["x"] >= table["x"] + table["width"]  # 표의 오른쪽에 있다
    assert table["y"] <= loss["y"] <= table["y"] + table["height"]
    page.click('#weights td[data-r="0"][data-c="1"]')  # "나→는": 글에 실제로 있는 쌍
    set_range(page, "#weight-slider", 1)
    by_hand = shown()
    assert by_hand < start and page.inner_text("#hand-loss").split(" → ")[1].startswith(f"{by_hand:.3f}")
    assert f"(−{start - by_hand:.3f})" in page.inner_text("#weight-loss-first")
    page.click("#play")
    page.wait_for_function(f"Number(document.getElementById('weight-loss').textContent) < {by_hand - 0.1}")
    page.click("#play")
    assert page.is_visible("#weight-loss") and shown() == mean_loss_text(page)
    page.click("#reset")
    load(page, "가나다라마바사아자차카타")  # 가장 큰 표에서도 상자를 넘지 않는다
    open_page(page, 6)
    assert page.is_visible("#weight-loss")
    assert page.evaluate("[...document.querySelectorAll('.box')].every(e => e.scrollWidth <= e.clientWidth + 1)")
    load(page, "나는 나비 나무")


def mean_loss_text(page):
    """아래 상태 줄에 적힌 평균 손실"""
    return float(page.inner_text("#status").split("평균 손실 ")[1])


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

    open_page(page, 1)
    page.focus("#text-input")
    page.keyboard.press("Space")
    page.keyboard.press("r")
    assert page.locator(".stage.now").count() == 0  # 글을 쓰는 동안 단축키는 듣지 않는다
    page.fill("#text-input", "나는 나비 나무")
    page.locator("#text-input").blur()


def check_play(page):
    def first_sample():
        show_tool(page, "#generate")
        page.click("#generate")
        return next(line for line in reversed(log_lines(page)) if line.startswith("학습 전"))

    old_sample = first_sample()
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
        samples.add(first_sample())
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

    open_page(page, 7)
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
    open_page(page, 6)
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
    open_page(page, 6)
    page.focus('#weights td[data-r="0"][data-c="1"]')
    page.keyboard.press("ArrowUp")
    assert weights(page)[1] == big
    set_range(page, "#lr", 0)
    page.click("#reset")


def check_lr_warning(page):
    show_tool(page, "#lr")
    set_range(page, "#lr", 0.9)  # 학습률 7.9부터 손실이 튀는 글이 있다
    assert page.is_visible("#lr-warning")
    set_range(page, "#lr", 0)


def check_focus(page):
    open_page(page, 1)
    page.locator("details.real-llm summary").first.click()
    page.keyboard.press("Space")
    assert page.locator(".stage.now").count() == 1
    open_page(page, 1)
    page.locator("details.real-llm summary").first.click()
    open_page(page, 7)
    page.focus("#speed")
    page.select_option("#speed", "10")
    page.keyboard.press("p")
    assert playing(page)
    page.keyboard.press("p")
    open_page(page, 1)
    page.focus("#text-input")
    page.keyboard.press("Enter")
    page.keyboard.press("Space")
    assert page.input_value("#text-input") == "나는 나비 나무"
    assert page.locator(".stage.now").count() == 1
    page.keyboard.down("Space")
    page.wait_for_timeout(200)
    place = page.evaluate("document.getElementById('viewer').scrollTop")
    for _ in range(4):
        page.keyboard.down("Space")  # 누르고 있는 반복 입력
    page.keyboard.up("Space")
    page.wait_for_timeout(300)
    assert page.evaluate("document.getElementById('viewer').scrollTop") == place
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
    show_tool(page, "#generate")
    page.select_option("#start", "4")
    page.click("#generate")
    echo, before, after, reason = log_lines(page)[-4:]
    assert echo == "$ write 무" and before.split() == ["학습", "전", "무"] and after.split() == ["지금", "무"]
    assert "본 적이 없어" in reason
    page.select_option("#start", "0")
    page.click("#generate")
    assert log_lines(page)[-2].split(maxsplit=1)[1].startswith("나")


def check_written(page):
    """[이어 쓰기]로 쓴 글이 1-7의 창에 최근 것부터 쌓인다. 기록에 적힌 글과 같다."""
    page.click("#reset")
    open_page(page, 7)
    rows = page.locator("#written .line")
    assert rows.count() == 0 and "[이어 쓰기]" in page.inner_text("#written")
    page.select_option("#start", "0")
    page.click("#generate")
    first = rows.first.inner_text()
    assert first.startswith("수정 0회") and first.endswith(log_lines(page)[-2].split(maxsplit=1)[1])
    command(page, "train 50")
    page.wait_for_function("document.getElementById('count').textContent === '50'")
    leave_command(page)
    page.click("#generate")
    assert rows.count() == 2 and rows.first.inner_text().startswith("수정 50회") and rows.last.inner_text() == first
    assert page.locator("#written").evaluate("""e => {
        const [a, b] = [e.getBoundingClientRect(), document.getElementById('viewer').getBoundingClientRect()];
        return a.top >= b.top && a.bottom <= b.bottom + 1;
    }""")  # 누르면 창이 화면 안에 보인다
    for _ in range(6):
        page.click("#generate")
    assert rows.count() == 5  # 최근 다섯 개만 남긴다
    page.click("#reset")
    assert rows.count() == 0


def check_explanations(page):
    assert page.locator("#ch1 details.real-llm").count() == 9
    assert page.locator("details.real-llm:not([open])").count() == 0
    assert page.locator("#ch1 math.formula").count() == 5
    text = pages_text(page, expert_text)
    assert all(term in text for term in TERMS)
    assert "벌점" not in text


def open_full(page):
    """새로 열고 "실제 LLM에서는"을 모두 펼친다. 글과 폭을 보는 시험이 접힌 글까지 살피게 한다."""
    page.goto(PAGE.as_uri())
    page.wait_for_selector("#weights td", state="attached")
    page.evaluate("document.querySelectorAll('details.real-llm').forEach(el => { el.open = true; })")


def check_one_view(page):
    """보기 모드는 하나다. 처음부터 수식이 보이고, "실제 LLM에서는"은 접혀 있어 누르면 펼쳐진다."""
    page.reload()
    page.wait_for_selector("#weights td", state="attached")
    assert page.locator(".view-mode, #mode-easy, #mode-full").count() == 0
    assert "다음 글자 맞히기" in page.inner_text(".intro")
    text = pages_text(page, lambda page: page.inner_text("body"))
    assert all(term in text for term in TERMS)
    assert "쉬운 보기" not in text and "수식까지 보기" not in text
    for key in "1234":
        page.keyboard.press(key)
        if key != "1":
            open_page(page, 2, int(key))
            assert page.locator("math.formula:visible").count() > 0, key
        for width in (1280, 900):
            page.set_viewport_size({"width": width, "height": 900})
            assert page.evaluate(
                "document.documentElement.scrollWidth <= innerWidth && "
                "[...document.querySelectorAll('.box, .strip span')].every(e => e.scrollWidth <= e.clientWidth + 1)"
            ), (key, width)
    page.set_viewport_size({"width": 1280, "height": 900})
    page.keyboard.press("1")
    shown = 0
    for number in range(1, 8):
        open_page(page, number)
        shown += page.locator("#ch1 math.formula:visible").count()
    assert shown == 5
    assert page.locator("details.real-llm[open]").count() == 0
    page.click("#ch1 .real-llm:visible summary")
    assert page.locator("details.real-llm[open]").count() == 1
    assert page.locator("details.real-llm[open] p").first.is_visible()
    open_full(page)  # 다음 시험은 다시 모두 펼친 상태에서 돈다


def check_story(page):
    """일상어 해설의 숫자는 카드에 보이는 숫자와 같다."""
    page.click("#reset")
    assert "[Space]" in told(page)
    story = {}
    for i in range(4):
        lines = len(log_lines(page))
        page.keyboard.press("Space")
        story[i] = told(page)
        assert len(log_lines(page)) == lines + 2 and log_lines(page)[-2] == "$ step"
    answer = page.inner_text("#card-probs .ok").split()[-1]
    assert '"나" 다음' in story[0] and answer in story[0]
    assert answer in story[1] and page.inner_text("#pair-loss") + "점" in story[1]
    assert "올리고" in story[2] and "기울기" in story[2]
    before, after = re.search(r"([\d.]+)% → ([\d.]+)%", story[3]).groups()
    assert before + "%" == answer and float(after) > float(before)
    show_tool(page, "#speed")
    page.select_option("#speed", "60")
    page.keyboard.press("p")
    lines = len(log_lines(page))
    page.wait_for_timeout(800)
    assert len(log_lines(page)) == lines  # 재생하는 동안에는 줄이 쌓이지 않는다
    page.keyboard.press("p")
    assert f"{count(page)}번" in told(page)
    assert page.inner_text("#mean-loss") + "점이 됐어요" in told(page)
    # 잘 맞히는 글자에는 "낮아서"라고 하지 않는다
    assert "낮아서" not in page.evaluate("story.loss(0.9, 0.105)")
    assert "내려갔어요" in page.evaluate("story.fixed(0.9, 0.1)")
    page.click("#reset")


def check_train(page):
    """횟수를 정한 학습은 딱 그만큼 돌고, 도중에 멈추면 그 자리에서 선다."""
    page.click("#reset")
    show_tool(page, "#train")
    page.click("#train")
    page.wait_for_function("!document.getElementById('status').textContent.includes('재생 중')")
    assert count(page) == 50
    lines = log_lines(page)[-6:]
    assert lines[0] == "$ train 50" and [line.split("회")[0] for line in lines[1:5]] == ["10", "20", "30", "40"]
    assert "50번 고쳐서" in lines[5] and page.inner_text("#mean-loss") + "점이 됐어요" in lines[5]
    command(page, "train 1000")
    page.wait_for_timeout(300)
    command(page, "stop")
    stopped = count(page)
    page.wait_for_timeout(300)
    assert 50 < count(page) == stopped < 1050
    assert "번 고쳐서" not in told(page) and f"{stopped}번" in told(page)
    command(page, "train 3")
    page.wait_for_function(f"document.getElementById('count').textContent === '{stopped + 3}'")
    leave_command(page)
    page.click("#reset")


def check_commands(page):
    """입력줄의 명령이 단추와 같은 일을 하고, 틀린 명령은 아무것도 바꾸지 않는다."""
    command(page, "처음")
    command(page, "다음")
    assert page.locator("#ch1 .stage.now").count() == 1 and log_lines(page)[-2] == "$ 다음"
    command(page, "lr 0.5")
    assert page.inner_text("#lr-value") == "0.500"
    before, grad = weights(page), page.inner_text("#card-grad .ok")
    for _ in range(3):
        command(page, "step")
    assert abs(weights(page)[1] - before[1] - 0.5 * -float(grad.split()[1].replace("−", "-"))) < 0.001
    command(page, "lr 500")
    assert page.inner_text("#lr-value") == "0.500" and "0.01~100" in told(page)
    command(page, "play")
    assert playing(page)
    command(page, "play")
    assert playing(page) and "이미" in told(page)
    command(page, "멈춤")
    assert not playing(page)
    command(page, "stop")
    assert "재생하고 있지 않아요" in told(page)
    command(page, "write 비")
    assert log_lines(page)[-3].startswith("학습 전  비") and page.input_value("#start") == "3"
    command(page, "write ␣")
    assert page.input_value("#start") == "2"
    command(page, "write 힣")
    assert "없는 글자" in told(page) and page.input_value("#start") == "2"
    command(page, "글 바나나")
    assert len(weights(page)) == 4 and page.input_value("#text-input") == "바나나"
    command(page, "text 가가가")
    assert len(weights(page)) == 4 and "1종" in told(page)
    command(page, "text 나는 나비 나무")
    done = count(page)
    for wrong in ("train", "train 0", "train 1.5", "lr -1", "go 9", "안녕", "step 3"):
        command(page, wrong)
        assert count(page) == done and page.is_visible("#ch1") and not playing(page), wrong
        assert page.locator("#log > div").last.get_attribute("class") == "warn", wrong
    lines = len(log_lines(page))
    command(page, "   ")
    assert len(log_lines(page)) == lines
    command(page, "<b>굵게</b>")
    assert page.locator("#log b").count() == 0 and "<b>굵게</b>" in told(page)
    command(page, "help")
    assert "train 50" in told(page) and "학습률 0.5" in told(page)

    # 입력줄에서는 단축키가 듣지 않고, 화살표로 전에 쓴 명령을 부른다.
    page.fill("#cmd", "")
    page.keyboard.press("Space")
    page.keyboard.press("2")
    assert page.is_visible("#ch1") and page.locator("#ch1 .stage.now").count() == 0
    page.fill("#cmd", "")
    page.keyboard.press("ArrowUp")
    page.keyboard.press("ArrowUp")
    assert page.input_value("#cmd") == "<b>굵게</b>"
    # 한글을 조합하는 중의 Enter는 명령이 아니다.
    page.fill("#cmd", "go 2")
    page.eval_on_selector("#cmd", "e => e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))")
    assert page.is_visible("#ch1") and page.input_value("#cmd") == "go 2"
    page.keyboard.press("Enter")
    assert page.is_visible("#ch2")
    command(page, "단계 4")
    for name in ("train 5", "lr 1", "write"):
        command(page, name)
        assert "4단계에서는" in told(page)
    command(page, "go 1")
    command(page, "clear")
    assert log_lines(page) == []
    leave_command(page)
    page.keyboard.press("Space")
    assert page.locator("#ch1 .stage.now").count() == 1
    set_range(page, "#lr", 0)
    page.click("#reset")


def check_log(page):
    """기록은 200줄까지만 남고, 최신 줄을 따라가되 위로 올려 읽는 중에는 끌어내리지 않는다."""
    gap = "(e => e.scrollHeight - e.scrollTop - e.clientHeight)(document.getElementById('log'))"
    for _ in range(110):
        page.keyboard.press("Space")
    assert len(log_lines(page)) == 200
    for key in "23451":  # 단계마다 조작 높이가 달라도 최신 줄이 보인다
        page.keyboard.press(key)
        page.wait_for_timeout(100)
        assert page.evaluate(gap) < 24, key
    for width, height in ((900, 900), (1920, 700), (1100, 1300), (1280, 900)):  # 창 크기를 바꿔도 마찬가지다
        page.set_viewport_size({"width": width, "height": height})
        page.wait_for_timeout(100)
        assert page.evaluate(gap) < 24, (width, height)
    command(page, "clear")
    leave_command(page)
    for _ in range(30):
        page.keyboard.press("Space")
    page.evaluate("document.getElementById('log').scrollTop = 0")
    page.wait_for_timeout(100)
    page.keyboard.press("Space")
    assert page.evaluate("document.getElementById('log').scrollTop") == 0
    page.evaluate("document.getElementById('log').scrollTop = 1e6")
    page.wait_for_timeout(100)
    page.click("#reset")


def check_course_menu(page):
    """큰 메뉴를 접고 펴도 열린 단계는 그대로다."""
    assert page.inner_text(".course > summary") == "01_언어모델"
    page.keyboard.press("2")
    page.click(".course > summary")
    assert page.locator(".course button:visible").count() == 0 and page.is_visible("#ch2")
    page.click(".course > summary")
    assert page.locator(".course [data-chapter]:visible").count() == 5
    assert page.locator(".course .pages:visible").count() == 1  # 지금 단계의 작은 메뉴만 펼쳐진다
    assert page.get_attribute("#tabs [data-chapter] >> nth=1", "aria-pressed") == "true"
    page.keyboard.press("1")


def check_live_text(page):
    """글을 바꾸거나, 다음 글자 쌍으로 넘기거나, 학습하면 설명 속 예시도 상자와 같은 글자와 숫자로 바뀐다."""
    def follow():
        open_page(page, 2)
        cards = [line.split() for line in page.locator("#card-probs > div").all_inner_texts()]
        rows = [[cell.inner_text() for cell in row.locator("th, td").all()] for row in page.locator("#softmax-example tr").all()]
        assert [[r[0], r[1], r[3]] for r in rows[1:-1]] == [[c[0], c[1], c[-1]] for c in cards]
        total = float(rows[-1][2])
        assert abs(sum(float(r[2]) for r in rows[1:-1]) - total) < 0.1 and f"({rows[-1][2]})" in page.inner_text("#ch1")
        letter, *_, chance = page.inner_text("#card-probs .ok").split()
        open_page(page, 3)
        text, loss = page.inner_text("#ch1"), page.inner_text("#pair-loss")
        assert f'정답 "{letter}"에 {chance}' in text
        before, after = re.search(r"\(([\d.]+) → ([\d.]+)\)", text).groups()
        assert float(after) < float(before) and abs(float(before) - float(loss)) < 0.001
        assert page.locator("#loss-table .ok").all_inner_texts() == [f"지금 {chance}", loss]
        open_page(page, 4)
        text = page.inner_text("#ch1")
        left, right = page.text_content("#grad-numbers math").split("=")
        assert f"{left.replace('−', ' − ')} = {right}입니다" in text and f"({right})" in text
        assert f'정답 토큰 "{letter}"' in text and f"({before} → {after})" in text
        other = re.search(r'오답 토큰 "(.)": .*? ([\d.]+) − 0 = ([\d.]+)입니다', text)
        assert other[2] == other[3] and f'정답이 아닌 "{other[1]}": {other[2]} − 0' in text
        return letter, chance

    load(page, "비 오면 우산 눈 오면 장갑")
    first = follow()
    page.keyboard.press("Space")
    page.keyboard.press("Space")
    assert follow() != first  # 다음 글자 쌍의 숫자로 바뀐다
    open_page(page, 7)
    assert '"␣" 다음은' in page.inner_text(".bridge:visible")
    page.click("#reset")
    command(page, "train 50")
    page.wait_for_function("document.getElementById('count').textContent === '50'")
    leave_command(page)
    follow()
    show_tool(page, "#text-input")
    load(page, "가나다")  # 앞 글자만 알면 답이 정해지는 글
    follow()
    open_page(page, 7)
    assert "지금 글은 앞 글자 하나만 봐도" in page.inner_text(".bridge:visible")
    load(page, "나는 나비 나무")


def check_glossary(page):
    """99_용어 사전은 메뉴나 go 99로 열리는 표다. 계산이 없으므로 단축키와 학습 명령은 아무것도 바꾸지 않는다."""
    assert page.locator(".side details:not(.course)").count() == 0  # 메뉴 아래의 접는 목록은 없앴다
    button = "#tabs button:has-text('99_용어 사전')"
    page.click(button)
    assert page.locator(".chapter:visible").count() == 1 and page.is_visible("table.glossary")
    assert page.locator("#tabs button[aria-pressed='true']:visible").all_inner_texts() == ["99_용어 사전"]
    assert page.locator(".glossary tbody tr:visible").count() == 19
    assert all(text.strip() for text in page.locator(".glossary tbody th, .glossary tbody td").all_inner_texts())
    assert log_lines(page)[-1] == "$ go 99  # 용어 사전"
    assert page.locator(".guide:visible").count() == 1 and not page.is_visible("#text-input")
    for width in (1280, 900):
        page.set_viewport_size({"width": width, "height": 900})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
        assert page.eval_on_selector("#viewer", "e => e.scrollWidth <= e.clientWidth"), width
        assert page.is_visible(button)
    page.set_viewport_size({"width": 1280, "height": 900})
    before = log_lines(page)
    for key in ("Space", "p", "r"):
        page.keyboard.press(key)
    assert log_lines(page) == before
    for line in ("step", "train 50", "play", "stop", "lr 0.5", "write 나", "reset", "save", "open"):
        command(page, line)
        assert "용어 사전" in log_lines(page)[-1], line
    command(page, "go 1")
    assert page.is_visible("#ch1") and not page.is_visible("table.glossary")
    command(page, "go 99")
    assert page.is_visible("table.glossary")
    leave_command(page)
    page.keyboard.press("1")
    assert page.is_visible("#ch1")


def check_pages(page):
    """1단계는 한 번에 주제 하나만 보이고, 메뉴·다음 단추·Space·명령이 같은 화면으로 데려간다."""
    page.click("#reset")
    start = weights(page)
    for number in range(1, 8):
        open_page(page, number)
        assert page.locator("#ch1 .question:visible").count() == 1
        assert page.locator(OPEN_PAGE).inner_text().startswith(f"1-{number} ")
        for width in (1920, 1280, 900):
            page.set_viewport_size({"width": width, "height": 900})
            assert page.evaluate(
                "document.documentElement.scrollWidth <= innerWidth && "
                "[...document.querySelectorAll('.box, .side, .viewer, .controls')].every(e => e.scrollWidth <= e.clientWidth + 1)"
            ), (number, width)
        page.set_viewport_size({"width": 1280, "height": 900})
    assert weights(page) == start and count(page) == 0  # 둘러보기만 해서는 가중치가 바뀌지 않는다

    # 토큰 화면의 숫자
    page.click("#reset")
    open_page(page, 1)
    assert page.locator("#token-ids small").all_inner_texts() == ["0", "1", "2", "0", "3", "2", "0", "4"]
    assert "8개" in page.inner_text("#token-count") and "5종" in page.inner_text("#token-count")
    assert page.locator("#token-pairs .to").count() == 7

    # 다음 단추로 끝까지 간다. 수정은 직접 눌러야 고쳐진다.
    for number in range(2, 6):
        page.click("#ch1 .turn:visible")
        assert page.locator(OPEN_PAGE).inner_text().startswith(f"1-{number} ")
        assert page.locator("#ch1 .stage.now").count() == 1
    p = page.inner_text("#card-probs .ok").split()[-1]
    assert p in page.text_content("#probs-example") and p in page.text_content("#loss-example")
    assert page.text_content("#pair-loss") in page.text_content("#loss-example")
    assert count(page) == 0 and "아직 고치지 않았습니다" in page.inner_text("#fix-example")
    planned = page.inner_text("#fix-example").split("≈ ")[1].split(". ")[0]
    page.click("#fix-now")
    assert count(page) == 1 and page.is_visible("#fix-example")
    assert page.inner_text("#fix-example").split("≈ ")[1].split(". ")[0] == planned
    assert abs(weights(page)[1] - float(planned.replace("−", "-"))) < 0.001
    open_page(page, 2)  # 고친 뒤 돌아봐도 방금 한 계산이 그대로 보인다
    assert page.inner_text("#card-probs .ok").split()[-1] == p
    open_page(page, 5)
    page.click("#fix-now")
    assert "1-2" in page.locator(OPEN_PAGE).inner_text()
    assert "글자 쌍 2/7" in page.inner_text("#mode")

    page.click("#reset")
    open_page(page, 2)
    command(page, "train 50")  # 다른 화면에서 명령으로 학습하면 1-7로 옮겨 간다
    leave_command(page)
    assert "1-7" in page.locator(OPEN_PAGE).inner_text()
    open_page(page, 6)  # 학습하는 동안 가중치 표를 볼 수 있다
    page.wait_for_function("document.getElementById('count').textContent === '50'")
    assert page.is_visible("#weight-slider")
    open_page(page, 4)
    assert not page.is_visible("#weight-slider")
    command(page, "go 1-3")
    assert "1-3" in page.locator(OPEN_PAGE).inner_text()
    command(page, "go 1-9")
    assert "1-7까지" in told(page)
    command(page, "go 4-6")
    assert page.is_visible("#ch1") and "4-5까지" in told(page)
    leave_command(page)
    page.click("#reset")
    open_page(page, 1)


def check_about(page):
    """좌측 위의 그림과 이름을 누르면 소개 창이 뜬다."""
    page.click("#about-open")
    assert page.is_visible("#about") and "제작자" in page.inner_text("#about")
    assert page.get_attribute("#about a", "href") == "https://wsshin.vercel.app/"
    page.keyboard.press("2")
    assert page.is_visible("#ch1")  # 소개 창 뒤에서 단축키가 듣지 않는다
    page.keyboard.press("Escape")
    assert not page.is_visible("#about")
    for close in (".about-x", ".about-ok"):
        page.click("#about-open")
        page.click(close)
        assert not page.is_visible("#about")
    page.click("#about-open")
    page.mouse.click(5, 5)
    assert not page.is_visible("#about")


def check_side_panel(page):
    """우측에는 지금 화면에 맞는 안내와 조작만 있고, 안내·다음 단추·기록은 자리를 지킨다."""
    tools = ["#text-input", "#lr", "#weight-slider", "#train", "#speed", "#generate"]
    where = {1: ["#text-input"], 5: ["#lr"], 6: ["#weight-slider"], 7: ["#lr", "#train", "#speed", "#generate"]}
    places, seen = set(), set()
    top = "e => Math.round(e.getBoundingClientRect().top)"
    for number in range(1, 8):
        command(page, f"go 1-{number}")
        assert [t for t in tools if page.is_visible(t)] == where.get(number, []), number
        assert page.locator(".guide:visible").count() == 1
        seen.add(page.inner_text(".guide:visible"))
        places.add((page.eval_on_selector("#step", top), page.eval_on_selector("#log", top)))
    for number in range(1, 8):
        command(page, f"go 5-{number}")
        assert page.locator(".guide:visible").count() == 1 and page.is_visible("#w-side")
        seen.add(page.inner_text(".guide:visible"))
        places.add((page.eval_on_selector("#w-next", top), page.eval_on_selector("#log", top)))
    assert log_lines(page)[-2:] == ["$ go 5-6  # 어텐션", "$ go 5-7  # 완성"]  # 화면 이동은 한 줄로 남는다
    for stage, p in ((2, "n"), (3, "a")):
        tools = ["#text-input", f"#{p}-lr", f"#{p}-train", f"#{p}-speed", f"#{p}-generate"]
        where = {1: tools[:1], 6: tools[1:2], 7: tools[1:4], 8: tools[1:]}
        for number in range(1, 9):
            command(page, f"go {stage}-{number}")
            assert [t for t in tools if page.is_visible(t)] == where.get(number, []), (stage, number)
            assert page.locator(".guide:visible").count() == 1
            seen.add(page.inner_text(".guide:visible"))
            places.add((page.eval_on_selector(f"#{p}-step", top), page.eval_on_selector("#log", top)))
    tools = ["#text-input", "#d-examples", "#d-inputs", "#d-descend", "#d-verify"]
    where = {2: tools[1:3], 3: tools[1:3], 4: tools[1:4], 5: ["#text-input", "#d-verify"]}
    for number in range(1, 6):
        command(page, f"go 4-{number}")
        assert [t for t in tools if page.is_visible(t)] == where.get(number, []), number
        assert page.locator(".guide:visible").count() == 1
        seen.add(page.inner_text(".guide:visible"))
        # 예제마다 슬라이더 수가 달라 기록 칸은 밀릴 수 있다. 버튼 자리만 확인한다.
        places.add((page.eval_on_selector("#d-step", top), max(log for _, log in places)))
    assert len(seen) >= 33 and len(places) == 1, (len(seen), places)
    command(page, "go 1-1")
    leave_command(page)
    page.click("#reset")


CHECKS = (check_side_panel, check_pages, check_about, check_train, check_commands, check_log, check_course_menu, check_glossary, check_live_text, check_one_view, check_story, check_page, check_text, check_hand, check_loss_beside_table, check_steps, check_play, check_bad_text_while_playing,
          check_hand_drag, check_large_weight_arrow, check_lr_warning, check_focus,
          check_single_loop, check_write, check_written, check_explanations)


def take_shots(page, folder):
    page.set_viewport_size({"width": 1280, "height": 1900})  # 칸 안쪽이 잘리지 않게 창을 높인다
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
        page = browser.new_page(viewport={"width": 1280, "height": 900}, locale="ko-KR")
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
