"""2~4단계 화면을 실제 브라우저로 확인한다.

사용법: python tests/ui_stages.py [스크린샷을 둘 폴더]
"""
import math
import re

from ui_check import expert_text, load, log_lines, open_page, run, set_range, told

EASY = "나는 나비 나무"
HARD = "비 오면 우산 눈 오면 장갑"
LONGEST = "가나다라마바사아자차카타" * 5


def number(page, selector):
    return float(page.inner_text(selector))


def fits(page):
    return page.evaluate(
        "document.documentElement.scrollWidth <= innerWidth && "
        "[...document.querySelectorAll('.box, .strip span, .side, .viewer, .controls, .log')].every(e => e.scrollWidth <= e.clientWidth + 1)")


STAGE = {"n": 2, "a": 3}
PAGE_OF = {"n": [2, 3, 4, 4, 5, 6], "a": [2, 3, 4, 5, 6, 6]}  # 카드마다 놓인 작은 화면의 번호


def opened(page):
    """열려 있는 작은 화면의 이름. 예: 2-3 은닉층"""
    return page.inner_text("#tabs .pages button[aria-pressed=true]:visible")


def play(page, p, ms):
    if not page.is_visible(f"#{p}-speed"):
        open_page(page, 8, STAGE[p])
    page.select_option(f"#{p}-speed", "60")
    page.click(f"#{p}-play")
    page.wait_for_timeout(ms)
    page.click(f"#{p}-play")


def check_tabs(page):
    page.keyboard.press("p")
    assert page.get_attribute("#play", "aria-pressed") == "true"
    page.keyboard.press("2")
    assert page.is_visible("#ch2") and not page.is_visible("#ch1")
    assert page.locator(".chapter:visible").count() == 1
    page.keyboard.press("Space")
    assert page.locator("#ch2 .stage.now").count() == 1
    page.keyboard.press("1")
    assert page.get_attribute("#play", "aria-pressed") == "false"  # 탭을 바꾸면 재생이 멈춘다
    assert page.locator("#ch1 .stage.now").count() == 0  # 단축키는 보이는 탭에만 듣는다
    open_page(page, 1)
    page.focus("#text-input")
    page.keyboard.press("3")
    assert page.is_visible("#ch1")
    page.fill("#text-input", EASY)
    page.click("#tabs [data-chapter] >> nth=2")
    assert page.is_visible("#ch3")
    page.keyboard.press("r")


def steps(page, p, chapter):
    load(page, EASY)
    start = page.inner_text(f"#{p}-mean-loss")
    for i in range(5):
        page.keyboard.press("Space")
        assert page.locator(f"{chapter} .stage.now:visible").count() == 1
        assert page.locator(f"{chapter} .stage.todo").count() == 5 - i
        assert opened(page).startswith(f"{STAGE[p]}-{PAGE_OF[p][i]} "), (i, opened(page))
    assert page.inner_text(f"#{p}-mean-loss") == start and page.inner_text(f"#{p}-count") == "0"
    before = number(page, f"#{p}-pos-loss")
    page.keyboard.press("Space")
    assert page.inner_text(f"#{p}-count") == "1"
    line = page.inner_text(f"#{p}-fix").split("이 위치의 손실")[1].splitlines()[0]
    shown, after = [float(v) for v in line.split("→")]
    assert shown == before and after < before
    page.keyboard.press("Space")
    assert page.locator(f"{chapter} .stage.now:visible").count() == 1  # 다음 위치의 첫 카드
    assert "위치 5/7" in page.inner_text(f"#{p}-mode") and opened(page).startswith(f"{STAGE[p]}-2 ")
    page.keyboard.press("r")
    assert page.inner_text(f"#{p}-count") == "0"
    assert page.get_attribute(f"#{p}-curve", "data-points") == "1"


def check_mlp_steps(page):
    page.keyboard.press("2")
    steps(page, "n", "#ch2")


def check_stories(page):
    """2·3단계 해설의 숫자는 카드에 보이는 숫자와 같다."""
    load(page, EASY)
    for key, p, guess in (("2", "n", 2), ("3", "a", 3)):
        page.keyboard.press(key)
        lines = []
        for _ in range(6):
            page.keyboard.press("Space")
            lines.append(told(page))
        assert len(set(lines)) == 6 and not any("undefined" in t for t in lines)
        answer = page.inner_text(f"#{p}-probs .ok").split()[-1]
        assert answer in lines[guess]
        assert page.inner_text(f"#{p}-pos-loss") + "점" in lines[guess + 1]
        assert re.search(r"[\d.]+%", lines[5]).group() == answer
        if p == "a":
            assert page.inner_text("#a-ratios .ok").split()[-1] in lines[2]
            assert page.inner_text("#a-scores .ok").split()[-1] in lines[1]
        page.keyboard.press("r")


