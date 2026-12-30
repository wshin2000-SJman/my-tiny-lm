"""5단계 직접 만들어보기를 실제 브라우저로 확인한다.

사용법: python tests/ui_workshop.py [스크린샷을 둘 폴더]
"""
import json
import math
import tempfile
import time
from pathlib import Path

from ui_check import command, expert_text, leave_command, run, set_range, told

MENU = '.pages[data-for="4"] button'
ANIMALS = "나비가 꽃에 앉는다\n새가 나무에 앉는다\n고양이가 집에 앉는다\n나비가 꽃을 본다\n새가 나무를 본다\n고양이가 집을 본다"


def go(page, number):
    if not page.is_visible("#ch5"):
        page.click("#tabs [data-chapter] >> nth=4")
    page.click(f"{MENU} >> nth={number - 1}")


def current(page):
    return page.locator(f"{MENU}[aria-pressed=true]").inner_text()


def number(page, selector):
    return float(page.text_content(selector))


def steps(page):
    return int(page.text_content("#status").split("수정 ")[1].split("회")[0])


def fresh(page, text=ANIMALS):
    """학습하지 않은 새 모델로 시작한다."""
    page.reload()
    page.wait_for_selector("#weights td", state="attached")
    go(page, 1)
    if text != ANIMALS:
        page.fill("#w-text", text)


def train(page, times=200):
    before = steps(page)
    command(page, f"train {times}")
    page.wait_for_function(f"document.getElementById('status').textContent.includes('수정 {before + times}회')", timeout=30000)
    leave_command(page)


def side(page):
    return page.inner_text("#w-side")


def check_menu(page):
    page.keyboard.press("5")
    assert page.is_visible("#ch5") and page.locator(".chapter:visible").count() == 1
    assert not page.is_visible("#text-input") and "5-1" in current(page)
    for n in range(2, 8):
        page.keyboard.press("Space")
        assert f"5-{n}" in current(page)
        assert page.locator("#ch5 .question:visible").count() == 1
        assert page.locator(f"{MENU}.done").count() == n - 1
    assert page.is_disabled("#w-next")
    page.keyboard.press("Space")
    assert "5-7" in current(page) and "마지막" in told(page)
    page.click("#ch5 .turn:visible")
    assert "5-1" in current(page)
    for n in range(2, 8):
        page.click("#ch5 .turn:visible")
        assert f"5-{n}" in current(page)
    command(page, "go 5-3")
    assert "5-3" in current(page) and "모델 설계" in told(page)
    command(page, "go 5-8")
    assert "5-7까지" in told(page)
    command(page, "text 바나나")
    assert "5-1" in told(page)
    command(page, "go 1")
    assert page.is_visible("#text-input") and page.locator("#ch1 .question:visible").count() == 1
    for name in ("save", "open"):
        command(page, name)
        assert "5단계" in told(page)
    leave_command(page)


def check_data(page):
    fresh(page)
    assert page.input_value("#w-text") == ANIMALS and "19종" in side(page)
    page.click('#w-samples [data-sample="날씨"]')
    weather = side(page)
    assert "비가 온다" in page.input_value("#w-text") and weather != "19종"
    # 한도를 벗어나면 까닭을 알리고 직전 모델을 쓴다.
    for text, word in (("", "두 종류"), ("\n \n", "두 종류"), ("가", "두 종류"), ("가나" * 150, "2글자"),
                       ("".join(chr(0xAC00 + i) for i in range(45)), "6종")):
        page.fill("#w-text", text)
        assert word in page.inner_text("#w-text-error"), text[:10]
        assert side(page) == weather
        assert page.locator(".guard:visible").count() == 0
    page.fill("#w-text", "가나다\n\n  나다가 ")
    assert page.inner_text("#w-text-error") == "" and "4종" in side(page) and "9개" in page.inner_text("#w-count")
    page.click('#w-samples [data-sample=""]')
    assert page.input_value("#w-text") == "" and page.evaluate("document.activeElement.id") == "w-text"
    # 1단계의 글과 서로 바꾸지 않는다.
    page.locator("#w-text").blur()
    page.keyboard.press("1")
    assert page.input_value("#text-input") == "나는 나비 나무"


