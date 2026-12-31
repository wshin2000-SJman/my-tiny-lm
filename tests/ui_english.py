"""영어 화면을 실제 브라우저로 열어 확인한다. 언어 고르기와 두 언어 사이의 모델 파일도 본다.

사용법: python tests/ui_english.py [스크린샷을 둘 폴더] [확인할 것…]
확인할 것(wide, narrow, used, others, graph, workshop, languages, files)을 적으면 그것만 돌린다. 나눠서 함께 돌리면 빨리 끝난다.
"""
import re
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

from ui_check import PAGE, command, log_lines, told

HANGUL = re.compile("[ㄱ-ㅎㅏ-ㅣ가-힣]")
PAGES = {1: 7, 2: 8, 3: 8, 4: 5, 5: 7}
shots = Path(sys.argv[1]) if len(sys.argv) > 1 else None

# 보이는 글, 읽어 주는 글, 넘치거나 잘린 곳을 한 번에 모은다.
LOOK = """() => {
  document.querySelectorAll('details:not(.license)').forEach(el => { el.open = true; });
  const seen = el => el.getClientRects().length > 0;
  const all = [...document.querySelectorAll('body *')].filter(seen);
  const read = all.flatMap(el => ['title', 'aria-label', 'placeholder', 'alt'].map(name => el.getAttribute(name) ?? ''));
  const cut = [];
  for (const el of all) {
    const name = `${el.tagName}#${el.id}.${el.getAttribute('class') ?? ''} ${el.textContent.trim().slice(0, 50)}`;
    if (el.matches('button, select, th, td, label, p, li, h2, h3, h4, summary, .token, .strip span, #status, output')
      && !el.closest('.scroll-x') && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline') cut.push(name);
    const box = el.closest('.side, .panel, #viewer');
    if (box && !el.closest('.scroll-x, svg, .log, #d-graph') && el.getBoundingClientRect().right > box.getBoundingClientRect().right + 1) cut.push(`밖으로 ${name}`);
  }
  for (const node of document.querySelectorAll('#d-graph [data-node]')) {
    const rect = node.querySelector('rect').getBoundingClientRect();
    for (const text of node.querySelectorAll('text')) if (text.getBoundingClientRect().right > rect.right + 1) cut.push(`노드 ${text.textContent}`);
  }
  for (const svg of document.querySelectorAll('.curve svg, #n-plane svg')) {
    const outer = svg.getBoundingClientRect();
    for (const text of svg.querySelectorAll('text')) {
      const r = text.getBoundingClientRect();
      if (r.width && (r.right > outer.right + 1 || r.left < outer.left - 1)) cut.push(`그래프 ${text.textContent}`);
    }
  }
  if (document.documentElement.scrollWidth > innerWidth) cut.push('가로 스크롤');
  return { text: document.body.innerText + '\\n' + read.join('\\n'), cut };
}"""


problems = []


def new_page(browser, **options):
    """새 화면. 어느 화면에서든 난 오류를 모은다."""
    page = browser.new_page(**options)
    # 다른 앱 안에서는 브라우저가 처음 초점을 막고 알린다. 버튼을 누르는 데는 상관없다.
    page.on("console", lambda m: problems.append(m.text) if m.type == "error" and not re.search("autofocus|focus-without-user", m.text) else None)
    page.on("pageerror", lambda e: problems.append(str(e)))
    return page


def look(page, name):
    result = page.evaluate(LOOK)
    found = {line for line in result["text"].split("\n") if HANGUL.search(line)} - {"한국어"}
    assert not found, (name, found)
    assert not result["cut"], (name, result["cut"])
    assert "undefined" not in result["text"] and "NaN" not in result["text"], name
    if shots:
        page.screenshot(path=shots / f"{name}.png")
        height = page.evaluate("document.querySelector('#viewer').scrollHeight")
        size = page.viewport_size
        page.set_viewport_size({"width": size["width"], "height": max(height + 60, 900)})
        page.screenshot(path=shots / f"{name}-full.png")
        page.set_viewport_size(size)