def check_loss_goes_down(page):
    """1단계에서 이어지는 글자의 점수를 올리거나 4단계에서 기울기 반대쪽으로 옮기면 손실이 줄어든다."""
    load(page, EASY)
    page.keyboard.press("1")
    start = number(page, "#mean-loss")
    open_page(page, 6)
    page.click('#weights td[data-r="0"][data-c="3"]')
    set_range(page, "#weight-slider", 1)
    assert number(page, "#mean-loss") < start
    page.keyboard.press("r")
    open_page(page, 4, 4)
    page.click("#d-examples button >> nth=0")
    losses = []
    for _ in range(4):
        page.click("#d-descend")
        losses.append(float(page.inner_text("#d-descend-note").split("에서 ")[1].split("로 바뀌")[0]))
    assert losses == sorted(losses, reverse=True) and losses[-1] < 0.1, losses
    page.keyboard.press("r")


def check_formula_order(page):
    """수식 아래의 숫자는 수식과 같은 순서로 놓인다. 1-4는 확률 − 목표 = 기울기, 수정은 새 값 ← 지금 값 − 학습률 × 기울기다."""
    load(page, EASY)
    num = r"(−?[\d.]+)"
    value = lambda s: float(s.replace("−", "-"))
    page.keyboard.press("1")
    open_page(page, 4)
    assert page.text_content("#ch1 .stage:visible math.formula").startswith("pc−yc=")
    p, y, g = map(value, re.fullmatch(rf"{num}−{num}={num}", page.text_content("#grad-numbers math")).groups())
    assert abs(p - y - g) < 0.002
    for key, box in (("1", "#fix-numbers"), ("2", "#n-fix-numbers"), ("3", "#a-fix-numbers")):
        page.keyboard.press(key)
        text = page.text_content(f"{box} math")
        new, old, lr, g = map(value, re.fullmatch(rf"{num}←{num}−{num}×\({num}\)", text).groups())
        assert abs(new - (old - lr * g)) < 0.005, (key, text)
    page.keyboard.press("r")


def check_guides(page):
    """핵심 질문, 다음 단계 단추, 글쓰기 안내, 범례."""
    load(page, EASY)
    page.keyboard.press("1")
    for chapter, prefix in ((1, ""), (2, "n-"), (3, "a-")):
        assert page.locator(f"#ch{chapter} .question:visible").count() == 1
        open_page(page, 2, chapter)
        assert page.locator(f"#ch{chapter} .legend:visible").count() == (1 if chapter == 1 else 2)
        open_page(page, 7 if chapter == 1 else 8, chapter)
        assert page.is_visible(f"#{prefix}write-note")
        page.keyboard.press("p")
        page.wait_for_timeout(400)
        page.keyboard.press("p")
        assert not page.is_visible(f"#{prefix}write-note")
        page.keyboard.press("r")
        assert page.is_visible(f"#{prefix}write-note")
        page.click(f"#{prefix}train")
        page.wait_for_function(f"document.getElementById('{prefix}count').textContent === '50'")
        assert "50번 고쳐서" in told(page)
        page.keyboard.press("r")
        page.click(f"#ch{chapter} .go")
        assert page.is_visible(f"#ch{chapter + 1}") and not page.is_visible(f"#ch{chapter}")
        assert page.get_attribute(f"#tabs [data-chapter] >> nth={chapter}", "aria-pressed") == "true"
        assert page.evaluate("document.getElementById('viewer').scrollTop") == 0  # 새 단계는 맨 위부터 보인다
    open_page(page, 1, 4)
    assert page.locator("#ch4 .question:visible, #ch4 .analogy:visible").count() == 2
    open_page(page, 5, 4)
    page.click("#ch4 .go")
    assert page.is_visible("#ch5") and not page.is_visible("#ch4")


def check_mlp_learns(page):
    page.keyboard.press("2")
    load(page, EASY)
    play(page, "n", 5000)
    assert number(page, "#n-mean-loss") < 0.2
    assert int(page.get_attribute("#n-curve", "data-points")) > 100
    page.select_option("#n-start", "0")
    page.click("#n-generate")
    assert log_lines(page)[-2].startswith("지금     나")
    assert "본 적이 없어" in told(page)
    assert "무" in page.inner_text("#n-plane-note")
    assert "그 아래로 내려갑니다" in page.inner_text("#n-loss-why")
    open_page(page, 1, 2)
    page.click("#ch2 .use-text")
    assert page.input_value("#text-input") == HARD
    assert "0.099" in page.inner_text("#n-loss-why") and "3글자의 한계" in page.text_content("#n-curve")


