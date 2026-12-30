"""2~4단계 화면을 실제 브라우저로 확인한다.

사용법: python tests/ui_stages.py [스크린샷을 둘 폴더]
"""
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


def play(page, p, ms):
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
        assert page.locator(f"{chapter} .stage.now").count() == 1
        assert page.locator(f"{chapter} .stage.todo").count() == 5 - i
    assert page.inner_text(f"#{p}-mean-loss") == start and page.inner_text(f"#{p}-count") == "0"
    before = number(page, f"#{p}-pos-loss")
    page.keyboard.press("Space")
    assert page.inner_text(f"#{p}-count") == "1"
    line = page.inner_text(f"#{p}-fix").split("이 위치의 손실")[1].splitlines()[0]
    shown, after = [float(v) for v in line.split("→")]
    assert shown == before and after < before
    page.keyboard.press("Space")
    assert page.locator(f"{chapter} .stage.now").count() == 1  # 다음 위치의 첫 카드
    assert "위치 5/7" in page.inner_text(f"#{p}-mode")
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
    page.keyboard.press("4")
    page.click("#d-examples button >> nth=0")
    for _ in range(6):
        page.keyboard.press("Space")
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
        if chapter == 1:
            open_page(page, 2)
        assert page.locator(f"#ch{chapter} .legend:visible").count() == (1 if chapter == 1 else 2)
        if chapter == 1:
            open_page(page, 7)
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
    assert page.locator("#ch4 .question:visible, #ch4 .analogy:visible").count() == 2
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
    page.click("#ch2 .use-text")
    assert page.input_value("#text-input") == HARD
    assert "0.099" in page.inner_text("#n-loss-why") and "3글자의 한계" in page.text_content("#n-curve")


def check_mlp_drag(page):
    page.keyboard.press("2")
    load(page, EASY)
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
    page.focus("#n-plane g[data-id='5']")
    page.keyboard.press("ArrowUp")
    page.keyboard.press("ArrowUp")  # 다시 그려도 초점이 남아 이어서 옮길 수 있다
    assert letter.bounding_box()["y"] < new["y"] - 10


def check_token_pick(page):
    for key, p in (("2", "n"), ("3", "a")):
        page.keyboard.press(key)
        page.click(f"#{p}-tokens button >> nth=7")
        assert "위치 7/7" in page.inner_text(f"#{p}-mode")
        page.keyboard.press("p")
        page.click(f"#{p}-tokens button >> nth=2")
        assert "위치 2/7" in page.inner_text(f"#{p}-mode")
        assert page.get_attribute(f"#{p}-play", "aria-pressed") == "true"
        page.keyboard.press("p")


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
    assert "아직 덜 배웠습니다" in text
    for _ in range(3):  # 드물게 막히는 시작값이 있다
        play(page, "a", 7000)
        if number(page, "#a-mean-loss") < 0.09:
            break
        page.keyboard.press("r")
    text = follow(6, ("비", 1))
    assert "아직 덜 배웠습니다" not in text and "몇 번째 자리인지만 알아도" in text
    load(page, EASY)
    text = follow(5, ("는", 2))
    assert "우산" not in page.inner_text("#ch3 .half") and '"무"(8번째)' in text
    load(page, "가나가다")  # 한쪽은 글의 맨 앞이라 단서가 하나뿐이다
    follow(4, ("나", 2))
    load(page, "가가나")  # 글자가 두 종류면 찍어도 절반은 맞는다
    assert "아직 덜 배웠습니다" in follow(3, ("가", 1))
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
        page.keyboard.press("1")
        for number in range(1, 8):
            open_page(page, number)
            assert fits(page), (text[:8], "1단계", number)
    page.set_viewport_size({"width": 1280, "height": 900})


def check_step_and_card_together(page):
    """[Space]를 누르면 2·3단계는 지금 계산한 카드가, 설명을 읽는 1단계는 새 화면의 맨 위가 보인다."""
    load(page, EASY)
    inside = """selector => { const r = document.querySelector(selector).getBoundingClientRect();
        return r.top >= 0 && r.bottom <= document.querySelector('footer').getBoundingClientRect().top + 1; }"""
    for key, p, cards in (("1", "", 4), ("2", "n-", 6), ("3", "a-", 6)):
        page.keyboard.press(key)
        page.keyboard.press("r")
        for card in range(cards):
            page.keyboard.press("Space")
            page.wait_for_timeout(50)
            assert page.evaluate(inside, f"#{p}step"), (key, card)
            if key == "1":
                assert page.eval_on_selector("#viewer", "e => e.scrollTop") == 0, card
                assert page.locator("#ch1 .stage.now:visible").count() == 1, card
                page.eval_on_selector("#viewer", "e => { e.scrollTop = e.scrollHeight; }")  # 끝까지 읽은 뒤 넘긴다
            else:
                assert page.evaluate(inside, f"#ch{key} .stage.now"), (key, card)
        page.keyboard.press("r")