def visit(page, width):
    """모든 화면을 처음 상태와 계산한 뒤로 나눠 본다."""
    page.set_viewport_size({"width": width, "height": 900})
    page.goto(PAGE.as_uri() + "?lang=en")
    for stage, pages in PAGES.items():
        for n in range(1, pages + 1):
            command(page, f"go {stage}-{n}")
            look(page, f"{width}-{stage}-{n}")
    command(page, "go 99")
    look(page, f"{width}-glossary")


def used(page, texts):
    """계산하고, 학습하고, 글을 쓴 뒤의 글을 본다."""
    page.goto(PAGE.as_uri() + "?lang=en")
    for text in texts:
        for stage in (1, 2, 3):
            command(page, f"go {stage}-1")
            command(page, f"text {text}")
            for _ in range(8):
                command(page, "step")
                look(page, f"step-{stage}")
            for n in range(1, PAGES[stage] + 1):
                command(page, f"go {stage}-{n}")
                look(page, f"stepped-{text[:3].strip()}-{stage}-{n}")
            command(page, "write")
            command(page, "train 50")
            button = {1: "play", 2: "n-play", 3: "a-play"}[stage]
            page.wait_for_function("id => !document.getElementById(id).textContent.startsWith('[P] Pause')", arg=button)
            page.wait_for_timeout(300)
            command(page, "write")
            for n in range(1, PAGES[stage] + 1):
                command(page, f"go {stage}-{n}")
                look(page, f"trained-{text[:3].strip()}-{stage}-{n}")


def graph(page):
    """계산 그래프와 검산, 그리고 틀린 명령에 답하는 글을 본다."""
    page.goto(PAGE.as_uri() + "?lang=en")
    for kind in range(3):
        command(page, "go 4-2")
        page.click(f"#d-examples [data-kind='{kind}']")
        for _ in range(24):
            command(page, "step")
        for n in range(2, 5):
            command(page, f"go 4-{n}")
            look(page, f"graph-{kind}-{n}")
    page.click("#d-descend")
    command(page, "go 4-5")
    page.click("#d-verify")
    look(page, "checked")
    for line in ["help", "foo", "train 0", "lr 0", "lr 99", "go 9", "go 2-9", "write ab", "text", "play 1", "train 5",
                 "go 1", "write z", "text aaa", "text abcdefghijklmnop", "stop", "save", "text " + "ab " * 40, "go 99", "step", "go 5", "text a"]:
        command(page, line)
        assert not HANGUL.search(" ".join(log_lines(page))), (line, told(page))
    look(page, "errors")


def workshop(page):
    page.goto(PAGE.as_uri() + "?lang=en")
    command(page, "go 5-1")
    assert page.input_value("#w-name") == "Bee 1"
    for name in ("Weather", "Greetings", "Animals"):
        page.click(f"[data-sample='{name}']")
        look(page, "sample")
    for text in ("a", "ab" * 200, "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ"):
        page.fill("#w-text", text)
        look(page, "text-error")
    page.click("[data-sample='Animals']")
    command(page, "write a")
    for n in range(1, 8):
        command(page, f"go 5-{n}")
        look(page, f"new-5-{n}")
    command(page, "go 5-5")
    page.click("#w-train")
    page.wait_for_function("() => document.querySelector('#w-steps').textContent === '200'")
    page.wait_for_timeout(300)
    for n in range(1, 8):
        command(page, f"go 5-{n}")
        look(page, f"made-5-{n}")
    command(page, "go 5-6")
    assert page.is_visible("#w-quiz")
    page.click("#w-letters button >> nth=0")
    page.click("#w-letters button >> nth=1")
    page.click("#w-reveal")
    look(page, "quiz")
    command(page, "go 5-3")
    page.click("#w-attention [data-value='0']")
    look(page, "guard")
    page.click(".guard:visible [data-do=apply]")
    for n in range(1, 8):
        command(page, f"go 5-{n}")
        look(page, f"plain-5-{n}")
    command(page, "go 5-7")
    page.click("#w-starts button >> nth=0")
    look(page, "done")
    page.set_input_files("#w-file", files=[{"name": "bad.json", "mimeType": "application/json", "buffer": b"{}"}])
    page.wait_for_function("() => document.querySelector('#w-file-error').textContent !== ''")
    look(page, "bad-file")