def check_mlp_drag(page):
    page.keyboard.press("2")
    load(page, EASY)
    open_page(page, 7, 2)
    # 글자가 겹칠 수 있어 언제나 맨 위에 그려지는 마지막 점(∅)을 끈다.
    letter = page.locator("#n-plane g[data-id='5'] circle")
    letter.scroll_into_view_if_needed()
    old, start = letter.bounding_box(), page.get_attribute("#n-curve", "data-last")
    x, y = old["x"] + old["width"] / 2, old["y"] + old["height"] / 2
    # 시작 자리는 무작위다. 가장자리로 끌면 놓은 뒤 축척이 바뀌므로 언제나 가운데 쪽으로 끈다.
    plane = page.locator("#n-plane svg").bounding_box()
    dx = 60 if x < plane["x"] + plane["width"] / 2 else -60
    dy = 40 if y < plane["y"] + plane["height"] / 2 else -40
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + dx, y + dy, steps=4)
    page.mouse.up()
    new = letter.bounding_box()
    assert abs(new["x"] - old["x"] - dx) < 3 and abs(new["y"] - old["y"] - dy) < 3, (old, new)
    assert page.get_attribute("#n-curve", "data-last") != start
    assert page.inner_text("#n-count") == "0"
    assert page.inner_text("#n-plane-loss") == page.text_content("#n-mean-loss") != page.inner_text("#n-plane-first")
    page.focus("#n-plane g[data-id='5']")
    page.keyboard.press("ArrowUp")
    page.keyboard.press("ArrowUp")  # 다시 그려도 초점이 남아 이어서 옮길 수 있다
    assert letter.bounding_box()["y"] < new["y"] - 10


def check_token_pick(page):
    """계산 화면에서 글자를 누르면 그 위치를 보던 화면까지 계산하고, 어텐션 표에서는 학습하는 동안에도 행이 바뀐다."""
    for p in ("n", "a"):
        open_page(page, 3, STAGE[p])
        page.click(f"#{p}-tokens button >> nth=7")
        assert "위치 7/7" in page.inner_text(f"#{p}-mode") and opened(page).startswith(f"{STAGE[p]}-3 ")
        assert page.locator(".stage.now:visible").count() == 1
        assert page.inner_text(f"#{p}-count") == "0"
    open_page(page, 7, 3)
    page.keyboard.press("p")
    page.click("#a-tokens button >> nth=2")
    assert "위치 2/7" in page.inner_text("#a-mode") and page.get_attribute("#a-table", "data-pos") == "1"
    assert page.get_attribute("#a-play", "aria-pressed") == "true" and opened(page).startswith("3-7 ")
    page.keyboard.press("p")
    page.keyboard.press("r")