def check_longest_stays_smooth(page):
    load(page, LONGEST)
    page.keyboard.press("3")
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
    for key, p in (("2", "n"), ("3", "a")):
        page.keyboard.press(key)
        set_range(page, f"#{p}-lr", 1)
        assert page.is_visible(f"#{p}-lr-warning")
        play(page, p, 1500)
        assert "NaN" not in page.inner_text("body")
        set_range(page, f"#{p}-lr", -0.3)
        page.keyboard.press("r")


def check_blowup_is_undone(page):
    """발산하는 시작값(2099979)에서도 고치기 전으로 되돌리고 멈추며, 화면과 검산이 멀쩡하다."""
    load(page, EASY)
    page.keyboard.press("3")
    page.evaluate("() => { crypto.getRandomValues = a => a.fill(2099979); }")
    page.keyboard.press("r")
    page.evaluate("() => { delete crypto.getRandomValues; }")
    set_range(page, "#a-lr", 1)
    page.select_option("#a-speed", "60")
    page.click("#a-play")
    page.wait_for_function("document.getElementById('a-mode').textContent.includes('계산을 멈췄습니다')")
    assert page.get_attribute("#a-play", "aria-pressed") == "false"
    assert "계산을 멈췄습니다" in told(page)
    assert number(page, "#a-mean-loss") <= 1000
    assert "e+" not in page.inner_text("#ch3") and fits(page)
    page.keyboard.press("4")
    page.click("#d-verify")
    assert page.locator("#d-report tr[data-gap]").count() == 3
    page.keyboard.press("3")
    set_range(page, "#a-lr", -0.3)
    page.keyboard.press("r")
    page.keyboard.press("4")
    assert page.inner_text("#d-report") == ""  # 예전 검산 결과를 남기지 않는다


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
    page.keyboard.press("2")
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
    page.keyboard.press("4")
    for kind, ops in ((0, 3), (1, 7), (2, 8)):
        page.click(f"#d-examples button >> nth={kind}")
        assert page.is_disabled("#d-descend")
        for _ in range(ops):
            page.keyboard.press("Space")
        assert page.locator("#d-graph [data-grad]").count() == 1  # 앞으로 다 가면 L의 기울기 1만 있다
        for _ in range(ops):
            page.keyboard.press("Space")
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
    set_range(page, "#d-inputs input", 3)
    assert "+3.00" in page.inner_text("#d-inputs")
    page.keyboard.press("r")
    page.keyboard.press("p")
    page.wait_for_timeout(2100)
    assert "앞으로 2/8" in page.inner_text("#status")
    page.keyboard.press("p")


def check_verify(page):
    page.keyboard.press("4")
    page.click("#d-verify")
    gaps = page.eval_on_selector_all("#d-report tr[data-gap]", "els => els.map(e => Number(e.dataset.gap))")
    assert len(gaps) == 3 and max(gaps) < 1e-9
    assert "같습니다" in page.inner_text("#d-report")
    load(page, LONGEST)
    page.click("#d-verify")
    assert "같습니다" in page.inner_text("#d-report")
    load(page, EASY)
    assert page.inner_text("#d-report") == ""


def check_terms(page):
    for key in "1234":
        page.keyboard.press(key)
        text = page.inner_text("body")
        assert "실제 LLM에서는" in text
        assert not any(word in text for word in ("undefined", "NaN", "{{"))
        assert "벌점" not in expert_text(page)


CHECKS = (check_tabs, check_stories, check_loss_goes_down, check_formula_order, check_guides, check_mlp_steps,
          check_mlp_learns, check_mlp_drag, check_token_pick, check_attention_steps,
          check_attention_learns, check_attention_example, check_layout, check_step_and_card_together, check_longest_stays_smooth, check_lr_blowup, check_blowup_is_undone,
          check_table_matches_sentence, check_log_keeps_even_spacing, check_drag_survives_tab_change, check_playground,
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
    page.keyboard.press("3")
    page.click("#ch3 .use-text")
    play(page, "a", 6000)
    page.click("#a-tokens button >> nth=13")
    page.screenshot(path=folder / "attention.png", full_page=True)
    page.keyboard.press("4")
    page.click("#d-examples button >> nth=2")
    for _ in range(13):
        page.keyboard.press("Space")
    page.click("#d-verify")
    page.screenshot(path=folder / "autodiff.png", full_page=True)


if __name__ == "__main__":
    run(CHECKS, take_shots)