def languages(browser):
    """주소가 먼저이고, 없으면 브라우저의 언어를 따른다. 단추로 바꾸면 방문 기록이 늘지 않는다."""
    for locale, query, want in [("ko-KR", "", "ko"), ("en-US", "", "en"), ("ja-JP", "", "en"), ("ko-KR", "?lang=en", "en"),
                                ("en-US", "?lang=ko", "ko"), ("ko-KR", "?lang=xx", "ko")]:
        page = new_page(browser, locale=locale)
        page.goto(PAGE.as_uri() + query)
        assert page.evaluate("document.documentElement.lang") == want, (locale, query)
        assert page.title() == "My Tiny LM"
        assert page.locator("template").count() == 0 and page.locator("#about").count() == 1
        assert ("글자 하나" in page.inner_text("#tabs")) == (want == "ko")
        page.close()
    page = new_page(browser, locale="ko-KR")
    page.goto(PAGE.as_uri())
    before = page.evaluate("history.length")
    for want in ("en", "ko"):
        page.click("#about-open")
        page.wait_for_timeout(100)
        if shots:
            page.screenshot(path=shots / f"about-{'ko' if want == 'en' else 'en'}.png")
        page.click("#lang")
        page.wait_for_url(f"**lang={want}")
        assert page.evaluate("document.documentElement.lang") == want
        assert page.evaluate("history.length") == before
    page.close()
    # 다른 앱 안에서 열리면 스스로 다시 열지 못한다(격리되어 서버가 막는다). 바깥 앱에 다시 열어 달라고 알린다.
    page = new_page(browser)
    page.route("http://app.test/", lambda r: r.fulfill(content_type="text/html", body="""<script>addEventListener('message', e => { window.asked = e.data; });</script>
      <iframe sandbox="allow-scripts" src="/kit?lang=ko" style="width: 1200px; height: 700px"></iframe>"""))
    page.route("http://app.test/kit*", lambda r: r.fulfill(content_type="text/html", path=PAGE))
    page.goto("http://app.test/")
    inside = page.frame_locator("iframe")
    inside.locator("#about-open").click()
    inside.locator("#lang").click()
    page.wait_for_function("window.asked")
    assert page.evaluate("window.asked") == {"language": "en"}
    assert page.frames[1].url.endswith("lang=ko")
    page.close()


def files(browser):
    """한 언어에서 저장한 모델을 다른 언어에서 연다."""
    with tempfile.TemporaryDirectory() as folder:
        for made, opened, words in [("ko", "en", "Opened the model"), ("en", "ko", "모델을 열었어요")]:
            page = new_page(browser)
            page.goto(PAGE.as_uri() + f"?lang={made}")
            command(page, "go 5-5")
            command(page, "train 20")
            page.wait_for_function("() => document.querySelector('#w-steps').textContent === '20'")
            text, loss = page.input_value("#w-text"), page.inner_text("#w-loss")
            with page.expect_download() as download:
                command(page, "save")
            path = Path(folder) / f"{made}.json"
            download.value.save_as(path)
            page.goto(PAGE.as_uri() + f"?lang={opened}")
            page.set_input_files("#w-file", path)
            page.wait_for_function("words => document.querySelector('#log').textContent.includes(words)", arg=words)
            command(page, "go 5-5")
            assert page.input_value("#w-text") == text and page.inner_text("#w-loss") == loss
            page.close()


def main():
    failed = []
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = new_page(browser, viewport={"width": 1280, "height": 900}, locale="en-US")
        page.set_default_timeout(5000)
        for name, check in [("wide", lambda: visit(page, 1280)), ("narrow", lambda: visit(page, 1024)), ("used", lambda: used(page, ["me my mom", "sun is hot ice is not"])), ("others", lambda: used(page, ["abab", "abc abd", "banana"])),
                            ("graph", lambda: graph(page)),
                            ("workshop", lambda: workshop(page)), ("languages", lambda: languages(browser)), ("files", lambda: files(browser))]:
            if len(sys.argv) > 2 and name not in sys.argv[2:]:
                continue
            try:
                check()
                print("ok", name, flush=True)
            except Exception as error:  # 하나가 실패해도 나머지를 마저 확인한다
                failed.append(name)
                print("실패", name, repr(error)[:900], flush=True)
        browser.close()
    assert not problems, problems
    assert not failed, failed
    print("모두 통과")


if __name__ == "__main__":
    main()