def check_net_pages(page):
    """2·3단계는 한 번에 주제 하나만 보인다. 둘러보기만 해서는 파라미터가 바뀌지 않고, 수정은 직접 눌러야 한다."""
    for p, stage in STAGE.items():
        page.keyboard.press(str(stage))
        load(page, EASY)
        start = page.get_attribute(f"#{p}-curve", "data-last")
        for number in range(1, 9):
            open_page(page, number, stage)
            assert opened(page).startswith(f"{stage}-{number} ")
            assert page.locator(".question:visible").count() == 1 and page.locator("details.real-llm:visible").count() >= 1
            calculated = number in PAGE_OF[p][:-1]  # 고치는 카드는 직접 눌러야 계산된다
            assert page.locator(".stage.now:visible").count() == (1 if calculated else 0), number
            assert page.eval_on_selector("#viewer", "e => e.scrollTop") == 0
        assert page.get_attribute(f"#{p}-curve", "data-last") == start and page.inner_text(f"#{p}-count") == "0"

        # 다음 버튼으로 끝까지 간다.
        open_page(page, 1, stage)
        for number in range(2, 9):
            page.click(f"#ch{stage} .turn:visible")
            assert opened(page).startswith(f"{stage}-{number} ")
        open_page(page, 6, stage)
        assert "아직 고치지 않았습니다" in page.inner_text(f"#{p}-fix") and "숫자 고치기" in page.inner_text(f"#{p}-fix-now")
        planned = page.text_content(f"#{p}-fix-numbers math").split("←")[0]
        page.click(f"#{p}-fix-now")
        assert page.inner_text(f"#{p}-count") == "1" and opened(page).startswith(f"{stage}-6 ")
        assert page.text_content(f"#{p}-fix-numbers math").split("←")[0] == planned
        answer = page.text_content(f"#{p}-probs .ok")
        open_page(page, 4, stage)  # 고친 뒤 돌아봐도 방금 한 계산이 그대로 보인다
        assert page.text_content(f"#{p}-probs .ok") == answer
        open_page(page, 6, stage)
        page.click(f"#{p}-fix-now")
        assert opened(page).startswith(f"{stage}-2 ") and "위치 5/7" in page.inner_text(f"#{p}-mode")

        # 학습은 결과가 보이는 화면에서 한다. 바뀌는 모습을 보는 화면은 그대로 둔다.
        page.keyboard.press("p")
        assert opened(page).startswith(f"{stage}-8 ")
        open_page(page, 7, stage)
        assert page.get_attribute(f"#{p}-play", "aria-pressed") == "true"
        page.keyboard.press("p")
        page.click(f"#{p}-train")
        assert opened(page).startswith(f"{stage}-7 ")
        open_page(page, 3, stage)
        assert page.get_attribute(f"#{p}-play", "aria-pressed") == "false"

        # 쓴 글은 창에 쌓이고 [R]을 누르면 비워진다.
        open_page(page, 8, stage)
        page.click(f"#{p}-generate")
        line = page.text_content(f"#{p}-written .line span >> nth=1").split()
        assert ["지금", *line] in [text.split() for text in log_lines(page)], line
        page.keyboard.press("r")
        assert page.locator(f"#{p}-written .line").count() == 0 and opened(page).startswith(f"{stage}-8 ")


def close(a, b):
    return abs(a - b) < 1e-9


def check_net_numbers(page):
    """설명 속 표를 곱하고 더하면 엔진이 구한 값이 나온다. 글, 위치, 학습 정도가 달라도 그렇다."""
    values = lambda box: page.eval_on_selector_all(f"{box} [data-value]", "els => els.map(e => Number(e.dataset.value))")
    total = lambda box, kind="sum": float(page.get_attribute(f"{box} [data-{kind}]", f"data-{kind}"))
    for text in (EASY, HARD, "가나다", LONGEST):
        page.keyboard.press("2")
        load(page, text)
        for trained in (False, True):
            if trained:
                for p in ("n", "a"):
                    open_page(page, 7, STAGE[p])
                    page.click(f"#{p}-train")
                    page.wait_for_function(f"document.getElementById('{p}-count').textContent === '50'")
            for spot in (1, 2, len(text) - 1):
                open_page(page, 3, 2)
                page.click(f"#n-tokens button >> nth={spot}")
                assert close(sum(values("#n-neuron")), total("#n-neuron")), (text[:5], spot)
                assert close(math.tanh(total("#n-neuron")), total("#n-neuron", "result"))
                assert close(sum(values("#n-blame")), total("#n-blame", "result"))
                assert "undefined" not in page.text_content("#ch2") and "NaN" not in page.text_content("#ch2")
                open_page(page, 3, 3)
                page.click(f"#a-tokens button >> nth={spot}")
                assert close(sum(values("#a-match")), total("#a-match"))
                assert close(sum(values("#a-mix")), total("#a-mix"))
                shown = page.text_content("#a-match .ok").replace("−", "-")
                assert abs(float(shown) - float(page.text_content("#a-scores .ok").split()[-1].replace("−", "-"))) < 0.006
                assert "undefined" not in page.text_content("#ch3") and "NaN" not in page.text_content("#ch3")
        for p in ("n", "a"):
            count = int(page.text_content(f"#{p}-sizes .ok"))
            assert sum(values(f"#{p}-sizes")) == count and f"{count}개를" in page.text_content(f"#{p}-fix")
    load_home(page)


def load_home(page):
    page.keyboard.press("2")
    load(page, EASY)