def check_tokens(page):
    fresh(page, "가나\n<b>")
    go(page, 2)
    assert page.locator("#w-ids small").all_inner_texts() == ["0", "1", "2", "0", "3", "4", "5", "0"]
    assert page.locator("#w-ids b").count() == 0 and "<" in page.inner_text("#w-ids")
    assert "6종 8개" in page.inner_text("#w-tokens") and "7개" in page.inner_text("#w-tokens")
    assert "↵" in page.inner_text("#w-common").splitlines()[0]


def check_design(page):
    fresh(page)
    go(page, 3)
    assert page.inner_text("#w-params") == "1,523"
    page.click('#w-attention [data-value="0"]')
    assert page.inner_text("#w-params") == "2,675" and "어텐션 없음" in side(page)
    page.click('#w-attention [data-value="1"]')
    page.click('#w-context [data-value="1"]')
    assert page.is_disabled('#w-attention [data-value="1"]') and page.is_visible("#w-attention-note")
    assert "앞 1글자 · 어텐션 없음" in side(page)
    page.click('#w-context [data-value="16"]')
    assert page.is_enabled('#w-attention [data-value="1"]')
    page.click('#w-attention [data-value="1"]')
    page.click('#w-size [data-value="32"]')
    assert page.inner_text("#w-params").replace(",", "") == str(19 * 32 * 2 + 16 * 32 + 3 * 32 * 32 + 19)


def check_hand(page):
    fresh(page)
    go(page, 4)
    start = number(page, "#w-start-loss")
    assert abs(start - math.log(19)) < 0.001 and number(page, "#w-hand-loss") == start
    assert page.locator("#w-sliders input").count() == 6
    for i in range(6):
        set_range(page, f"#w-sliders label:nth-child({i + 1}) input", 1.2)
    tuned = number(page, "#w-hand-loss")
    assert tuned < start - 0.1
    go(page, 3)  # 설계를 바꿔도 손으로 맞춘 점수는 남는다
    page.click('#w-size [data-value="8"]')
    go(page, 4)
    assert number(page, "#w-hand-loss") == tuned
    go(page, 5)  # 학습은 그 점수에서 이어진다
    assert number(page, "#w-loss") == tuned and f"{tuned:.3f}" in page.inner_html("#w-curve")
    train(page, 20)
    assert number(page, "#w-loss") < tuned
    go(page, 4)
    assert not page.is_visible("#w-tune") and not page.is_visible("#w-zero")
    page.click("#w-untrain")
    assert steps(page) == 0 and number(page, "#w-hand-loss") == tuned and page.is_visible("#w-tune")
    page.click("#w-zero")
    assert number(page, "#w-hand-loss") == start
    # 진짜 마우스로 끌어도 놓칠 때까지 이어진다.
    box = page.locator("#w-sliders input").first.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 3, box["y"] + box["height"] / 2)
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"] * 0.5, box["y"] + box["height"] / 2, steps=4)
    page.mouse.move(box["x"] + box["width"] * 0.6, box["y"] + box["height"] / 2, steps=4)
    page.mouse.up()
    assert float(page.input_value("#w-sliders input >> nth=0")) > 1
    assert "→" in told(page)


def check_train(page):
    for _ in range(3):  # 드물게(300번에 한 번쯤) 손실이 튄 채로 끝나는 시작값이 있어 새 시작값으로 다시 한다
        fresh(page)
        go(page, 5)
        assert page.inner_text("#w-first") != "" and "학습 전" in page.inner_text("#w-now")
        page.click("#w-train")
        page.wait_for_function("document.getElementById('w-steps').textContent === '200'", timeout=30000)
        assert "200번 고쳐서" in told(page)
        if number(page, "#w-loss") < 0.4:
            break
    assert number(page, "#w-loss") < 0.4
    assert "학습 전" not in page.inner_text("#w-now")
    page.keyboard.press("p")
    page.wait_for_timeout(300)
    assert page.get_attribute("#w-play", "aria-pressed") == "true"
    go(page, 2)  # 학습 화면을 떠나면 멈춘다
    done = steps(page)
    page.wait_for_timeout(300)
    assert steps(page) == done > 200
    command(page, "play")
    leave_command(page)
    assert "5-5" in current(page)
    page.keyboard.press("1")
    page.keyboard.press("5")
    done = steps(page)
    page.wait_for_timeout(200)
    assert steps(page) == done
    command(page, "lr 3")
    assert page.inner_text("#w-lr-value") == "3.00"
    command(page, "lr 5")
    assert "0.1~3 " in told(page) and page.inner_text("#w-lr-value") == "3.00"
    leave_command(page)
    page.keyboard.press("r")
    assert steps(page) == 0