def check_net_examples(page):
    """설명 속 예시는 불러온 글에서 고른다."""
    load_home(page)
    text = page.inner_text("#ch2")
    assert '"나" 다음에 올 수 있는 글자는 "는", "비", "무"입니다' in text and "125개" in text
    assert page.locator("#n-contexts .to").all_inner_texts() == ["는", "비", "무"]
    assert "하나로 정할 수 있습니다" in page.inner_text("#n-contexts-why")
    load(page, HARD)
    assert '"오면␣"인데' in page.inner_text("#n-contexts-why")
    load(page, "가나다")
    assert "앞 글자 하나만 봐도" in page.inner_text("#n-contexts-why")
    page.keyboard.press("3")
    open_page(page, 1, 3)
    assert "멀리 볼 필요가 없는" in page.inner_text("#a-far")
    load(page, HARD)
    assert '"비"(1번째)와 "눈"(9번째)' in page.inner_text("#a-far") and "구분하지 못합니다" in page.inner_text("#a-far")
    load(page, EASY)
    assert "신경망으로도 맞힐 수 있습니다" in page.inner_text("#a-far")


def check_attention_steps(page):
    page.keyboard.press("3")
    steps(page, "a", "#ch3")


def check_attention_learns(page):
    page.keyboard.press("3")
    load(page, EASY)
    page.click("#ch3 .use-text")
    for _ in range(3):  # 드물게 막히는 시작값이 있어 화면의 안내대로 다시 시작한다
        play(page, "a", 7000)
        if number(page, "#a-mean-loss") < 0.09:
            break
        page.keyboard.press("r")
    assert number(page, "#a-mean-loss") < 0.09
    assert number(page, "#a-without") > 0.3
    assert "실제로 쓰고 있다" in page.inner_text("#a-loss-why")
    open_page(page, 7, 3)
    page.click("#a-tokens button >> nth=7")
    row = [float(v) for v in page.get_attribute("#a-table", "data-row").split(",")]
    assert len(row) == 7 and abs(sum(row) - 1) < 1e-9
    page.focus("#a-table")
    page.keyboard.press("ArrowDown")
    assert page.get_attribute("#a-table", "data-pos") == "7"
    page.locator("#a-table").hover(position={"x": 60, "y": 60})
    assert "봅니다" in page.inner_text("#a-table-tip")
    page.locator("#a-table").click(position={"x": 60, "y": 60})
    assert page.get_attribute("#a-table", "data-pos") == "0"


def check_attention_example(page):
    """"무엇이 보이나요"의 예는 지금 글에서 고르고, 숫자는 표와 카드에 나온 값과 같다."""
    def follow(word, clue):
        """word번째 글자를 맞히는 예가 그 행을 골랐을 때의 표와 같은지 본다."""
        open_page(page, 7, 3)
        page.click(f"#a-tokens button >> nth={word - 1}")  # 맞힐 글자를 누르면 그 앞 행이 골라진다
        text = page.inner_text("#a-example")
        row = [float(v) for v in page.get_attribute("#a-table", "data-row").split(",")]
        top = row.index(max(row))
        assert f"({word}번째)를 맞힐 때" in text and f'"{clue[0]}"({clue[1]}번째)' in text
        assert f"({top + 1}번째)를 {max(row) * 100:.1f}%로 가장 많이 봅니다" in text
        chance = re.search(r"정답에 준 확률은 ([\d.]+%)", text)[1]
        assert page.inner_text("#a-probs .ok").split()[-1] == chance
        return text

    page.keyboard.press("3")
    load(page, HARD)
    text = follow(6, ("비", 1))
    assert '"우"(6번째)와 "장"(14번째)는 바로 앞 4글자가 똑같습니다' in text and '"눈"(9번째)' in text
    assert "아직 학습이 부족합니다" in text
    for _ in range(3):  # 드물게 막히는 시작값이 있다
        play(page, "a", 7000)
        if number(page, "#a-mean-loss") < 0.09:
            break
        page.keyboard.press("r")
    text = follow(6, ("비", 1))
    assert "아직 학습이 부족합니다" not in text and "몇 번째 글자인지만 알아도" in text
    load(page, EASY)
    text = follow(5, ("는", 2))
    assert "우산" not in page.inner_text("#ch3") and '"무"(8번째)' in text
    load(page, "가나가다")  # 한쪽은 글의 맨 앞이라 단서가 하나뿐이다
    follow(4, ("나", 2))
    load(page, "가가나")  # 글자가 두 종류면 찍어도 절반은 맞는다
    assert "아직 학습이 부족합니다" in follow(3, ("가", 1))
    load(page, "가나다")
    assert "지금 글자만 알아도" in page.inner_text("#a-example")
    load(page, EASY)