def check_blowup(page):
    """계산이 터지면 바로 전 상태로 되돌리고 멈춘다."""
    fresh(page)
    go(page, 5)
    page.eval_on_selector("#w-lr", "e => { e.max = 4; }")
    set_range(page, "#w-lr", 4)  # 화면에서는 고를 수 없는 학습률 10000
    page.click("#w-train")
    page.wait_for_function("document.getElementById('w-problem').textContent !== ''", timeout=10000)
    assert page.get_attribute("#w-play", "aria-pressed") == "false"
    assert number(page, "#w-loss") <= 1000 and "e+" not in page.inner_text("#ch5")
    page.keyboard.press("r")
    assert page.inner_text("#w-problem") == ""


def shares(page):
    return [int(t.rstrip("%")) for t in page.locator("#w-shares output").all_inner_texts()]


def check_attention(page):
    fresh(page)
    go(page, 6)  # 학습 전에는 5-5로 보낸다
    assert not page.is_visible("#w-quiz")
    page.click("#w-no-quiz-go")
    assert "5-5" in current(page)
    train(page, 300)
    go(page, 6)
    quizzes = page.locator("#w-quizzes button").count()
    assert 1 <= quizzes <= 4
    for i in range(quizzes):
        page.click(f"#w-quizzes button >> nth={i}")
        letters = page.locator("#w-letters button")
        n = letters.count()
        assert n >= 2 and "↵" not in page.inner_text("#w-letters")
        assert page.inner_text("#w-blank") == "?" and page.is_disabled("#w-reveal")
        losses = []
        for j in range(n):
            letters.nth(j).click()
            assert shares(page) == [100]
            losses.append(float(page.inner_text("#w-mine strong")))
            letters.nth(j).click()
            assert shares(page) == []
        letters.nth(losses.index(max(losses))).click()  # 모델이 보지 않는 글자
        assert page.is_visible("#w-off-clue")
        page.click("#w-clear")
        letters.nth(losses.index(min(losses))).click()
        assert not page.is_visible("#w-off-clue")
        page.click("#w-reveal")
        assert page.inner_text("#w-blank") not in ("?", "␣", "↵")
        assert abs(float(page.inner_text("#w-model strong")) - min(losses)) < 0.7
        assert "가장 많이" in told(page)
    # 여러 글자를 켜면 합이 늘 100%이고, 하나를 올리면 나머지가 준다.
    page.click("#w-clear")
    letters = page.locator("#w-letters button")
    letters.nth(0).click()
    letters.nth(1).click()
    assert shares(page) == [50, 50]
    if letters.count() > 2:
        letters.nth(2).click()
        assert sum(shares(page)) == 100 and len(shares(page)) == 3
        letters.nth(2).click()
    slider = page.locator("#w-shares input").first
    box = slider.bounding_box()
    before = page.inner_html("#w-arcs")
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.down()
    for part in (0.6, 0.7, 0.8):
        page.mouse.move(box["x"] + box["width"] * part, box["y"] + box["height"] / 2)
        assert sum(shares(page)) == 100
    page.mouse.up()
    assert shares(page)[0] > 70 and page.inner_html("#w-arcs") != before
    # 끝까지 올렸다 다른 글자를 올려도 합이 유지된다.
    for i, value in ((1, 99), (2, 99), (1, 1), (2, 50)):
        set_range(page, f"#w-shares label:nth-child({i}) input", value)
        assert sum(shares(page)) == 100
    # 어텐션을 뺀 모델이면 5-3으로 보낸다.
    go(page, 3)
    page.click('#w-attention [data-value="0"]')
    page.click('.guard:visible [data-do="apply"]')
    go(page, 6)
    page.click("#w-no-quiz-go")
    assert "5-3" in current(page)