def check_layout(page):
    for text in (EASY, HARD, LONGEST):
        load(page, text)
        for key in "1234":
            page.keyboard.press(key)
            for width in (1920, 1280, 1100, 900):
                page.set_viewport_size({"width": width, "height": 900})
                assert fits(page), (text[:8], key, width)
        for width in (1280, 900):
            page.set_viewport_size({"width": width, "height": 900})
            for stage, pages in ((1, 7), (2, 8), (3, 8)):
                for number in range(1, pages + 1):
                    open_page(page, number, stage)
                    assert fits(page), (text[:8], width, stage, number)
    page.set_viewport_size({"width": 1280, "height": 900})


def check_step_and_card_together(page):
    """[Space]를 누르면 새 화면은 맨 위부터, 보던 화면이면 지금 계산한 카드가 보인다."""
    load(page, EASY)
    inside = """selector => { const r = document.querySelector(selector).getBoundingClientRect();
        return r.top >= 0 && r.bottom <= document.querySelector('footer').getBoundingClientRect().top + 1; }"""
    for key, p, cards in (("1", "", 4), ("2", "n-", 6), ("3", "a-", 6)):
        page.keyboard.press(key)
        page.keyboard.press("r")
        open_page(page, 1, int(key))
        for card in range(cards):
            before = opened(page)
            page.eval_on_selector("#viewer", "e => { e.scrollTop = e.scrollHeight; }")  # 끝까지 읽은 뒤 넘긴다
            page.keyboard.press("Space")
            page.wait_for_timeout(50)
            assert page.evaluate(inside, f"#{p}step"), (key, card)
            assert page.locator(f"#ch{key} .stage.now:visible").count() == 1, (key, card)
            if opened(page) != before:
                assert page.eval_on_selector("#viewer", "e => e.scrollTop") == 0, (key, card)
            else:
                assert page.evaluate(inside, f"#ch{key} .stage.now"), (key, card)
        page.keyboard.press("r")


def check_longest_stays_smooth(page):
    load(page, LONGEST)
    open_page(page, 7, 3)
    page.select_option("#a-speed", "60")
    page.click("#a-play")
    worst = page.evaluate("""() => new Promise(done => {
        const gaps = []; let last = performance.now();
        const loop = now => { gaps.push(now - last); last = now;
            gaps.length < 60 ? requestAnimationFrame(loop) : done(gaps.sort((a, b) => a - b)[54]); };
        requestAnimationFrame(loop);
    })""")
    page.click("#a-play")
    assert worst < 100, worst
    assert int(page.inner_text("#a-count")) > 20
    load(page, EASY)


def check_lr_blowup(page):
    for p in ("n", "a"):
        open_page(page, 8, STAGE[p])
        set_range(page, f"#{p}-lr", 1)
        assert page.is_visible(f"#{p}-lr-warning")
        play(page, p, 1500)
        assert "NaN" not in page.inner_text("body")
        set_range(page, f"#{p}-lr", -0.3)
        page.keyboard.press("r")


def check_blowup_is_undone(page):
    """발산하는 시작값(2099979)에서도 고치기 전으로 되돌리고 멈추며, 화면과 검산이 멀쩡하다."""
    load(page, EASY)
    open_page(page, 8, 3)
    page.evaluate("() => { crypto.getRandomValues = a => a.fill(2099979); }")
    page.keyboard.press("r")
    page.evaluate("() => { delete crypto.getRandomValues; }")
    set_range(page, "#a-lr", 1)
    page.select_option("#a-speed", "60")
    page.click("#a-play")
    page.wait_for_function("document.getElementById('a-problem').textContent.includes('계산을 멈췄습니다')")
    assert page.is_visible("#a-problem")
    assert page.get_attribute("#a-play", "aria-pressed") == "false"
    assert "계산을 멈췄습니다" in told(page)
    assert number(page, "#a-mean-loss") <= 1000
    assert not re.search(r"\de\+", page.text_content("#ch3"))
    for shown in range(2, 9):
        open_page(page, shown, 3)
        assert fits(page), shown
    open_page(page, 5, 4)
    page.click("#d-verify")
    assert page.locator("#d-report tr[data-gap]").count() == 3
    page.keyboard.press("3")
    set_range(page, "#a-lr", -0.3)
    page.keyboard.press("r")
    page.keyboard.press("4")
    assert "아직 검산하지" in page.inner_text("#d-report")  # 예전 검산 결과를 남기지 않는다


def check_table_matches_sentence(page):
    page.keyboard.press("3")
    for _ in range(5):
        page.keyboard.press("r")
        set_range(page, "#a-lr", 0.25)
        for _ in range(12):
            page.keyboard.press("Space")
        row = [float(v) for v in page.get_attribute("#a-table", "data-row").split(",")]
        assert f"({row.index(max(row)) + 1}번째)입니다" in page.inner_text("#a-top")
    set_range(page, "#a-lr", -0.3)
    page.keyboard.press("r")


def check_log_keeps_even_spacing(page):
    counts = page.evaluate("""() => {
        const log = createLog(60);
        for (let count = 0; count <= 1000; count++) log.push({ count });
        return log.list.map(p => p.count);
    }""")
    gaps = [b - a for a, b in zip(counts, counts[1:])]
    assert counts[0] == 0 and counts[-1] == 1000 and 30 <= len(counts) <= 61
    assert max(gaps) <= 32, gaps


def check_drag_survives_tab_change(page):
    open_page(page, 7, 2)
    letter = page.locator("#n-plane g[data-id='5'] circle")
    letter.scroll_into_view_if_needed()
    box = letter.bounding_box()
    x, y = box["x"] + 17, box["y"] + 17
    page.mouse.move(x, y)
    page.mouse.down()
    page.keyboard.press("1")
    page.mouse.move(x + 5, y + 5)
    page.mouse.up()
    page.keyboard.press("2")
    assert abs(letter.bounding_box()["x"] - box["x"]) < 1


def check_playground(page):
    status = lambda: page.inner_text("#status")
    for kind, ops in ((0, 3), (1, 7), (2, 8)):
        open_page(page, 2, 4)
        page.click(f"#d-examples button >> nth={kind}")
        page.keyboard.press("r")
        assert "순전파 0/" in status() and "아직 계산한 노드가 없습니다" in page.inner_text("#d-forward")
        for _ in range(ops):
            page.keyboard.press("Space")
        assert opened(page).startswith("4-2 ") and page.locator("#d-forward [data-value]").count() == ops
        assert page.locator("#d-graph [data-grad]").count() == 1  # 앞으로 다 가면 L의 기울기 1만 있다
        page.keyboard.press("Space")
        assert opened(page).startswith("4-3 ") and page.eval_on_selector("#viewer", "e => e.scrollTop") == 0
        for _ in range(ops - 1):
            page.keyboard.press("Space")
        # 표에 적은 기울기를 받는 칸별로 더하면 그래프의 기울기가 나온다.
        rows = page.eval_on_selector_all("#d-backward tr[data-to]", """els => els.map(e => [
            Number(e.dataset.to), e.dataset.back * e.dataset.slope, Number(e.querySelector('[data-value]').dataset.value)])""")
        graph = page.eval_on_selector_all("#d-graph g", "els => els.map(e => Number(e.dataset.grad))")
        assert all(a == b for _, a, b in rows)
        for to in {row[0] for row in rows}:
            assert close(sum(row[2] for row in rows if row[0] == to), graph[to])
        open_page(page, 4, 4)
        planned = page.eval_on_selector_all("#d-plan [data-value]", "els => els.map(e => Number(e.dataset.value))")
        shown = page.eval_on_selector_all("#d-graph g", "els => els.map(e => Number(e.dataset.grad))")
        rust = page.evaluate(
            """async ([kind, inputs]) => {
                const lm = await TinyLM.create(Uint8Array.from(atob(WASM_BASE64), c => c.charCodeAt(0)));
                return lm.graph(kind, inputs).map(n => n.grad);
            }""",
            [kind, page.eval_on_selector_all("#d-inputs input", "els => els.map(e => Number(e.value))")])
        assert len(shown) == len(rust) and all(abs(a - b) < 1e-12 for a, b in zip(shown, rust)), (shown, rust)
        page.click("#d-descend")
        before, after = page.inner_text("#d-descend-note").split("L이 ")[1].split("로 바뀌")[0].split("에서 ")
        assert float(after) < float(before)
        moved = page.eval_on_selector_all("#d-inputs output", "els => els.map(e => Number(e.textContent.replace('−', '-')))")
        assert all(any(abs(p - m) < 0.006 for m in moved) for p in planned), (planned, moved)
        assert "역전파 " + f"{ops}/{ops}" in status()  # 옮긴 뒤에도 새 기울기까지 채워 보여준다
    set_range(page, "#d-inputs input", 3)
    assert "+3.00" in page.inner_text("#d-inputs")
    page.keyboard.press("r")
    assert opened(page).startswith("4-2 ") and "순전파 0/8" in status()
    page.keyboard.press("p")
    page.wait_for_timeout(2100)
    assert "순전파 2/8" in status()
    open_page(page, 3, 4)  # 메뉴로 옮기면 재생을 멈추고 그 화면에 맞게 채운다
    assert page.get_attribute("#d-play", "aria-pressed") == "false" and "순전파 8/8 · 역전파 0/8" in status()
    page.click("#d-examples button >> nth=1")
    assert "순전파 7/7 · 역전파 0/7" in status()
    open_page(page, 4, 4)
    assert "역전파 7/7" in status() and "데이터이므로" in page.inner_text("#d-plan-note")
    open_page(page, 2, 4)
    assert "순전파 7/7 · 역전파 0/7" in status()
    open_page(page, 5, 4)
    page.keyboard.press("p")
    assert opened(page).startswith("4-2 ")
    page.keyboard.press("p")
    page.keyboard.press("r")