def save(page):
    with page.expect_download() as info:
        page.click("#w-save")
    path = Path(tempfile.mkdtemp()) / info.value.suggested_filename
    info.value.save_as(path)
    return path


def check_finish(page):
    fresh(page)
    go(page, 4)
    set_range(page, "#w-sliders label:nth-child(1) input", 1)
    train(page, 100)
    go(page, 5)
    first, loss = page.inner_text("#w-first"), page.inner_text("#w-loss")
    points = page.get_attribute("#w-curve", "data-points")
    go(page, 7)
    page.fill("#w-name", "새: 12 <b>")  # 이름 칸에서는 단축키가 듣지 않는다
    page.keyboard.press("Space")
    page.keyboard.press("1")
    assert page.is_visible("#ch5") and "5-7" in current(page)
    page.fill("#w-name", "새: <b>1</b>")
    assert page.inner_text("#w-card-name") == "새: <b>1</b>"
    assert page.is_disabled("#w-write") and page.locator("#w-starts button").count() == 17  # 줄바꿈과 띄어쓰기는 고를 수 없다
    page.click('#w-starts button:text-is("고")')
    page.click("#w-write")
    command(page, "write 새")
    command(page, "write")
    lines = page.locator("#w-out > div").all_inner_texts()
    assert [line[0] for line in lines] == ["고", "고", "새", "새"]
    assert page.locator('#w-starts [aria-pressed="true"]').inner_text() == "새"
    command(page, "write 힣")
    assert "없는 글자" in page.locator("#log > div").last.inner_text() and page.locator("#w-out > div").count() == 4
    for _ in range(4):
        page.click("#w-write")
    assert page.locator("#w-out > div").count() == 6  # 오래된 문장부터 치운다
    assert all(any(word in line for word in ("데이터에 있던", "새로 지은", "멈췄", "끝냈")) for line in page.locator("#w-out > div").all_inner_texts())
    card = page.inner_text("#w-card")
    path = save(page)
    assert path.suffix == ".json" and "<" not in path.name
    fresh(page, "가나다")
    go(page, 7)
    page.set_input_files("#w-file", str(path))
    page.wait_for_function("document.getElementById('w-card-name').textContent.startsWith('새')")
    assert page.inner_text("#w-card") == card and page.input_value("#w-name") == "새: <b>1</b>"
    go(page, 5)
    assert page.inner_text("#w-loss") == loss and page.inner_text("#w-first") == first
    assert page.get_attribute("#w-curve", "data-points") == points
    train(page, 50)  # 이어서 가르칠 수 있다
    assert steps(page) == 150 and number(page, "#w-loss") <= float(loss)
    go(page, 1)
    assert page.input_value("#w-text") == ANIMALS
    path.unlink()
    path.parent.rmdir()


def check_guard(page):
    """학습한 모델은 [새로 만들기]를 누르기 전에는 지워지지 않는다."""
    fresh(page)
    train(page, 30)
    go(page, 1)
    page.click('#w-samples [data-sample="날씨"]')
    assert page.locator(".guard:visible").count() == 1 and steps(page) == 30 and "19종" in side(page)
    go(page, 2)
    go(page, 1)  # 다녀와도 쓰던 글과 확인 상자가 남아 있다
    assert "비가 온다" in page.input_value("#w-text") and page.locator(".guard:visible").count() == 1
    page.click('.guard:visible [data-do="cancel"]')
    assert page.input_value("#w-text") == ANIMALS and page.locator(".guard:visible").count() == 0
    page.fill("#w-text", ANIMALS + "\n\n")  # 정리하면 같은 글이다
    assert page.locator(".guard:visible").count() == 0
    go(page, 3)
    page.click('#w-size [data-value="4"]')
    assert steps(page) == 30 and page.inner_text("#w-params") != "1,523"
    with page.expect_download():
        page.click('.guard:visible [data-do="save"]')
    assert page.locator('.guard:visible [data-do="save"]').count() == 0
    page.click('.guard:visible [data-do="apply"]')
    assert steps(page) == 0 and page.locator(".guard:visible").count() == 0
    train(page, 30)
    go(page, 1)
    page.click('#w-samples [data-sample="인사"]')
    page.click('.guard:visible [data-do="apply"]')
    assert steps(page) == 0 and "19종" not in side(page)


def check_unapplied(page):
    """적용하지 않은 글이나 설계가 남아 있으면, 학습 전으로 돌아가도 계속 알려준다."""
    fresh(page)
    train(page, 20)
    go(page, 3)
    page.click('#w-size [data-value="32"]')
    go(page, 4)
    page.click("#w-untrain")
    go(page, 3)
    assert page.inner_text("#w-params") == "4,563" and "1,523" in side(page)
    assert page.locator(".guard:visible").count() == 1 and "지워" not in page.inner_text(".guard:visible")
    page.click('.guard:visible [data-do="apply"]')
    assert "4,563" in side(page) and page.locator(".guard:visible").count() == 0
    train(page, 20)
    go(page, 1)
    page.click('#w-samples [data-sample="날씨"]')  # 글을 보류한 채 설계를 새로 만든다
    go(page, 3)
    page.click('#w-size [data-value="8"]')
    page.click('.guard:visible [data-do="apply"]')
    go(page, 1)
    assert "19종" in side(page) and page.locator(".guard:visible").count() == 1
    page.click('.guard:visible [data-do="cancel"]')
    assert page.input_value("#w-text") == ANIMALS and page.locator(".guard:visible").count() == 0


def check_details(page):
    fresh(page, "가나다라")
    train(page, 5)  # 몇 번만 학습해도 지금 쓴 글이 보인다
    go(page, 5)
    assert page.inner_text("#w-now") != ""
    train(page, 200)
    go(page, 7)
    page.keyboard.press("r")  # 학습 화면 밖에서는 R로 지워지지 않는다
    assert steps(page) == 205
    page.click("#w-starts button >> nth=0")
    assert page.locator("#w-out > div").count() == 1
    train(page, 10)  # 더 학습하면 예전 모델이 쓴 글은 치운다
    go(page, 7)
    assert page.locator("#w-out > div").count() == 0
    go(page, 5)
    page.click("#w-train")
    page.wait_for_timeout(300)
    page.keyboard.press("Space")
    assert "멈췄어요" in page.locator("#log > div").nth(-2).inner_text()
    line = "가나다라마바사아자차카타파하거너더러머버서어저처커터퍼허고노"  # 30글자
    fresh(page, line)
    train(page, 300)
    go(page, 7)
    command(page, "write")
    assert "먼저" in page.locator("#log > div").last.inner_text()
    # 글자를 확률대로 뽑아 가끔 하나씩 어긋나므로, 여러 번 쓰게 해서 한 번이라도 똑같이 쓰는지 본다.
    for _ in range(20):
        page.click('#w-starts button:text-is("가")')
        if f"{line} 데이터에 있던 문장" in page.inner_text("#w-out"):
            break
    else:
        raise AssertionError(page.inner_text("#w-out"))


def check_bad_files(page):
    fresh(page)
    train(page, 20)
    go(page, 7)
    path = save(page)
    good = json.loads(path.read_text(encoding="utf-8"))
    card = page.inner_text("#w-card")
    bad = Path(path.parent) / "bad.json"
    for text in ("안녕", path.read_text(encoding="utf-8")[:300], json.dumps({**good, "params": good["params"][1:]}),
                 json.dumps({**good, "params": [None] + good["params"][1:]}), json.dumps({**good, "version": 9})):
        page.evaluate("document.getElementById('w-file-error').textContent = ''")
        bad.write_text(text, encoding="utf-8")
        page.set_input_files("#w-file", str(bad))
        page.wait_for_function("document.getElementById('w-file-error').textContent !== ''")
        assert page.inner_text("#w-card") == card
    # 저장하지 않은 모델이 있으면 먼저 묻는다.
    train(page, 20)
    go(page, 7)
    card = page.inner_text("#w-card")
    page.set_input_files("#w-file", str(path))
    page.wait_for_selector(".guard:visible")
    assert page.inner_text("#w-card") == card
    page.click('.guard:visible [data-do="cancel"]')
    assert page.inner_text("#w-card") == card
    page.set_input_files("#w-file", str(path))
    page.click('.guard:visible [data-do="apply"]')
    assert steps(page) == 20
    path.unlink()
    bad.unlink()
    path.parent.rmdir()