def check_autodiff_pages(page):
    """4단계도 한 번에 주제 하나만 보이고, 다음 버튼으로 끝까지 간다."""
    page.keyboard.press("4")
    for number in range(1, 6):
        open_page(page, number, 4)
        assert opened(page).startswith(f"4-{number} ")
        assert page.locator(".question:visible").count() == 1 and page.locator("details.real-llm:visible").count() >= 1
        assert page.eval_on_selector("#viewer", "e => e.scrollTop") == 0
        for width in (1280, 900):
            page.set_viewport_size({"width": width, "height": 900})
            for kind in range(3) if 2 <= number <= 4 else ():
                page.click(f"#d-examples button >> nth={kind}")
                assert fits(page), (number, width, kind)
            assert fits(page), (number, width)
        page.set_viewport_size({"width": 1280, "height": 900})
    open_page(page, 1, 4)
    params = int(page.inner_text('#ch4 [data-live="params"]').replace(",", ""))
    assert page.inner_text('#ch4 [data-live="tries"]').replace(",", "") == str(params + 1)
    for number in range(2, 6):
        page.click("#ch4 .turn:visible")
        assert opened(page).startswith(f"4-{number} ")
    page.click("#d-verify")
    assert page.inner_text("#d-report tr >> nth=3").split("\t")[1] == f"{params:,}개"


def check_verify(page):
    open_page(page, 5, 4)
    page.click("#d-verify")
    gaps = page.eval_on_selector_all("#d-report tr[data-gap]", "els => els.map(e => Number(e.dataset.gap))")
    assert len(gaps) == 3 and max(gaps) < 1e-9
    assert "같습니다" in page.inner_text("#d-report")
    load(page, LONGEST)
    page.click("#d-verify")
    assert "같습니다" in page.inner_text("#d-report")
    load(page, EASY)
    assert "아직 검산하지" in page.inner_text("#d-report")


def check_terms(page):
    for key in "1234":
        page.keyboard.press(key)
        text = page.inner_text("body")
        assert "실제 LLM에서는" in text
        assert not any(word in text for word in ("undefined", "NaN", "{{"))
        assert "벌점" not in expert_text(page)


CHECKS = (check_tabs, check_net_pages, check_net_numbers, check_net_examples, check_stories, check_loss_goes_down, check_formula_order, check_guides, check_mlp_steps,
          check_mlp_learns, check_mlp_drag, check_token_pick, check_attention_steps,
          check_attention_learns, check_attention_example, check_layout, check_step_and_card_together, check_longest_stays_smooth, check_lr_blowup, check_blowup_is_undone,
          check_table_matches_sentence, check_log_keeps_even_spacing, check_drag_survives_tab_change, check_playground, check_autodiff_pages,
          check_verify, check_terms)


def take_shots(page, folder):
    page.set_viewport_size({"width": 1280, "height": 2600})  # 칸 안쪽이 잘리지 않게 창을 높인다
    load(page, EASY)
    page.keyboard.press("2")
    for _ in range(6):
        page.keyboard.press("Space")
    page.screenshot(path=folder / "mlp-step.png", full_page=True)
    play(page, "n", 3000)
    page.screenshot(path=folder / "mlp-play.png", full_page=True)
    open_page(page, 1, 3)
    page.click("#ch3 .use-text")
    play(page, "a", 6000)
    open_page(page, 7, 3)
    page.click("#a-tokens button >> nth=13")
    page.screenshot(path=folder / "attention.png", full_page=True)
    open_page(page, 3, 4)
    page.click("#d-examples button >> nth=2")
    for _ in range(5):
        page.keyboard.press("Space")
    page.screenshot(path=folder / "autodiff.png", full_page=True)


if __name__ == "__main__":
    run(CHECKS, take_shots)