def check_shortcuts(page):
    fresh(page, "가나 다라\n나다")
    page.focus("#w-text")
    page.keyboard.press("End")
    for key in ("Space", "1", "p", "r"):
        page.keyboard.press(key)
    assert "5-1" in current(page) and page.input_value("#w-text").count("1") == 1 and steps(page) == 0
    go(page, 4)
    page.focus("#w-sliders input")
    page.keyboard.press("Space")
    assert "5-4" in current(page)


def check_layout(page):
    fits = ("document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("
            "'.box, .side, .viewer, .controls, .log, .guard, .model-card, #w-letters')].every(e => e.scrollWidth <= e.clientWidth + 1)")
    long_line = "가나다라마바사아자차카타파하" + "거너더러머버서어저처커터퍼허"
    for text in (ANIMALS, f"{long_line}나\n{long_line}다\n{long_line[3:]}가라"):
        fresh(page, text)
        go(page, 3)
        page.click('#w-context [data-value="16"]')
        train(page, 200)
        go(page, 7)
        page.click("#w-starts button >> nth=0")
        for n in range(1, 8):
            go(page, n)
            if n == 6 and page.is_visible("#w-quiz"):
                page.click("#w-letters button >> nth=0")
                page.click("#w-letters button >> nth=1")
                page.click("#w-reveal")
            for width in (1920, 1280, 1100, 900):
                page.set_viewport_size({"width": width, "height": 900})
                assert page.evaluate(fits), (text[:5], n, width)
            body = page.inner_text("body")
            assert "실제 LLM에서는" in body and not any(word in body for word in ("undefined", "NaN", "{{"))
            assert "벌점" not in expert_text(page), n
    page.set_viewport_size({"width": 1280, "height": 900})


def check_big_model_stops(page):
    """가장 큰 데이터와 설계로 학습하는 동안에도 멈춤 단추가 바로 듣는다."""
    letters = "".join(chr(0xAC00 + (i * 7) % 39) for i in range(298))
    fresh(page, letters)
    go(page, 3)
    page.click('#w-context [data-value="16"]')
    page.click('#w-size [data-value="32"]')
    assert "40종" in side(page)
    go(page, 5)
    page.click("#w-play")
    page.wait_for_timeout(700)
    start = time.time()
    page.click("#w-play")
    assert time.time() - start < 1
    done = steps(page)
    page.wait_for_timeout(300)
    assert steps(page) == done > 0
    print("   0.7초 동안 고친 횟수:", done)


CHECKS = (check_menu, check_data, check_tokens, check_design, check_hand, check_train, check_blowup,
          check_attention, check_finish, check_guard, check_unapplied, check_details, check_bad_files, check_shortcuts, check_layout, check_big_model_stops)


def take_shots(page, folder):
    page.set_viewport_size({"width": 1280, "height": 1250})
    fresh(page)
    page.screenshot(path=folder / "w1.png")
    for n in (2, 3):
        go(page, n)
        page.screenshot(path=folder / f"w{n}.png")
    go(page, 4)
    for i, value in ((1, 1.5), (2, 1.2), (3, 0.8)):
        set_range(page, f"#w-sliders label:nth-child({i}) input", value)
    page.screenshot(path=folder / "w4.png")
    train(page, 300)
    page.screenshot(path=folder / "w5.png")
    go(page, 6)
    page.screenshot(path=folder / "w6a.png")
    page.click("#w-letters button >> nth=0")
    page.click("#w-letters button >> nth=1")
    set_range(page, "#w-shares label:nth-child(1) input", 75)
    page.click("#w-reveal")
    page.screenshot(path=folder / "w6b.png")
    go(page, 7)
    for letter in "나새고꽃":
        page.click(f'#w-starts button:text-is("{letter}")')
    page.screenshot(path=folder / "w7.png")
    go(page, 1)
    page.click('#w-samples [data-sample="날씨"]')
    page.screenshot(path=folder / "w1-guard.png")


if __name__ == "__main__":
    run(CHECKS, take_shots)
