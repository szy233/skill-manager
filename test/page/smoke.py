#!/usr/bin/env python3
"""Browser smoke test for the page.

The repo is served to the browser by route interception at http://app.test/ (no server), the four
libraries come from node_modules, and test/page/mock-claude.js stands in for the platform.
Run: npm run test:page        Exit code 0 means every check passed and no page logged an error.
"""
import mimetypes
import subprocess
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
ORIGIN = "http://app.test"
CDN = "https://cdnjs.cloudflare.com/ajax/libs/"
LIBS = {
    CDN + "d3/7.9.0/d3.min.js": "node_modules/d3/dist/d3.min.js",
    CDN + "marked/12.0.2/marked.min.js": "node_modules/marked/marked.min.js",
    CDN + "dompurify/3.1.6/purify.min.js": "node_modules/dompurify/dist/purify.min.js",
    CDN + "jszip/3.10.1/jszip.min.js": "node_modules/jszip/dist/jszip.min.js",
}
MOCK = (ROOT / "test/page/mock-claude.js").read_text(encoding="utf-8")

failures = []
passed = 0


def check(name, condition, detail=""):
    global passed
    if condition:
        passed += 1
        print(f"ok    {name}")
    else:
        failures.append(name)
        print(f"FAIL  {name}  {detail}")


def new_context(browser, width=1280, height=800, scheme="light", example=None):
    """A fresh browser profile whose every request is answered from disk.
    `example` names a fixture to serve in place of the example bundle the page opens first."""
    context = browser.new_context(viewport={"width": width, "height": height}, color_scheme=scheme)

    def serve(route):
        url = route.request.url.split("#")[0].split("?")[0]
        if url in LIBS:
            return route.fulfill(path=str(ROOT / LIBS[url]), content_type="text/javascript")
        if url.startswith(ORIGIN + "/"):
            rel = url[len(ORIGIN) + 1:] or "index.html"
            if example and rel == "app/example.json":
                rel = "test/page/fixtures/" + example
            target = (ROOT / rel).resolve()
            if ROOT in target.parents and target.is_file():
                kind = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
                if target.suffix in (".js", ".mjs"):
                    kind = "text/javascript"
                return route.fulfill(path=str(target), content_type=kind)
            return route.fulfill(status=404, body="not found")
        failures.append(f"request to the outside: {url}")
        return route.abort()

    context.route("**/*", serve)
    context.add_init_script(MOCK)
    return context


def open_page(context, flag=""):
    page = context.new_page()
    page.set_default_timeout(5000)
    page.on("console", lambda m: failures.append(f"console error: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: failures.append(f"page error: {e}"))
    page.goto(ORIGIN + "/" + (("#" + flag) if flag else ""))
    return page


def luminance(rgb):
    def chan(v):
        v = v / 255
        return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    r, g, b = (chan(v) for v in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a, b):
    la, lb = sorted((luminance(a), luminance(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def rgb_of(page, selector, prop):
    text = page.evaluate("([s, p]) => getComputedStyle(document.querySelector(s))[p]", [selector, prop])
    return tuple(int(float(x)) for x in text[text.index("(") + 1:text.index(")")].split(",")[:3])


def test_shell(browser):
    context = new_context(browser)
    page = open_page(context)
    page.wait_for_selector("#bar [data-skill]")
    talk, structure = page.locator("#zone-talk").bounding_box(), page.locator("#zone-map").bounding_box()
    check("two zones side by side at 1280", talk["x"] + talk["width"] <= structure["x"] + 1 and abs(talk["y"] - structure["y"]) < 2, f"{talk} {structure}")
    check("each zone says what it is for", page.locator("#zone-talk .zone-purpose").inner_text().strip() != "" and "引用" in page.locator("#zone-map .zone-purpose").inner_text())
    check("no changes zone before there is a change", page.locator("#zone-changes").count() == 0)
    bar = page.inner_text("#bar")
    check("the top bar names the skill", "reading-notes" in bar, bar[:120])
    numbers = page.locator("#bar .budget .budget-count").first.inner_text()
    check("a budget bar shows size and cap", "796" in numbers and "876" in numbers, numbers)
    check("the top bar offers the two actions", page.get_by_role("button", name="换一个 skill").count() == 1 and page.get_by_role("button", name="帮助").count() == 1)
    context.close()

    narrow = new_context(browser, width=390, height=800)
    page = open_page(narrow)
    page.wait_for_selector("#bar [data-skill]")
    talk, structure = page.locator("#zone-talk").bounding_box(), page.locator("#zone-map").bounding_box()
    check("zones stack at 390, structure first", structure["y"] + structure["height"] <= talk["y"] + 1, f"{talk} {structure}")
    check("nothing scrolls sideways at 390", page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"))
    narrow.close()

    dark = new_context(browser, scheme="dark")
    page = open_page(dark)
    page.wait_for_selector("#bar [data-skill]")
    bg, fg = rgb_of(page, "body", "backgroundColor"), rgb_of(page, "body", "color")
    check("dark theme: dark ground", luminance(bg) < 0.05, str(bg))
    check("dark theme: body text contrast at least 4.5", contrast(bg, fg) >= 4.5, f"{contrast(bg, fg):.2f}")
    muted = rgb_of(page, ".zone-purpose", "color")
    check("dark theme: muted text contrast at least 4.5", contrast(rgb_of(page, "#zone-talk", "backgroundColor"), muted) >= 4.5)
    dark.close()

    light = new_context(browser)
    page = open_page(light)
    page.wait_for_selector("#bar [data-skill]")
    check("light theme: muted text contrast at least 4.5", contrast(rgb_of(page, "#zone-talk", "backgroundColor"), rgb_of(page, ".zone-purpose", "color")) >= 4.5)
    light.close()


def node(page, node_id):
    return page.locator(f'#map g.node[data-id="{node_id}"]')


def press(page, node_id):
    """Click a bubble on its shape: the group's box also spans its label, which does not take clicks."""
    node(page, node_id).locator(".shape").click()


def test_map_and_drawer(browser):
    context = new_context(browser)
    page = open_page(context)
    page.wait_for_selector("#map g.node.center:not(.leaving)")
    R = "reading-notes"
    check("the map opens on the skill", node(page, R).get_attribute("class").find("center") >= 0)
    shown = page.locator("#map g.node.child:not(.leaving)").evaluate_all("els => els.map(e => e.dataset.id)")
    check("its sections are around it", all(f"{R}.skill/{x}" in shown for x in ("when-to-use", "steps", "house-rules")), str(shown))
    check("a file nobody points at sits under the skill", f"{R}.log" in shown)

    press(page, f"{R}.skill/steps")
    page.wait_for_selector(f'#map g.node.center:not(.leaving)[data-id="{R}.skill/steps"]')
    kinds = page.locator("#map g.node.child:not(.leaving)").evaluate_all("els => els.map(e => e.dataset.kind)")
    check("Steps shows its eight steps", kinds.count("rule") == 8, str(kinds))
    files = sorted(page.locator('#map g.node.child:not(.leaving)[data-kind="file"]').evaluate_all("els => els.map(e => e.dataset.id)"))
    check("and the two files its steps point at", files == [f"{R}.limits", f"{R}.note-template"], str(files))
    check("the drawer is closed until a unit is opened", page.locator("#drawer").is_hidden())

    press(page, f"{R}.skill/steps#5")
    page.wait_for_selector("#drawer:not([hidden])")
    drawer = page.locator("#drawer")
    check("opening a step shows its text", "Keep the note inside the length" in drawer.locator(".unit-text").inner_text())
    check("and what kind of thing it is", "规则" in drawer.locator(".unit-chips").inner_text() and "可改" in drawer.locator(".unit-chips").inner_text())
    group = drawer.locator('.ref-group[data-type="number"]')
    check("its reference is grouped as 数字来自", group.count() == 1 and "数字来自" in group.inner_text() and group.locator("button.ref-item").count() == 1, drawer.inner_text()[:200])
    check("no flat list of every reference", drawer.locator(".ref-group").count() == 1)

    group.locator("button.ref-item").click()
    page.wait_for_selector(f'#map g.node.center:not(.leaving)[data-id="{R}.limits/1-length"]')
    check("following a reference moves the map there", page.locator('#map g.node.child:not(.leaving)[data-kind="rule"]').count() == 3)
    check("and the drawer follows", "1. Length" in drawer.locator(".unit-title").inner_text())
    back = drawer.locator('.ref-group[data-type="number"]')
    check("the target lists who uses its numbers", "用它的数字" in back.inner_text() and back.locator("button.ref-item").count() == 1, drawer.inner_text()[:300])

    page.keyboard.press("Escape")
    check("Escape closes the drawer", drawer.is_hidden())

    page.fill("#map-search", "venue")
    page.wait_for_selector("#search-results button")
    check("search lists matches", page.locator("#search-results button").count() >= 1)
    page.locator("#search-results button").first.click()
    page.wait_for_selector("#drawer:not([hidden])")
    check("a search result opens", "venue" in drawer.inner_text().lower())
    page.locator("#drawer .drawer-close").click()
    check("the close button closes the drawer", drawer.is_hidden())
    page.locator("#map-up").click()
    check("there is a way back up", page.locator("#map g.node.center:not(.leaving)").get_attribute("data-id") != f"{R}.venues")
    context.close()


def test_labels_clear_the_drawer(browser):
    context = new_context(browser)
    page = open_page(context)
    page.wait_for_selector("#map g.node.center:not(.leaving)")
    page.locator("#map-search").fill("Keep the note")
    page.locator("#search-results .search-hit").first.click()
    page.wait_for_selector("#drawer:not([hidden])")
    page.wait_for_timeout(700)
    over = page.evaluate("""() => {
      const edge = document.getElementById('drawer').getBoundingClientRect().left;
      const field = document.getElementById('map-wrap').getBoundingClientRect();
      return [...document.querySelectorAll('#map g.node:not(.leaving) text')]
        .map(t => t.getBoundingClientRect()).filter(r => r.width && (r.right > edge + 0.5 || r.left < field.left - 0.5)).length;
    }""")
    check("with the drawer open no label runs under it or off the map", over == 0, f"{over} labels clipped")
    context.close()


def test_hostile_text(browser):
    context = new_context(browser, example="hostile.json")
    page = open_page(context)
    page.wait_for_selector("#map g.node.center:not(.leaving)")
    links = []                                                        # every link any drawer showed
    for target in page.locator("#map g.node.child:not(.leaving)").evaluate_all("els => els.map(e => e.dataset.id)"):
        press(page, target)
        page.wait_for_timeout(700)
        for unit in page.locator('#map g.node.child:not(.leaving)[data-kind="rule"]').evaluate_all("els => els.map(e => e.dataset.id)"):
            press(page, unit)
            page.wait_for_selector("#drawer:not([hidden])")
            links += page.locator("#drawer .unit-text a").evaluate_all("els => els.map(e => [e.getAttribute('href'), e.target, e.rel])")
        page.locator("#map-up").click()
        page.wait_for_timeout(700)
    check("nothing in a skill's text runs", page.evaluate("window.__pwned") is None, str(page.evaluate("window.__pwned")))
    check("no script or frame reaches the page", page.locator("#drawer script, #drawer iframe, #map script").count() == 0)
    check("the good link is shown and no javascript: link survives", links and all((h or "").startswith("https://") for h, _, _ in links), str(links))
    check("a link in a unit opens elsewhere and keeps the page", links and all(t == "_blank" and "noopener" in r for _, t, r in links), str(links))
    check("a 400-character heading does not widen the page", page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"))
    drawer_scroll = page.evaluate("(() => { const d = document.getElementById('drawer'); return d.scrollWidth <= d.clientWidth + 1; })()")
    check("nor the drawer", drawer_scroll)
    context.close()


def test_big_workspace(browser):
    context = new_context(browser, example="big.json")
    page = open_page(context)
    page.wait_for_selector("#map g.node.center:not(.leaving)")
    ready = page.evaluate("performance.getEntriesByName('map-ready')[0].startTime")
    check("5,000 units: the map is up within a second", ready < 1000, f"{ready:.0f} ms")
    check("the skill's 50 sections are paged, not all drawn", page.locator("#map g.node:not(.leaving)").count() < 200, str(page.locator("#map g.node:not(.leaving)").count()))
    page.locator('#map g.node.child:not(.leaving)[data-kind="section"] .shape').first.click()
    page.wait_for_timeout(800)
    check("a section of 100 rules draws fewer than 200 bubbles", page.locator("#map g.node:not(.leaving)").count() < 200, str(page.locator("#map g.node:not(.leaving)").count()))
    more = page.locator("#map g.node.more:not(.leaving)")
    check("and offers the rest", more.count() == 1 and "还有" in (more.text_content() or ""), (more.text_content() or "") if more.count() else "none")
    before = page.locator('#map g.node.child:not(.leaving)[data-kind="rule"]').first.get_attribute("data-id")
    more.locator(".shape").click()
    page.wait_for_timeout(800)
    check("which turns the page", page.locator('#map g.node.child:not(.leaving)[data-kind="rule"]').first.get_attribute("data-id") != before)
    context.close()


FIX = ROOT / "test/page/fixtures"
NO_IDB = "Object.defineProperty(window, 'indexedDB', { value: undefined });"


def names(page):
    return page.locator("#bar .bar-skill-name").all_inner_texts()


def give(page, fixture):
    """Hand a file to the page the way the picker does."""
    page.locator("#switch-skill").click()
    page.wait_for_selector("#dialog-root .dialog")
    page.set_input_files("#pick-file", str(FIX / fixture))


def test_own_skill(browser):
    context = new_context(browser)
    page = open_page(context)
    page.wait_for_selector("#map g.node.center:not(.leaving)")
    page.wait_for_selector('html[data-save="idle"]')
    check("nothing to report on a first visit", page.locator("#notices .notice").count() == 0, page.locator("#notices").inner_text())

    give(page, "not-a-skill.zip")
    page.wait_for_selector("#dialog-root .dialog-error:not(:empty)")
    error = page.locator("#dialog-root .dialog-error").inner_text()
    check("a folder that is not a skill is refused with the reason", "SKILL.md" in error and "skill.md" in error, error)
    check("and the example stays", names(page) == ["reading-notes"])
    page.keyboard.press("Escape")
    check("Escape closes the dialog", page.locator("#dialog-root .dialog").count() == 0)

    give(page, "two-skills.zip")
    page.wait_for_selector('#bar [data-skill="beta"]')
    check("an archive with two skills opens both", names(page) == ["alpha", "beta"], str(names(page)))
    check("the example is replaced without a question", page.locator("#dialog-root .dialog").count() == 0)
    check("a switcher appears", page.locator("#skill-tabs").is_visible() and page.locator("#skill-tabs .tab").count() == 2)
    note = page.locator("#notices").inner_text()
    check("what was left out is counted", "1 个文件" in note and "notes-to-self" not in note, note)
    page.locator('#skill-tabs .tab[data-skill="beta"]').click()
    page.wait_for_selector('#map g.node.center:not(.leaving)[data-id="beta"]')
    press(page, "beta.skill/rules")
    page.wait_for_selector("#drawer:not([hidden])")
    check("a reference to the other skill is grouped as 交给", "交给" in page.locator("#drawer").inner_text())
    page.locator("#drawer button.ref-item").first.click()
    page.wait_for_selector('#map g.node.center:not(.leaving)[data-id="alpha"]')
    check("and following it switches skill", page.locator('#skill-tabs .tab[aria-pressed="true"]').inner_text() == "alpha")
    page.wait_for_selector('html[data-save="idle"]')

    page.reload()
    page.wait_for_selector('#bar [data-skill="beta"]')
    check("after a reload both are still there", names(page) == ["alpha", "beta"])

    give(page, "second.skill")
    page.wait_for_selector("#confirm-replace")
    check("replacing your own skill asks first, naming it", "alpha" in page.locator("#dialog-root .dialog").inner_text())
    page.locator("#cancel-replace").click()
    check("declining keeps it", names(page) == ["alpha", "beta"] and page.locator("#dialog-root .dialog").count() == 0)
    give(page, "second.skill")
    page.locator("#confirm-replace").click()
    page.wait_for_selector('#bar [data-skill="gamma"]')
    check("agreeing replaces it", names(page) == ["gamma"])

    page.locator("#switch-skill").click()
    page.locator("#back-to-example").click()
    page.locator("#confirm-replace").click()
    page.wait_for_selector('#bar [data-skill="reading-notes"]')
    page.wait_for_selector('html[data-save="idle"]')
    page.reload()
    page.wait_for_selector("#bar [data-skill]")
    check("going back to the example is remembered too", names(page) == ["reading-notes"])

    page.locator("#switch-skill").click()
    page.set_input_files("#pick-folder", str(FIX / "folder"))
    page.wait_for_selector('#bar [data-skill="delta"]')
    check("a picked folder opens", names(page) == ["delta"])

    page.evaluate("""async () => {
      const bytes = new Uint8Array(await (await fetch('/test/page/fixtures/second.skill')).arrayBuffer());
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], 'second.skill'));
      document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }""")
    page.wait_for_selector("#confirm-replace")
    page.locator("#confirm-replace").click()
    page.wait_for_selector('#bar [data-skill="gamma"]')
    check("a file dropped on the page opens too", names(page) == ["gamma"])
    context.close()


def test_storage_fallbacks(browser):
    # signed out: the database is absent, the browser's own storage takes over
    context = new_context(browser)
    page = open_page(context, "nodb")
    page.wait_for_selector("#map g.node.center:not(.leaving)")
    give(page, "second.skill")
    page.wait_for_selector('#bar [data-skill="gamma"]')
    page.wait_for_selector('#notices [data-notice="store"]')
    check("without the database the page says where things are kept", "这个浏览器" in page.locator('#notices [data-notice="store"]').inner_text())
    page.wait_for_selector('html[data-save="idle"]')
    page.reload()
    page.wait_for_selector("#bar [data-skill]")
    check("and keeps them there", names(page) == ["gamma"])
    context.close()

    # a viewer who may read but not write: the first save is refused, the browser takes over
    context = new_context(browser)
    page = open_page(context, "failwrite")
    page.wait_for_selector("#map g.node.center:not(.leaving)")
    give(page, "second.skill")
    page.wait_for_selector('#notices [data-notice="store"]')
    check("a refused save falls back to the browser", names(page) == ["gamma"] and "这个浏览器" in page.locator('#notices [data-notice="store"]').inner_text())
    page.wait_for_selector('html[data-save="idle"]')
    page.reload()
    page.wait_for_selector('html[data-save="idle"]')
    check("and the next visit finds it there, though the database is empty", names(page) == ["gamma"], str(names(page)))
    context.close()

    # neither works: say so, keep the page working, offer to try again
    context = new_context(browser)
    context.add_init_script(NO_IDB)
    page = open_page(context, "failwrite")
    page.wait_for_selector("#map g.node.center:not(.leaving)")
    give(page, "second.skill")
    page.wait_for_selector('#notices [data-notice="save-failed"]')
    failed = page.locator('#notices [data-notice="save-failed"]')
    check("when nothing can be saved the page says so", "没有保存成功" in failed.inner_text() and failed.locator("button").count() >= 1)
    check("and what is on screen stays", names(page) == ["gamma"])
    context.close()

    context = new_context(browser)
    context.add_init_script(NO_IDB)
    page = open_page(context, "nodb")
    page.wait_for_selector('#notices [data-notice="store"]')
    check("no storage at all: this visit only", "仅本次有效" in page.locator('#notices [data-notice="store"]').inner_text())
    context.close()

    # a store that never answers: the example is there at once, and the page stops waiting after ten seconds
    context = new_context(browser)
    page = context.new_page()
    page.set_default_timeout(5000)
    page.on("pageerror", lambda e: failures.append(f"page error: {e}"))
    page.clock.install()
    page.goto(ORIGIN + "/#slowdb")
    page.wait_for_selector("#map g.node.center:not(.leaving)")
    check("a silent database does not hold up the example", names(page) == ["reading-notes"])
    give(page, "second.skill")
    page.wait_for_selector('#bar [data-skill="gamma"]')
    page.clock.run_for(11000)
    page.wait_for_selector('#notices [data-notice="store"]')
    check("after ten seconds the page stops waiting and keeps what was opened meanwhile", names(page) == ["gamma"] and "这个浏览器" in page.locator('#notices [data-notice="store"]').inner_text())
    context.close()

    # a saved workspace with a piece missing
    context = new_context(browser)
    page = open_page(context)
    page.wait_for_selector("#map g.node.center:not(.leaving)")
    give(page, "second.skill")
    page.wait_for_selector('#bar [data-skill="gamma"]')
    page.wait_for_selector('html[data-save="idle"]')
    damage(page, "ws.f.", browser_too=False)
    page.reload()
    page.wait_for_selector('html[data-save="idle"]')
    check("the browser's copy covers for a damaged database copy", names(page) == ["gamma"] and page.locator('#notices [data-notice="load-failed"]').count() == 0)
    damage(page, "ws.f.")
    page.reload()
    page.wait_for_selector('#notices [data-notice="load-failed"]')
    check("a damaged save opens the example and says so", names(page) == ["reading-notes"] and "读不出来" in page.locator('#notices [data-notice="load-failed"]').inner_text())
    context.close()


def test_guide_and_suggestions(browser):
    context = new_context(browser)
    page = open_page(context)
    page.wait_for_selector("#talk .guide")
    steps = page.locator("#talk .guide li")
    check("a first visit shows three steps", steps.count() == 3, str(steps.count()))
    check("the first step is the live one", "now" in (steps.nth(0).get_attribute("class") or "") and "说一句" in steps.nth(0).inner_text())
    check("the other two wait their turn", all("next" in (steps.nth(i).get_attribute("class") or "") for i in (1, 2)) and "下一版" not in page.locator("#talk .guide").inner_text())
    check("an empty list invites a first suggestion", "还没有建议" in page.locator("#talk .suggestions").inner_text())
    send = page.locator("#send-suggestion")
    check("nothing to send yet", send.is_disabled())
    page.locator("#suggestion-box").fill("   \n ")
    check("whitespace cannot be sent", send.is_disabled())
    page.locator("#suggestion-box").fill("字" * 2001)
    check("an over-long suggestion is refused with its length", send.is_disabled() and "2,001" in page.locator("#talk .composer-error").inner_text())

    ready = page.locator("#talk .guide .ready")
    check("the example comes with two suggestions to try", ready.count() == 2, str(ready.count()))
    ready.first.click()
    box = page.locator("#suggestion-box").input_value()
    check("clicking one fills the box", box == "把第 5 步和第 6 步合成一步", box)
    check("and clears the complaint", page.locator("#talk .composer-error").inner_text() == "" and send.is_enabled())
    send.click()
    page.wait_for_selector("#thread")
    check("sending opens the suggestion as a thread", "把第 5 步和第 6 步合成一步" in page.locator("#thread .turn-user").first.inner_text())
    check("the box is cleared", page.locator("#suggestion-box").input_value() == "")
    check("nothing claims an analysis that has not run", "已记下" not in page.inner_text("#talk") and page.locator("#thread .turn-claude").count() == 0)
    page.locator("#thread-back").click()
    first = page.locator("#talk .suggestion").first.inner_text()
    check("back in the list it reads as not analysed yet", "把第 5 步和第 6 步合成一步" in first and "未分析" in first, first)
    check("the guide stays until something has landed", page.locator("#talk .guide").count() == 1)

    page.locator("#suggestion-box").fill("<img src=x onerror=alert(1)> 第二条")
    page.keyboard.press("Control+Enter")
    page.wait_for_selector("#thread")
    page.locator("#thread-back").click()
    page.wait_for_function("document.querySelectorAll('#talk .suggestion').length === 2")
    texts = page.locator("#talk .suggestion .suggestion-text").all_inner_texts()
    check("the newest is on top, shown as typed", texts[0] == "<img src=x onerror=alert(1)> 第二条" and page.locator("#talk .suggestion img").count() == 0, str(texts))

    page.wait_for_selector('html[data-save="idle"]')
    page.reload()
    page.wait_for_selector("#talk .suggestion")
    check("after a reload the suggestions are still listed", page.locator("#talk .suggestion").count() == 2)

    page.locator("#open-help").click()
    page.wait_for_selector("#dialog-root .guide")
    text = page.locator("#dialog-root .dialog").inner_text()
    check("help brings the three steps back", page.locator("#dialog-root .guide li").count() == 3)
    check("and explains the zones", all(w in text for w in ("对话", "结构", "改动")))
    check("and all six reference labels", all(w in text for w in ("要先读", "数字来自", "受它约束", "交给", "产物", "提到")), text)
    page.keyboard.press("Escape")

    give(page, "second.skill")
    page.wait_for_selector('#bar [data-skill="gamma"]')
    check("suggestions written for the example go with it", page.locator("#talk .suggestion").count() == 0)
    check("your own skill gets no ready-made suggestions", page.locator("#talk .ready").count() == 0)
    context.close()

    # the guide can be put away without writing anything
    context = new_context(browser)
    page = open_page(context)
    page.wait_for_selector("#talk .guide")
    page.locator("#guide-done").click()
    check("the guide can be dismissed", page.locator("#talk .guide").count() == 0)
    page.wait_for_selector('html[data-save="idle"]')
    page.reload()
    page.wait_for_selector("#map g.node.center:not(.leaving)")
    page.wait_for_selector('html[data-save="idle"]')
    check("and stays dismissed", page.locator("#talk .guide").count() == 0)
    context.close()


DAMAGE_DB = """(prefix) => { const all = JSON.parse(localStorage.getItem('mock-claude-db')); const k = Object.keys(all).find(k => k.includes('/' + prefix)); delete all[k]; localStorage.setItem('mock-claude-db', JSON.stringify(all)); }"""
DAMAGE_BROWSER = """(prefix) => new Promise((resolve, reject) => {
  const req = indexedDB.open('skill-manager:u_test', 1);
  req.onsuccess = () => { const tx = req.result.transaction('docs', 'readwrite'); const store = tx.objectStore('docs');
    const keys = store.getAllKeys(); keys.onsuccess = () => keys.result.filter(k => k.startsWith(prefix)).forEach(k => store.delete(k));
    tx.oncomplete = () => { req.result.close(); resolve(); }; tx.onerror = () => reject(tx.error); };
  req.onerror = () => reject(req.error); })"""


def damage(page, prefix, browser_too=True):
    """Remove a saved document from the database copy and, unless told otherwise, from the browser copy."""
    page.evaluate(DAMAGE_DB, prefix)
    if browser_too:
        page.evaluate(DAMAGE_BROWSER, prefix)


def db_meta(page):
    return page.evaluate("(JSON.parse(localStorage.getItem('mock-claude-db') || '{}'))['data/users/u_test/ws.meta'] || null")


def revisit(page, flag=""):
    page.goto(ORIGIN + "/" + (("#" + flag) if flag else ""))
    page.reload()


def test_saved_work_is_safe(browser):
    context = new_context(browser)
    page = open_page(context)
    page.wait_for_selector('html[data-save="idle"]')
    give(page, "two-skills.zip")
    page.wait_for_selector('#bar [data-skill="beta"]')
    page.wait_for_selector('html[data-save="idle"]')

    # a small action while the saved copy is still loading does not throw it away
    revisit(page, "slowread")
    page.wait_for_selector("#talk .guide")
    check("while loading, the example is on screen", names(page) == ["reading-notes"])
    page.locator("#guide-done").click()
    page.wait_for_selector('#bar [data-skill="beta"]', timeout=8000)
    page.wait_for_selector('html[data-save="idle"]')
    meta = db_meta(page)
    check("closing the guide while loading keeps the saved skill", names(page) == ["alpha", "beta"] and meta and meta["source"] == "own", str(meta and meta["source"]))
    check("and the guide stays closed", page.locator("#talk .guide").count() == 0 and meta["guideDone"] is True)

    # opening something while the saved copy loads: the page asks which to keep
    revisit(page, "slowread")
    page.wait_for_selector("#map g.node.center:not(.leaving)")
    give(page, "second.skill")
    page.wait_for_selector("#keep-saved", timeout=8000)
    check("opening a skill while loading asks which to keep, naming both", all(n in page.locator("#dialog-root .dialog").inner_text() for n in ("alpha", "gamma")))
    check("and saves nothing until answered", db_meta(page)["source"] == "own" and "alpha" in str(db_meta(page)))
    page.locator("#keep-saved").click()
    page.wait_for_selector('#bar [data-skill="beta"]')
    page.wait_for_selector('html[data-save="idle"]')
    check("keeping the saved copy brings it back", names(page) == ["alpha", "beta"])

    # a saved copy that does not open is left alone
    damage(page, "ws.r.")
    revisit(page)
    page.wait_for_selector('#notices [data-notice="load-failed"]')
    before = page.evaluate("Object.keys(JSON.parse(localStorage.getItem('mock-claude-db'))).sort().join()")
    page.locator("#suggestion-box").fill("written after the failure")
    page.locator("#send-suggestion").click()
    page.wait_for_timeout(300)
    after = page.evaluate("Object.keys(JSON.parse(localStorage.getItem('mock-claude-db'))).sort().join()")
    check("after a failed load nothing is written over the saved copy", before == after)
    note = page.locator('#notices [data-notice="load-failed"]').inner_text()
    check("and the notice says the copy is untouched and how to let go of it", "没有改动" in note and page.locator('#notices [data-notice="load-failed"] button', has_text="丢弃").count() == 1, note)
    page.locator('#notices [data-notice="load-failed"] button', has_text="丢弃").click()
    page.wait_for_selector('html[data-save="idle"]')
    check("discarding it saves what is on screen", db_meta(page)["source"] == "example" and "written after the failure" in page.inner_text("#talk"))

    # two tabs on one account
    give(page, "two-skills.zip")
    page.wait_for_selector('#bar [data-skill="beta"]')
    page.wait_for_selector('html[data-save="idle"]')
    other = open_page(context)
    other.wait_for_selector('#bar [data-skill="beta"]')
    other.wait_for_selector('html[data-save="idle"]')
    give(page, "second.skill")
    page.locator("#confirm-replace").click()
    page.wait_for_selector('#bar [data-skill="gamma"]')
    page.wait_for_selector('html[data-save="idle"]')
    other.locator("#suggestion-box").fill("from the other tab")
    other.locator("#send-suggestion").click()
    other.wait_for_selector('#notices [data-notice="conflict"]')
    check("a second tab that would overwrite the first stops and says so", "另一个标签页" in other.locator('#notices [data-notice="conflict"]').inner_text())
    check("and the first tab's save stands", "gamma" in str(db_meta(page)))
    other.reload()
    other.wait_for_selector('#bar [data-skill="gamma"]')
    check("reloading the second tab shows what the first saved", names(other) == ["gamma"])
    context.close()


def test_narrow_search(browser):
    context = new_context(browser, width=390, height=800)
    page = open_page(context)
    page.wait_for_selector("#map g.node.center:not(.leaving)")
    page.locator("#map-search").fill("note")
    page.wait_for_selector("#search-results .search-hit")
    box = page.locator("#search-results").bounding_box()
    check("at 390 the search results fit on screen", box["x"] >= 0 and box["x"] + box["width"] <= 390, str(box))
    context.close()


def test_fonts_are_local(browser):
    context = new_context(browser)
    page = open_page(context)
    page.wait_for_selector("#map g.node.center:not(.leaving)")
    found = page.evaluate("""Promise.all(['16px "Schibsted Grotesk"', '600 16px "Schibsted Grotesk"', '16px Newsreader', 'italic 16px Newsreader']
      .map(f => document.fonts.load(f, '中文 Abc'))).then(r => r.map(x => x.length))""")
    check("the two typefaces load from the page's own files", all(n > 0 for n in found), str(found))
    context.close()


import json


def replies(*names_or_steps):
    """Init script that scripts what the page's Claude will answer, in order. A name picks a reply from
    test/helpers/replies.js; a dict is a step as mock-claude.js reads it."""
    table = json.loads((FIX / "replies.json").read_text(encoding="utf-8"))
    steps = [{"text": table[x]} if isinstance(x, str) else ({**x, "text": table[x["text"]]} if isinstance(x.get("text"), str) and x["text"] in table else x) for x in names_or_steps]
    return "window.__replies = " + json.dumps(steps, ensure_ascii=False) + ";"


def start_thread(page, text=None, ready=0):
    """Write a suggestion (or take a ready one) and land in its thread."""
    page.wait_for_selector("#talk .composer")
    if text is None:
        page.locator("#talk .guide .ready").nth(ready).click()
    else:
        page.locator("#suggestion-box").fill(text)
    page.locator("#send-suggestion").click()
    page.wait_for_selector("#thread")


def scripted(browser, *steps, flag="", **kw):
    context = new_context(browser, **kw)
    context.add_init_script(replies(*steps))
    page = open_page(context, flag)
    page.wait_for_selector('html[data-save="idle"]')
    return context, page


def test_conversation(browser):
    context, page = scripted(browser, "MERGE_5_6")
    start_thread(page)
    check("before the first analysis the page says whose usage it is", "用量" in page.locator("#thread .talk-consent").inner_text())
    page.locator("#tier").select_option("complex")
    page.locator("#analyse").click()
    page.wait_for_selector("#thread .turn-claude")
    check("Claude's words appear in the thread", "合成了一步" in page.locator("#thread .turn-claude").inner_text())
    check("one call, at the tier chosen, uncached", page.evaluate("[window.__sampleCalls, window.__sampleOpts[0].modelTier, window.__sampleOpts[0].cache]") == [1, "complex", False])
    check("the whole skill went with it", "[reading-notes.skill/steps#5]" in page.evaluate("window.__sampleInputs[0][0].content"))
    page.locator("#thread-back").click()
    check("the list says there is a change list", "有改动清单" in page.locator("#talk .suggestion").first.inner_text())
    page.wait_for_selector('html[data-save="idle"]')
    page.reload()
    page.wait_for_selector("#talk .suggestion")
    check("a reload keeps the state", "有改动清单" in page.locator("#talk .suggestion").first.inner_text())
    page.locator("#talk .suggestion .suggestion-open").first.click()
    page.wait_for_selector("#thread .turn-claude")
    check("and the conversation", page.locator("#thread .turn").count() == 2)
    context.close()

    # a question comes back; the answer goes out with the next turn
    context, page = scripted(browser, "ASK_HOW_MANY", "LIMIT_150")
    start_thread(page, ready=1)
    page.locator("#analyse").click()
    page.wait_for_selector("#thread .turn-asks li")
    check("a question only the owner can answer is shown as one", "25 词" in page.locator("#thread .turn-asks").inner_text())
    page.locator("#thread-back").click()
    check("the list says it waits for an answer", "等你回答" in page.locator("#talk .suggestion").first.inner_text())
    page.locator("#talk .suggestion .suggestion-open").first.click()
    check("an empty follow-up cannot be sent", page.locator("#send-followup").is_disabled())
    page.locator("#followup").fill("不用，只改这一条")
    page.locator("#send-followup").click()
    page.wait_for_function("document.querySelectorAll('#thread .turn-claude').length === 2")
    sent = page.evaluate("window.__sampleInputs[1].map(m => m.role + ':' + m.content.slice(0, 40))")
    check("the answer and the question travel with the second call", len(sent) == 3 and sent[1].startswith("assistant:") and "不用，只改这一条" in page.evaluate("window.__sampleInputs[1][2].content"), str(sent))
    check("the follow-up box is cleared", page.locator("#followup").input_value() == "")
    context.close()

    # a view that cannot call Claude
    context, page = scripted(browser, "MERGE_5_6", flag="nosample")
    start_thread(page)
    check("without Claude the thread says why and offers no analysis", "不能调用 Claude" in page.locator("#thread").inner_text() and page.locator("#analyse").count() == 0 and page.locator("#send-followup").count() == 0)
    context.close()

    # consent declined, then a reply that never ends, then two fast clicks
    context, page = scripted(browser, {"error": {"code": "not_granted", "message": "no"}}, {"hang": True}, {"delayMs": 300, "text": "MERGE_5_6"})
    start_thread(page)
    page.locator("#analyse").click()
    page.wait_for_selector("#thread .turn-error")
    check("a declined consent says how to allow, and the question stays", "允许" in page.locator("#thread .turn-error").inner_text() and page.locator("#thread .turn-user").count() == 1)
    page.locator("#analyse").click()
    page.wait_for_selector("#stop")
    check("while Claude works the page says so and nothing else can be sent", "正在分析" in page.locator("#thread .talk-progress").inner_text() and page.locator("#analyse").count() == 0)
    page.locator("#stop").click()
    page.wait_for_function("document.querySelectorAll('#thread .turn-error').length === 2")
    check("stop gives the controls back", "已停止" in page.locator("#thread .turn-error").last.inner_text() and page.locator("#analyse").is_enabled())
    before = page.evaluate("window.__sampleCalls")
    page.locator("#analyse").dblclick()
    page.wait_for_selector("#thread .turn-claude")
    check("two fast clicks are one call", page.evaluate("window.__sampleCalls") == before + 1)
    context.close()

    # the skill is replaced while a reply is on its way
    context, page = scripted(browser, {"delayMs": 1200, "text": "MERGE_5_6"})
    start_thread(page)
    page.locator("#analyse").click()
    page.wait_for_selector("#stop")
    give(page, "second.skill")
    page.wait_for_selector('#bar [data-skill="gamma"]')
    page.wait_for_timeout(1600)
    page.wait_for_selector('html[data-save="idle"]')
    meta = db_meta(page)
    check("a reply for a skill that is gone is not applied", names(page) == ["gamma"] and page.locator("#talk .suggestion").count() == 0 and meta["changeSets"] == [] and meta.get("threads") == [], str(meta.get("threads")))
    context.close()

    # what Claude says is text
    context, page = scripted(browser, "HOSTILE")
    start_thread(page)
    page.locator("#analyse").click()
    page.wait_for_selector("#thread .turn-claude")
    check("markup in Claude's words runs nothing", page.evaluate("window.__pwned") is None and page.locator("#talk img, #talk script, #talk b").count() == 0)
    check("and is shown as typed", "<img src=x" in page.locator("#thread .turn-claude").inner_text())
    context.close()


def analysed(browser, *steps, flag="", text=None, ready=0, **kw):
    """A page whose first suggestion has been analysed with the first scripted reply."""
    context, page = scripted(browser, *steps, flag=flag, **kw)
    start_thread(page, text=text, ready=ready)
    page.locator("#analyse").click()
    page.wait_for_selector("#zone-changes .op-card")
    return context, page


UNZIP = """async () => {
  const last = window.__saved[window.__saved.length - 1];
  const zip = await JSZip.loadAsync(last.bytes);
  const out = {};
  for (const f of Object.values(zip.files)) if (!f.dir) out[f.name] = await f.async('string');
  return { filename: last.filename, files: out };
}"""
EXAMPLE_FILE = "async path => (JSON.parse(await (await fetch('app/example.json')).text())).files[path].text"
units = lambda page: page.locator("#bar .bar-skill-size").first.inner_text()
words = lambda page: page.locator("#bar .budget .budget-count").first.inner_text()


def test_changes(browser):
    context, page = analysed(browser, "MERGE_5_6")
    zone = page.locator("#zone-changes")
    check("the change zone appears with its purpose", zone.locator(".zone-purpose").inner_text().strip() != "")
    card = zone.locator(".op-card")
    text = card.first.inner_text()
    check("one card: kind, both steps before, the merged step after", card.count() == 1 and "合并" in text and "Keep the note inside the length" in text and "Quote the paper only" in text and "quote count in §2" in text, text[:300])
    check("with its word change", "词" in card.locator(".op-delta").inner_text() and "-" in card.locator(".op-delta").inner_text().replace("−", "-"))
    check("Claude's understanding heads the list", "合并" in zone.locator(".changes-understanding").inner_text())
    check("nothing can land before something is accepted", page.locator("#land").is_disabled() and "还没有采纳" in zone.locator(".blockers").inner_text())
    before_words, before_units = words(page), units(page)
    card.locator(".accept").click()
    check("accepting enables landing and counts", page.locator("#land").is_enabled() and "落地 1 处" in page.locator("#land").inner_text())
    check("the top bar has not moved yet", words(page) == before_words)
    page.wait_for_selector('html[data-save="idle"]')
    page.reload()
    page.wait_for_selector("#talk .suggestion")
    page.locator("#talk .suggestion .suggestion-open").first.click()
    page.wait_for_selector("#zone-changes .op-card")
    check("a decision survives a reload", page.locator('#zone-changes .op-card[data-decision="accept"]').count() == 1 and page.locator("#land").is_enabled())

    page.locator("#land").dblclick()
    page.wait_for_selector("#zone-changes .history-entry")
    check("two clicks land once", zone.locator(".history-entry").count() == 1)
    check("the skill is one unit and some words smaller", units(page) != before_units and words(page) != before_words, f"{units(page)} {words(page)}")
    check("the thread reads as landed", page.locator('#thread[data-state="landed"]').count() == 1 and zone.locator(".op-card").count() == 0)
    zone.locator(".download-skill").first.click()
    page.wait_for_function("window.__saved.length === 1")
    got = page.evaluate(UNZIP)
    skill_md = got["files"].get("reading-notes/SKILL.md", "")
    check("the download is the skill's folder as a zip", got["filename"] == "reading-notes.zip" and len(got["files"]) == 5 and all(k.startswith("reading-notes/") for k in got["files"]), str(list(got["files"])))
    check("and holds the landed text", "quote count in §2" in skill_md and "6. Quote the paper only" not in skill_md)

    zone.locator(".history-entry .undo").click()
    page.wait_for_selector("#zone-changes .op-card")
    check("undo puts the words and units back", units(page) == before_units and words(page) == before_words)
    check("and the list is open again with its decision", page.locator('#zone-changes .op-card[data-decision="accept"]').count() == 1 and page.locator('#thread[data-state="draft"]').count() == 1)
    zone.locator(".download-skill").first.click()
    page.wait_for_function("window.__saved.length === 2")
    again = page.evaluate(UNZIP)["files"]["reading-notes/SKILL.md"]
    check("after undo the file is the original, byte for byte", again == page.evaluate(EXAMPLE_FILE, "reading-notes/SKILL.md"))
    page.wait_for_selector('html[data-save="idle"]')
    page.reload()
    page.wait_for_selector("#zone-changes .history-entry")
    check("history survives a reload and says it was undone", "已撤销" in page.locator("#zone-changes .history-entry").inner_text())

    # the drawer shares the right column; replacing the skill now asks
    page.locator("#talk .suggestion .suggestion-open").first.click()
    page.wait_for_selector("#zone-changes .op-card")
    page.locator("#zone-changes .op-card .op-where").first.click()
    page.wait_for_selector("#zone-changes #drawer:not([hidden])")
    check("a unit opens over the change list, not over the map", page.locator("#map-wrap #drawer").count() == 0)
    page.keyboard.press("Escape")
    give(page, "second.skill")
    page.wait_for_selector("#confirm-replace")
    check("replacing a skill that has a change list asks first", "改动" in page.locator("#dialog-root .dialog").inner_text())
    page.locator("#cancel-replace").click()
    context.close()

    # what code finds is what the card says
    context, page = analysed(browser, "INVENTED_ID")
    bad = page.locator('#zone-changes .op-card[data-status="void"]')
    check("an invented id is void, explained, and cannot be accepted", bad.count() == 1 and "编号" in bad.inner_text() and bad.locator(".accept").count() == 0)
    page.locator("#accept-all").click()
    check("accept-all takes only what may land", "落地 1 处" in page.locator("#land").inner_text() and page.locator("#land").is_enabled())
    context.close()

    context, page = analysed(browser, "OVER_BUDGET")
    page.locator("#accept-all").click()
    blockers = page.locator("#zone-changes .blockers").inner_text()
    check("a list that overshoots the budget cannot land and says which group", page.locator("#land").is_disabled() and "reading-notes" in blockers and "超出" in blockers, blockers)
    page.locator('#zone-changes .op-card[data-op="op1"] .reject').click()
    check("rejecting the op that overshoots lets the rest land", page.locator("#land").is_enabled() and "落地 1 处" in page.locator("#land").inner_text())
    context.close()

    context, page = analysed(browser, "HOSTILE")
    check("markup in a change list runs nothing", page.evaluate("window.__pwned") is None and page.locator("#zone-changes script, #zone-changes img, #zone-changes iframe").count() == 0)
    check("and does not widen the page or the zone", page.evaluate("document.documentElement.scrollWidth <= window.innerWidth && (z => z.scrollWidth <= z.clientWidth + 1)(document.querySelector('#zone-changes .zone-body'))"))
    for width in (1024, 390):
        page.set_viewport_size({"width": width, "height": 800})
        page.wait_for_timeout(150)
        check(f"with a change list open nothing scrolls sideways at {width}", page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"))
    context.close()

    # governed: export only
    context, page = analysed(browser, "MERGE_AND_LIMIT", example="governed.json")
    held = page.locator('#zone-changes .op-card[data-status="held"]')
    check("a guarded number is held for the owner", held.count() == 1 and "主人" in held.inner_text() and held.locator(".accept").count() == 0)
    check("a governed skill has no land button", page.locator("#land").count() == 0 and page.locator("#export-list").count() == 1)
    check("a governed list can be exported as it stands, even before anything is accepted", page.locator("#export-list").is_enabled())
    before_words = words(page)
    page.locator('#zone-changes .op-card[data-status="ok"] .accept').click()
    page.locator("#export-list").click()
    page.wait_for_function("window.__saved.length === 1")
    exported = page.evaluate("(() => { const s = window.__saved[0]; const b = JSON.parse(new TextDecoder().decode(s.bytes)); return [s.filename, b.changeSets.map(c => [c.status, c.ops.length]), Object.keys(b.files).length]; })()")
    check("export saves the list with the accepted and the held op", exported[0].endswith("-changes.json") and exported[1] == [["exported", 2]] and exported[2] == 5, str(exported))
    check("and changes no file", words(page) == before_words and page.locator('#thread[data-state="exported"]').count() == 1)
    context.close()

    context, page = scripted(browser, "NOTHING_BLOCKED", example="governed.json")
    start_thread(page, text="补一个等待期限")
    page.locator("#analyse").click()
    page.wait_for_selector("#zone-changes .changes-empty")
    text = page.locator("#zone-changes").inner_text()
    check("a reply that proposes nothing shows why", "没有提出改动" in text and "数字要主人来定" in text and "定下天数" in text, text[:200])
    page.locator("#export-list").click()
    page.wait_for_function("window.__saved.length === 1")
    empty = page.evaluate("(() => { const b = JSON.parse(new TextDecoder().decode(window.__saved[0].bytes)); const c = b.changeSets[0]; return [c.ops.length, c.blocked.length, c.status]; })()")
    check("and can still be exported for the owner", empty == [0, 1, "exported"], str(empty))
    context.close()

    # no way to save: copy instead
    context, page = analysed(browser, "MERGE_5_6", flag="nodownload")
    page.locator("#zone-changes .op-card .accept").click()
    page.locator("#land").click()
    page.wait_for_selector("#zone-changes .download-skill")
    page.locator("#zone-changes .download-skill").first.click()
    page.wait_for_selector("#dialog-root .copy-fallback")
    dialog = page.locator("#dialog-root .dialog").inner_text()
    check("without downloads the changed file can be copied", "reading-notes/SKILL.md" in dialog and page.locator("#dialog-root .copy-file").count() == 1 and "不能" in dialog, dialog[:160])
    page.locator("#dialog-root .copy-file").click()
    page.wait_for_selector("#dialog-root .copy-manual:not([hidden])")
    check("where the clipboard is refused too, the text is shown to copy by hand", "quote count in §2" in page.locator("#dialog-root .copy-manual").input_value())
    context.close()

    context = new_context(browser)
    context.add_init_script(replies("LIMIT_150") + "Object.defineProperty(navigator, 'clipboard', { value: { writeText: async t => { window.__clip = t; } } });")
    page = open_page(context)
    page.wait_for_selector('html[data-save="idle"]')
    start_thread(page, ready=1)
    page.locator("#analyse").click()
    page.wait_for_selector("#zone-changes .op-card")
    memory = page.locator("#zone-changes .memory li")
    check("what belongs in memory is listed, and the page says it writes none of it", memory.count() == 1 and "150 词以内" in memory.inner_text() and "不会写入" in page.locator("#zone-changes .memory").inner_text())
    memory.locator("button").click()
    check("and can be copied", "150 词以内" in (page.evaluate("window.__clip") or ""))
    page.evaluate("window.__downloadAnswer = 'declined'")
    page.locator("#zone-changes .op-card .accept").click()
    page.locator("#land").click()
    page.wait_for_selector("#zone-changes .download-skill")
    page.locator("#zone-changes .download-skill").first.click()
    page.wait_for_selector("#dialog-root .copy-fallback")
    check("a declined save says so and still offers the text", "取消" in page.locator("#dialog-root .dialog").inner_text() and "limits.md" in page.locator("#dialog-root .dialog").inner_text())
    context.close()

    # a list written before the skill changed
    context, page = scripted(browser, "MERGE_5_6", "REWRITE_5", {"delayMs": 800, "text": "MERGE_5_6"})
    start_thread(page)
    page.locator("#analyse").click()
    page.wait_for_selector("#zone-changes .op-card")
    page.locator("#thread-back").click()
    start_thread(page, text="把第 5 步写短")
    page.locator("#analyse").click()
    page.wait_for_selector('#zone-changes .op-card[data-op="op1"]')
    page.locator("#zone-changes .op-card .accept").click()
    page.locator("#land").click()
    page.wait_for_selector("#zone-changes .history-entry")
    page.locator("#thread-back").click()
    page.locator("#talk .suggestion .suggestion-open").nth(1).click()
    page.wait_for_selector("#zone-changes .op-card")
    stale = page.locator("#zone-changes .op-card").first
    check("an op written before its unit changed is void and says so", stale.get_attribute("data-status") == "void" and "已经变了" in stale.inner_text() and page.locator("#land").is_disabled())
    check("the page offers to analyse again", page.locator("#reanalyse").count() == 1)
    page.locator("#reanalyse").click()
    page.wait_for_selector("#stop")
    check("while Claude works, nothing can be landed or undone", page.locator("#zone-changes .undo").is_disabled())
    page.wait_for_selector('#zone-changes .op-card[data-status="ok"]')
    check("a fresh analysis gives a list that can land", page.locator("#zone-changes .op-card .accept").count() == 1)
    context.close()

    dark = new_context(browser, scheme="dark")
    dark.add_init_script(replies("MERGE_5_6"))
    page = open_page(dark)
    page.wait_for_selector('html[data-save="idle"]')
    start_thread(page)
    page.locator("#analyse").click()
    page.wait_for_selector("#zone-changes .op-card")
    ground = rgb_of(page, "#zone-changes", "backgroundColor")
    for name, selector in (("why", "#zone-changes .op-why"), ("kind", "#zone-changes .op-kind"), ("label", "#zone-changes .op-label"), ("Claude's words", "#thread .turn-claude .turn-text")):
        against = rgb_of(page, "#thread .turn-claude", "backgroundColor") if "turn" in selector else ground
        check(f"dark theme: {name} contrast at least 4.5", contrast(rgb_of(page, selector, "color"), against) >= 4.5)
    dark.close()


def test_impact_on_map(browser):
    context, page = analysed(browser, "MERGE_5_6")
    five, six = 'reading-notes.skill/steps#5', 'reading-notes.skill/steps#6'
    page.wait_for_selector(f'#map g.node.center:not(.leaving)[data-id="reading-notes.skill/steps"]')
    check("a new change list brings the map to the section it touches", True)
    marks = page.locator("#map g.node.marked:not(.leaving)").evaluate_all("els => els.map(e => [e.dataset.id, e.dataset.mark])")
    check("both merged steps carry a mark", sorted(m for m in marks if m[1] == "merge") == sorted([[five, "merge"], [six, "merge"]]), str(marks))
    check("what Claude said to re-read is marked where it lives", ["reading-notes.limits", "inside"] in marks or any(m[1] == "check" for m in marks), str(marks))
    check("a mark is a glyph on the bubble", page.locator(f'#map g.node[data-id="{five}"] .mark text').text_content() == "并")
    page.locator("#zone-changes .zone-body").evaluate("e => e.scrollTop = e.scrollHeight")
    press(page, five)
    page.wait_for_selector("#zone-changes .op-card.flash")
    seen = page.evaluate("(() => { const c = document.querySelector('#zone-changes .op-card').getBoundingClientRect(), z = document.querySelector('#zone-changes .zone-body').getBoundingClientRect(); return c.top >= z.top - 1 && c.top < z.bottom; })()")
    check("clicking a marked bubble brings its card into view instead of covering it", seen and page.locator("#drawer:not([hidden])").count() == 0)
    page.locator('#zone-changes .op-card .reject').click()
    check("a rejected op's mark is hollow", page.locator(f'#map g.node.marked.mark-rejected:not(.leaving)[data-id="{five}"]').count() == 1)
    page.locator('#zone-changes .op-card .accept').click()
    check("and solid again when accepted", page.locator("#map g.node.mark-rejected:not(.leaving)").count() == 0)
    page.locator("#map-up").click()
    page.wait_for_selector('#map g.node.center:not(.leaving)[data-id="reading-notes"]')
    page.wait_for_timeout(500)
    count = page.locator('#map g.node[data-id="reading-notes.skill/steps"] .mark text')
    check("from further out, the section shows how many marks it holds", count.count() == 1 and count.text_content().isdigit() and int(count.text_content()) >= 2, count.text_content() if count.count() else "none")
    page.locator("#land").click()
    page.wait_for_selector("#zone-changes .history-entry")
    check("after landing no mark remains", page.locator("#map g.node.marked:not(.leaving)").count() == 0 and page.locator("#map g.mark:visible").count() == 0)
    context.close()

    # sixty ops on the 5,000-unit fixture
    many = {"say": "ok", "ops": [{"op": "rewrite", "target": f"big.skill/section-{1 + i // 10}#{1 + i % 10}", "why": "w", "new_text": f"{1 + i % 10}. Rule {i}, shorter."} for i in range(60)]}
    context = new_context(browser, example="big.json")
    context.add_init_script("window.__replies = " + json.dumps([{"text": many}]) + ";")
    page = open_page(context)
    page.wait_for_selector('html[data-save="idle"]')
    start_thread(page, text="shorten sixty rules")
    page.locator("#analyse").click()
    page.wait_for_selector("#zone-changes .op-card", timeout=15000)
    check("a large skill is analysed by outline and tools", page.evaluate("window.__sampleOpts[0].tools") == ["read_unit", "search"])
    took = page.evaluate("""async () => { const t0 = performance.now(); document.querySelector('#accept-all').click();
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); return performance.now() - t0; }""")
    check("sixty ops on 5,000 units: a decision redraws within 300 ms", took < 300, f"{took:.0f} ms")
    check("and every one may land", "落地 60 处" in page.locator("#land").inner_text())
    context.close()


def test_review_findings(browser):
    # another suggestion is being analysed: this one says so instead of doing nothing
    context, page = scripted(browser, {"hang": True})
    start_thread(page)
    page.locator("#analyse").click()
    page.wait_for_selector("#stop")
    page.locator("#thread-back").click()
    start_thread(page, text="第二条建议")
    check("while another suggestion is analysed, this one says so and its controls wait", "另一条建议正在分析" in page.locator("#thread").inner_text() and page.locator("#analyse").is_disabled() and page.locator("#drop-thread").is_disabled())
    check("and no second call went out", page.evaluate("window.__sampleCalls") == 1)
    context.close()

    # stop does not wait for the platform, and the reply that comes anyway is not applied
    context, page = scripted(browser, {"delayMs": 1200, "ignoreAbort": True, "text": "MERGE_5_6"}, {"delayMs": 2500, "text": "LIMIT_150"})
    start_thread(page)
    page.locator("#analyse").click()
    page.wait_for_selector("#stop")
    page.locator("#stop").click()
    page.wait_for_selector("#thread .turn-error", timeout=600)
    check("stop answers at once even if the platform keeps going", "已停止" in page.locator("#thread .turn-error").inner_text() and page.locator("#analyse").is_enabled())
    page.locator("#analyse").click()
    page.wait_for_selector("#stop")
    page.wait_for_timeout(1500)
    check("the old call coming back does not end the new one or show its answer", page.locator("#stop").count() == 1 and page.locator("#zone-changes .op-card").count() == 0 and page.evaluate("window.__sampleCalls") == 2)
    page.wait_for_selector("#zone-changes .op-card", timeout=4000)
    check("the new call's answer is the one shown", "150 词" in page.locator("#thread .turn-claude").inner_text() and page.locator("#thread .turn-claude").count() == 1)
    context.close()

    # a follow-up that fails can be tried again
    context, page = analysed(browser, "MERGE_5_6", {"error": {"code": "rate_limited", "message": "x"}}, "REWRITE_5")
    page.locator("#followup").fill("再短一点")
    page.locator("#send-followup").click()
    page.wait_for_selector("#thread .turn-error")
    retry = page.locator("#analyse")
    check("after a failed follow-up there is a button to try again", retry.count() == 1 and "再试一次" in retry.inner_text() and "再试一次" in page.locator("#thread .turn-error").inner_text())
    retry.click()
    page.wait_for_function("document.querySelectorAll('#thread .turn-claude').length === 2")
    check("trying again sends what was asked", "再短一点" in page.evaluate("window.__sampleInputs[2][window.__sampleInputs[2].length - 1].content"))

    # keyboard: a decision keeps the focus where it was
    page.locator("#zone-changes .op-card .accept").focus()
    page.keyboard.press("Enter")
    focused = page.evaluate("[document.activeElement.className, document.activeElement.closest('.op-card')?.dataset.op, document.activeElement.getAttribute('aria-pressed')]")
    check("after a decision the focus is still on that button", "accept" in (focused[0] or "") and focused[1] == "op1" and focused[2] == "true", str(focused))
    check("new turns are announced politely", page.locator("#thread .turns").get_attribute("aria-live") == "polite")
    context.close()

    # an exported list stays open and can be exported again; other drafts stay home
    context, page = analysed(browser, "MERGE_AND_LIMIT", "REWRITE_5", example="governed.json")
    page.locator("#thread-back").click()
    start_thread(page, text="把第 5 步写短")
    page.locator("#analyse").click()
    page.wait_for_selector('#zone-changes .op-card[data-op="op1"]')
    page.locator("#thread-back").click()
    page.locator("#talk .suggestion .suggestion-open").nth(1).click()
    page.wait_for_selector("#zone-changes .op-card")
    page.locator('#zone-changes .op-card[data-status="ok"] .accept').click()
    page.locator("#export-list").click()
    page.wait_for_function("window.__saved.length === 1")
    sets = page.evaluate("JSON.parse(new TextDecoder().decode(window.__saved[0].bytes)).changeSets.map(c => [c.status, c.ops.length, c.accepted])")
    check("the export holds this list only, and says which ops were accepted", sets == [["exported", 2, ["op1"]]], str(sets))
    check("after exporting, the list is still there, marked as exported", page.locator('#thread[data-state="exported"]').count() == 1 and page.locator("#zone-changes .op-card").count() == 2)
    again = page.locator("#export-list")
    check("and can be exported again", "再导出" in again.inner_text() and again.is_enabled())
    again.click()
    page.wait_for_function("window.__saved.length === 2")
    check("the suggestion can still be talked over", page.locator("#followup").count() == 1)
    page.wait_for_selector('html[data-save="idle"]')
    page.reload()
    page.wait_for_selector("#talk .suggestion")
    check("the exported mark survives a reload", "已导出" in page.locator("#talk .suggestion").nth(1).inner_text())
    context.close()


def test_rules_on_cards(browser):
    context, page = analysed(browser, "MERGE_5_6", "REWRITE_5")
    card = page.locator("#zone-changes .op-card").first
    rows = card.locator(".coverage tbody tr")
    check("a merge shows where each original point went", rows.count() == 3 and "引用数量" in rows.nth(2).inner_text() and "the quote count in §2" in rows.nth(2).inner_text(), card.locator(".coverage").inner_text()[:200])
    check("and the words it points at are marked in the new text", "the quote count in §2" in card.locator(".op-after mark").all_inner_texts())
    dropped = card.locator(".op-dropped")
    check("a point that was not carried over is shown apart, with the reason", dropped.count() == 1 and "措辞要紧" in dropped.inner_text() and "故意不带" in dropped.inner_text())
    check("the list says who proposed it", "你提的" in page.locator("#zone-changes .changes-source").inner_text())
    context.close()

    no_table = {"say": "合并了。", "ops": [{"op": "merge", "target": "reading-notes.skill/steps#6", "into": "reading-notes.skill/steps#5", "why": "w", "new_text": "5. Keep to the limits."}]}
    lax = {"say": "放宽了。", "ops": [{"op": "rewrite", "target": "reading-notes.skill/steps#6", "why": "w", "new_text": "6. Quote the paper freely.", "loosens": True},
                                    {"op": "add", "parent": "reading-notes.skill/steps#8", "why": "w", "why_new": "现有步骤没有讲核对单位", "new_text": "9. Check units."}]}
    context = new_context(browser)
    context.add_init_script("window.__replies = " + json.dumps([{"text": no_table}, {"text": lax}], ensure_ascii=False) + ";")
    page = open_page(context)
    page.wait_for_selector('html[data-save="idle"]')
    start_thread(page)
    page.locator("#analyse").click()
    page.wait_for_selector("#zone-changes .op-card")
    bad = page.locator("#zone-changes .op-card").first
    check("a merge without a table is refused, with what to do about it", bad.get_attribute("data-status") == "void" and "对照表" in bad.inner_text() and bad.locator(".accept").count() == 0)
    page.locator("#followup").fill("换个改法")
    page.locator("#send-followup").click()
    page.wait_for_selector('#zone-changes .op-card[data-op="op2"]')
    loose = page.locator('#zone-changes .op-card[data-op="op1"]')
    check("an op that loosens a requirement says so and can still be accepted", "放松" in loose.locator(".op-loosens").inner_text() and loose.locator(".accept").count() == 1)
    check("an add shows why nothing existing could take it", "核对单位" in page.locator('#zone-changes .op-card[data-op="op2"] .op-why-new').inner_text())
    context.close()

    # over budget: one click asks Claude for offsetting cuts
    context, page = analysed(browser, "OVER_BUDGET", "REWRITE_5")
    page.locator("#accept-all").click()
    ask = page.locator("#zone-changes .find-offsets")
    check("an over-budget list offers to ask for offsetting cuts", ask.count() == 1)
    ask.click()
    page.wait_for_function("window.__sampleCalls === 2")
    last = page.evaluate("window.__sampleInputs[1][window.__sampleInputs[1].length - 1].content")
    check("and the request names the group and the overshoot", "reading-notes" in last and "抵消" in last, last[:120])
    context.close()


def test_candidates_and_tidy(browser):
    M = "meeting-notes.skill/"
    count = lambda page: page.locator("#candidates-toggle").inner_text()
    context, page = scripted(browser, "CANDIDATE_24H", "TIDY", example="repetitive.json")
    page.wait_for_selector('html[data-signals="ready"]')
    check("code finds what can be tidied without calling Claude", page.evaluate("window.__sampleCalls") == 0 and "6 处" in count(page), count(page))
    check("the strip starts closed", page.locator("#candidates .candidate").count() == 0)
    page.locator("#candidates-toggle").click()
    cards = page.locator("#candidates .candidate")
    check("opened, it shows at most three, each with a sentence and its units", cards.count() == 3 and "相同" in cards.first.inner_text() and cards.first.locator(".candidate-unit").count() >= 2)
    cards.first.locator(".candidate-unit").first.click()
    page.wait_for_selector("#drawer:not([hidden])")
    check("a unit of a finding can be looked at on the map", "one page" in page.locator("#drawer").inner_text())
    page.keyboard.press("Escape")
    first_id = cards.first.get_attribute("data-id")
    cards.first.locator(".candidate-dismiss").click()
    check("turning one down removes it and brings up the next", page.locator(f'#candidates .candidate[data-id="{first_id}"]').count() == 0 and cards.count() == 3 and "5 处" in count(page))
    page.wait_for_selector('html[data-save="idle"]')
    page.reload()
    page.wait_for_selector('html[data-signals="ready"]')
    page.wait_for_selector('html[data-save="idle"]')
    check("and it stays away after a reload", "5 处" in count(page))

    page.locator("#candidates-toggle").click()
    page.locator(f'#candidates .candidate[data-units*="{M}steps#7"] .candidate-open').click()
    page.wait_for_selector("#zone-changes .op-card")
    sent = page.evaluate("window.__sampleInputs[0][0].content")
    check("looking at one finding is exactly one call, about that finding, under the AI rules", page.evaluate("window.__sampleCalls") == 1 and "THE FINDING" in sent and f"{M}steps#7, {M}after-the-meeting#2" in sent and "on your own initiative" in sent)
    check("its list is marked as proposed by AI", "AI 提的" in page.locator("#zone-changes .changes-source").inner_text())
    page.locator("#zone-changes .op-card .accept").click()
    page.locator("#land").click()
    page.wait_for_selector("#zone-changes .history-entry")
    check("the history counts what came from AI", "AI 提的：落地 1 处" in page.locator("#zone-changes .history").inner_text())
    page.locator("#thread-back").click()
    check("a finding that was settled is gone", "4 处" in count(page), count(page))
    check("and its thread is in the list, tagged as AI's", page.locator("#talk .suggestion .suggestion-ai").count() == 1)

    tidy = page.locator("#tidy")
    check("整理 is marked when there is something to tidy", "marked" in (tidy.get_attribute("class") or ""))
    tidy.click()
    page.wait_for_selector("#thread .talk-consent")
    check("a tidy pass says what it will send before it starts", page.evaluate("window.__sampleCalls") == 1 and "用量" in page.locator("#thread .talk-consent").inner_text())
    page.locator("#analyse").click()
    page.wait_for_selector('#zone-changes .op-card[data-op="op4"]')
    sent = page.evaluate("window.__sampleInputs[1][0].content")
    check("the tidy call carries what code found", "SIGNALS FROM THE PAGE" in sent and "templates.md" in sent)
    statuses = page.locator("#zone-changes .op-card").evaluate_all("els => els.map(e => e.dataset.status)")
    check("its merge and retires may be accepted; its add is refused", statuses == ["ok", "ok", "ok", "void"] and "不能新增" in page.locator('#zone-changes .op-card[data-op="op4"]').inner_text(), str(statuses))
    tidy_again = page.locator("#tidy")
    page.locator("#thread-back").click()
    tidy_again.click()
    check("there is one tidy pass at a time", page.locator("#thread .turn-claude").count() == 1 and page.evaluate("window.__sampleCalls") == 2)
    context.close()

    # what Claude noticed in passing becomes a candidate
    context, page = scripted(browser, "WITH_ASIDES", example="repetitive.json")
    page.wait_for_selector('html[data-signals="ready"]')
    start_thread(page, text="把第 4 步写短")
    page.locator("#analyse").click()
    page.wait_for_selector("#zone-changes .op-card")
    page.locator("#thread-back").click()
    check("two things noticed in passing join the findings; the invented one does not", "8 处" in count(page), count(page))
    context.close()

    # the first example has nothing to tidy; the second can be opened from the switcher
    context = new_context(browser)
    page = open_page(context)
    page.wait_for_selector('html[data-signals="ready"]')
    check("a clean skill shows no strip and an unmarked 整理", page.locator("#candidates-toggle").count() == 0 and "marked" not in (page.locator("#tidy").get_attribute("class") or ""))
    context.route("**/app/example-repetitive.json", lambda route: route.fulfill(path=str(ROOT / "app/example-repetitive.json"), content_type="application/json"))
    page.locator("#switch-skill").click()
    page.locator("#open-repetitive").click()
    page.wait_for_selector('#bar [data-skill="meeting-notes"]')
    page.wait_for_selector("#candidates-toggle")
    check("the second example opens from the switcher, with its findings and without the first one's ready suggestions", "6 处" in count(page) and page.locator("#talk .ready").count() == 0)
    page.locator("#switch-skill").click()
    check("and the first example is one click back", page.locator("#back-to-example").count() == 1)
    context.close()

    context = new_context(browser, example="big.json")
    page = open_page(context)
    page.wait_for_selector("#map g.node.center:not(.leaving)")
    ready = page.evaluate("performance.getEntriesByName('map-ready')[0].startTime")
    page.wait_for_selector('html[data-signals="ready"]', timeout=3000)
    check("5,000 units: the map comes first, the findings within three seconds", ready < 1000, f"{ready:.0f} ms")
    context.close()


def test_budget_cap(browser):
    grow_and_cut = {"say": "加了一条，也删了一条。", "ops": [
        {"op": "add", "parent": "reading-notes.skill/steps#8", "why": "补充", "why_new": "现有步骤没有讲核对单位", "new_text": "9. Check units."},
        {"op": "retire", "target": "reading-notes.skill/steps#7", "why": "抵消"}]}
    context = new_context(browser)
    context.add_init_script("window.__replies = " + json.dumps([{"text": grow_and_cut}], ensure_ascii=False) + ";")
    page = open_page(context)
    page.wait_for_selector('html[data-save="idle"]')
    page.locator("#bar .budget").first.click()
    page.wait_for_selector("#cap-input")
    check("the dialog shows the size now and the cap", "796" in page.locator("#dialog-root .dialog").inner_text() and page.locator("#cap-input").input_value() == "876")
    page.locator("#cap-input").fill("abc")
    check("a cap that is not a number is refused", page.locator("#save-cap").is_disabled() and "数字" in page.locator("#dialog-root .dialog-error").inner_text())
    page.locator("#cap-input").fill("0")
    check("so is zero", page.locator("#save-cap").is_disabled())
    page.locator("#cap-input").fill("700")
    check("a cap below the current size is allowed, with what it means", page.locator("#save-cap").is_enabled() and "净增加" in page.locator("#dialog-root .cap-below").inner_text())
    page.locator("#save-cap").click()
    bar = page.locator("#bar .budget").first.inner_text()
    check("the bar shows the new cap and that the skill is over it", "700" in bar and "超出" in bar, bar)

    start_thread(page)
    page.locator("#analyse").click()
    page.wait_for_selector('#zone-changes .op-card[data-op="op2"]')
    page.locator('#zone-changes .op-card[data-op="op1"] .accept').click()
    blockers = page.locator("#zone-changes .blockers").inner_text()
    check("over the cap, an addition alone cannot land and the page names the group", page.locator("#land").is_disabled() and "reading-notes" in blockers, blockers)
    page.locator('#zone-changes .op-card[data-op="op2"] .accept').click()
    check("with a cut in the same group it can", page.locator("#land").is_enabled() and "落地 2 处" in page.locator("#land").inner_text())
    page.locator("#land").click()
    page.wait_for_selector("#zone-changes .history-entry")
    page.locator("#zone-changes .history-entry .undo").click()
    page.wait_for_selector("#zone-changes .op-card")
    check("undo restores the size, not the cap", "796 / 700" in page.locator("#bar .budget .budget-count").first.inner_text())
    page.wait_for_selector('html[data-save="idle"]')
    page.reload()
    page.wait_for_selector('html[data-save="idle"]')
    check("the cap survives a reload", "700" in page.locator("#bar .budget .budget-count").first.inner_text())
    context.close()

    context = new_context(browser, example="governed.json")
    page = open_page(context)
    page.wait_for_selector('html[data-save="idle"]')
    page.locator("#bar .budget").first.click()
    page.wait_for_selector("#dialog-root .dialog")
    check("a governed skill's cap is shown, not editable", page.locator("#cap-input").count() == 0 and "主人" in page.locator("#dialog-root .dialog").inner_text())
    context.close()


def test_trash(browser):
    cut = {"say": "删掉最后一步。", "ops": [{"op": "retire", "target": "reading-notes.skill/steps#8", "why": "不需要"}]}
    context = new_context(browser)
    context.add_init_script("window.__replies = " + json.dumps([{"text": cut}], ensure_ascii=False) + ";")
    page = open_page(context)
    page.wait_for_selector('html[data-save="idle"]')
    zone = page.locator("#zone-changes")
    before_words = None
    start_thread(page)
    before_words = words(page)
    page.locator("#analyse").click()
    page.wait_for_selector("#zone-changes .op-card")
    zone.locator(".op-card .accept").click()
    zone.locator("#land").click()
    page.wait_for_selector("#zone-changes .history-entry")
    check("after a removal the history offers the trash, closed", zone.locator("#trash-toggle").inner_text() == "回收站（1）" and zone.locator(".trash-item").count() == 0)
    zone.locator("#trash-toggle").click()
    item = zone.locator(".trash-item")
    text = item.inner_text()
    check("the trash shows the removed text, when, and the suggestion that removed it", "Save the note as NOTES.md" in text and "把第 5 步和第 6 步" in text and "恢复" in text, text)
    calls = page.evaluate("window.__sampleCalls")
    item.locator(".restore").click()
    page.wait_for_selector('#zone-changes .op-card[data-op="op1"]')
    card = zone.locator(".op-card").inner_text()
    check("restoring opens a list with one addition, without calling Claude", page.evaluate("window.__sampleCalls") == calls and "Save the note as NOTES.md" in card and "从回收站恢复" in card, card)
    check("it is a thread of its own, in the person's name", page.locator("#thread .turn-user").inner_text().startswith("从回收站恢复") and page.locator("#talk .suggestion-ai").count() == 0)
    check("and nothing is restored until it is accepted and landed", zone.locator("#land").is_disabled() and words(page) != before_words)
    zone.locator(".op-card .accept").click()
    zone.locator("#land").click()
    page.wait_for_function("document.querySelectorAll('#zone-changes .history-entry').length === 2")
    check("landed, the words are back and the trash is empty of it", words(page) == before_words and zone.locator("#trash-toggle").count() == 0, words(page))
    zone.locator(".download-skill").first.click()
    page.wait_for_function("window.__saved.length === 1")
    skill_md = page.evaluate(UNZIP)["files"]["reading-notes/SKILL.md"]
    check("the downloaded file has the unit where it was", skill_md == page.evaluate(EXAMPLE_FILE, "reading-notes/SKILL.md"), skill_md[-300:])
    page.wait_for_selector('html[data-save="idle"]')
    page.reload()
    page.wait_for_selector("#zone-changes .history-entry")
    check("after a reload the restore is still landed", words(page) == before_words and page.locator("#zone-changes .history-entry").count() == 2)
    context.close()


def test_restore_and_cap_never_cost_a_call(browser):
    cut = {"say": "删掉最后一步。", "ops": [{"op": "retire", "target": "reading-notes.skill/steps#8", "why": "不需要"}]}
    context = new_context(browser)
    context.add_init_script("window.__replies = " + json.dumps([{"text": cut}, {"text": cut, "delayMs": 1500}], ensure_ascii=False) + ";")
    page = open_page(context)
    page.wait_for_selector('html[data-save="idle"]')
    zone = page.locator("#zone-changes")
    start_thread(page)
    page.locator("#analyse").click()
    page.wait_for_selector("#zone-changes .op-card")
    zone.locator(".op-card .accept").click()
    zone.locator("#land").click()
    page.wait_for_selector("#zone-changes .history-entry")
    # a cap under the size: the restore would push the group further over
    page.locator("#bar .budget").first.click()
    page.locator("#cap-input").fill("700")
    page.locator("#save-cap").click()
    zone.locator("#trash-toggle").click()
    zone.locator(".trash-item .restore").click()
    page.wait_for_selector('#zone-changes .op-card[data-op="op1"]')
    zone.locator(".op-card .accept").click()
    calls = page.evaluate("window.__sampleCalls")
    check("an over-cap restore cannot land and says why", zone.locator("#land").is_disabled() and "超出上限" in zone.locator(".blockers").inner_text())
    check("a restore offers no way to send it to Claude", zone.locator(".find-offsets").count() == 0 and page.locator("#analyse").count() == 0 and page.locator("#reanalyse").count() == 0
          and page.locator("#followup").count() == 0 and page.locator("#send-followup").count() == 0)
    card = zone.locator(".op-card").inner_text()
    check("the restore card says where the piece goes", "放回原处" in card and "7. End with one line" in card, card)
    check("and nothing was sent", page.evaluate("window.__sampleCalls") == calls)

    # while Claude is answering, the cap cannot be changed out from under the answer
    page.locator("#thread-back").click()
    start_thread(page, text="再删一步")
    page.locator("#analyse").click()
    page.wait_for_selector("#stop")
    page.locator("#bar .budget").first.click()
    page.wait_for_selector("#cap-input")
    page.locator("#cap-input").fill("900")
    check("while Claude is answering, the cap dialog will not save", page.locator("#save-cap").is_disabled() and "分析" in page.locator("#dialog-root .dialog-error").inner_text())
    page.keyboard.press("Escape")
    page.wait_for_selector("#zone-changes .op-card")
    check("so the answer that was paid for arrives", "删掉最后一步" in page.locator("#thread .turn-claude").last.inner_text() and "/ 700" in words(page), words(page))
    context.close()


def test_signals_on_a_heavy_skill(browser):
    context = new_context(browser, example="heavy.json")
    page = open_page(context)
    started = time.time()
    page.wait_for_selector('html[data-signals="ready"]', timeout=20000)
    took = time.time() - started
    check("2,000 long units with near-copies: findings are ready within three seconds of the page", took < 3.0, f"{took:.2f}s")
    page.locator("#candidates-toggle").click()
    note = page.locator("#candidates .candidates-note").inner_text()
    check("and the page says the comparison was only partial", "只比对了一部分" in note, note)
    context.close()


SAVED_JSON = "i => { const s = window.__saved[i]; return [s.filename, JSON.parse(new TextDecoder().decode(s.bytes))]; }"
CLIP = "Object.defineProperty(navigator, 'clipboard', { value: { writeText: async t => { window.__clip = t; } } });"


def test_handoff(browser):
    context = new_context(browser)
    context.add_init_script(replies("ASK_HOW_MANY") + CLIP)
    page = open_page(context)
    page.wait_for_selector('html[data-save="idle"]')
    start_thread(page)
    suggestion = "把第 5 步和第 6 步合成一步"
    check("an open suggestion offers 交给对话 beside 分析", page.locator("#hand-off").count() == 1 and page.locator("#analyse").count() == 1)
    page.locator("#hand-off").click()
    page.wait_for_selector(".handoff-panel")
    page.wait_for_function("window.__saved.length === 1")
    name, bundle = page.evaluate(SAVED_JSON, 0)
    check("handing off calls nothing and saves one file named after the skill",
          page.evaluate("window.__sampleCalls") == 0 and name.startswith("reading-notes-") and name.endswith(".handoff.json"), name)
    check("the file holds the skill, the suggestion and no other work",
          bundle["handoff"]["format"] == "skill-bubble/handoff@1" and bundle["handoff"]["suggestion"]["text"] == suggestion
          and bundle["changeSets"] == [] and bundle["history"] == [] and bundle["trash"] == [] and "reading-notes/SKILL.md" in bundle["files"],
          str(bundle["handoff"])[:200])
    text = page.locator("#handoff-text").input_value()
    check("with the skill, the text to paste is short and names it", "skill-manager" in text and len(text) < 200, text)
    page.locator("#copy-handoff").click()
    page.wait_for_function("window.__clip !== undefined")
    check("and it can be copied", page.evaluate("window.__clip") == text)
    page.locator("#mode-plain").click()
    plain = page.locator("#handoff-text").input_value()
    check("without the skill, the text carries the rules, the unit ids and the suggestion",
          "Edits are ops on single units." in plain and "[reading-notes.skill/steps#5]" in plain and suggestion in plain, plain[:200])
    check("the panel says what the file holds and where it goes", "没有别的建议" in page.locator(".handoff-panel").inner_text())
    page.locator("#download-companion").click()
    page.wait_for_function("window.__saved.length === 2")
    unzipped = page.evaluate(UNZIP)
    check("the companion skill downloads as a zip with its SKILL.md and the tool",
          unzipped["filename"] == "skill-manager.zip" and "skill-manager/SKILL.md" in unzipped["files"] and "skill-manager/scripts/sm.mjs" in unzipped["files"]
          and "skill-manager/scripts/lib/core/index.js" in unzipped["files"] and all(f.startswith("skill-manager/") for f in unzipped["files"]), unzipped["filename"])
    state = page.locator(".handoff-state").inner_text()
    check("the thread says it is with a conversation", "已交给对话" in state, state)
    # in-page analysis still works after a handoff, and a follow-up handoff carries the talk and the draft's id
    page.locator("#analyse").click()
    page.wait_for_selector("#thread .turn-claude")
    page.wait_for_selector('html[data-save="idle"]')
    page.reload()
    page.wait_for_selector("#talk .suggestion")
    page.locator("#talk .suggestion .suggestion-open").first.click()
    page.wait_for_selector("#thread")
    check("after a reload the thread still says so", "已交给对话" in page.locator(".handoff-state").inner_text())
    page.locator("#hand-off").click()
    page.wait_for_function("window.__saved.length === 1")
    _, again = page.evaluate(SAVED_JSON, 0)
    check("a second handoff carries the conversation so far", [t["role"] for t in again["handoff"]["turns"]] == ["user", "assistant"] and again["handoff"]["id"] != bundle["handoff"]["id"])
    context.close()

    # no Claude in the page: handing off is the way through
    context = new_context(browser)
    page = open_page(context, "#nosample")
    page.wait_for_selector('html[data-save="idle"]')
    start_thread(page)
    check("where the page cannot call Claude, 交给对话 is still there", page.locator("#hand-off").count() == 1 and page.locator(".talk-nosample").count() == 1 and page.locator("#analyse").count() == 0)
    context.close()

    # the platform will not save: the text without the skill still works
    context = new_context(browser)
    page = open_page(context, "#nodownload")
    page.wait_for_selector('html[data-save="idle"]')
    start_thread(page)
    page.locator("#hand-off").click()
    page.wait_for_selector(".handoff-panel")
    panel = page.locator(".handoff-panel").inner_text()
    check("when the file cannot be saved the panel says so and offers the text that needs no file",
          "没有存下来" in panel and "Edits are ops on single units." in page.locator("#handoff-text").input_value(), panel[:120])
    context.close()

    # what Claude started itself, and a governed skill
    context = new_context(browser, example="repetitive.json")
    page = open_page(context)
    page.wait_for_selector("#tidy")
    page.locator("#tidy").click()
    page.wait_for_selector("#thread")
    check("a tidy pass is not handed off", page.locator("#hand-off").count() == 0)
    context.close()
    context = new_context(browser, example="governed.json")
    page = open_page(context)
    page.wait_for_selector('html[data-save="idle"]')
    start_thread(page, text="Make the first step shorter.")
    page.locator("#hand-off").click()
    page.wait_for_function("window.__saved.length === 1")
    _, governed = page.evaluate(SAVED_JSON, 0)
    check("a governed skill hands off too, with its rules in the file", governed["config"]["landing"] == "export" and governed["handoff"]["suggestion"]["text"] == "Make the first step shorter.")
    context.close()


def cli_answer(tmp, handoff, reply, name="reply.json"):
    """Write an answer with the CLI, as a conversation would; returns (exit code, the answer file's text)."""
    h = tmp / "x.handoff.json"
    h.write_text(json.dumps(handoff), encoding="utf-8")
    r = tmp / name
    r.write_text(json.dumps(reply, ensure_ascii=False), encoding="utf-8")
    done = subprocess.run(["node", str(ROOT / "skill/scripts/sm.mjs"), "answer", str(h), str(r)], capture_output=True, text=True)
    return done.returncode, (tmp / "x.answer.json").read_text(encoding="utf-8")


def give_answer(page, text, name="x.answer.json", mime="application/json"):
    if page.locator("#answer-file").count() == 0:
        page.locator("#take-answer").click()
        page.wait_for_selector("#answer-file")
    data = text if isinstance(text, bytes) else text.encode("utf-8")
    page.locator("#answer-file").set_input_files({"name": name, "mimeType": mime, "buffer": data})


def problem_says(page, words):
    page.wait_for_function("w => { const p = document.querySelector('.handoff-problem'); return p && p.textContent.includes(w); }", arg=words)
    return True


def test_answer(browser):
    import tempfile
    tmp = Path(tempfile.mkdtemp())
    merge = json.loads((FIX / "replies.json").read_text(encoding="utf-8"))["MERGE_5_6"]
    context = new_context(browser)
    context.add_init_script(CLIP)
    page = open_page(context)
    page.wait_for_selector('html[data-save="idle"]')
    zone = page.locator("#zone-changes")
    start_thread(page)
    page.locator("#hand-off").click()
    page.wait_for_function("window.__saved.length === 1")
    _, handoff = page.evaluate(SAVED_JSON, 0)
    code, answer = cli_answer(tmp, handoff, merge)
    check("the CLI checks the reply and writes the answer", code == 0)
    check("the panel offers a way back in: a file or pasted text", page.locator("#answer-file").count() == 1 and page.locator("#paste-answer").count() == 1)
    give_answer(page, answer)
    page.wait_for_selector('#zone-changes .op-card[data-op="op1"]')
    turn = page.locator("#thread .turn-claude").last.inner_text()
    check("an imported answer shows what was said and its list, tagged as from a conversation, without a call",
          page.evaluate("window.__sampleCalls") == 0 and "来自对话" in turn and "合成了一步" in turn and zone.locator(".coverage").count() == 1, turn[:80])
    check("the list is the person's own", "你提的" in zone.locator(".changes-source").inner_text() and page.locator("#talk .suggestion-ai").count() == 0)
    check("the thread says the answer is in", "回答已导入" in page.locator(".handoff-state").inner_text())
    give_answer(page, answer)
    check("the same answer a second time is refused, and the list is not doubled", problem_says(page, "已经导入") and zone.locator(".op-card").count() == 1)
    zone.locator(".op-card .accept").click()
    zone.locator("#land").click()
    page.wait_for_selector("#zone-changes .history-entry")
    check("landed, it counts as the person's", "你提的：落地 1 处" in zone.locator(".history-tally").inner_text())
    page.wait_for_selector('html[data-save="idle"]')

    # a late answer: handed off, then the unit changes in the page, then the answer arrives
    page.locator("#thread-back").click()
    start_thread(page, text="把第 2 步写短一点")
    page.locator("#hand-off").click()
    page.wait_for_function("window.__saved.length === 2")
    _, second = page.evaluate(SAVED_JSON, 1)
    _, late_answer = cli_answer(tmp, second, {"say": "写短了。", "ops": [{"op": "rewrite", "target": "reading-notes.skill/steps#2", "why": "更短", "new_text": "2. Find the claim."}]}, "late.json")
    page.locator("#thread-back").click()
    start_thread(page, text="第 2 步换个说法")
    page.locator("#hand-off").click()
    page.wait_for_selector("#paste-answer")
    pasted = {"say": "换了。", "ops": [{"op": "rewrite", "target": "reading-notes.skill/steps#2", "why": "换说法", "new_text": "2. Name the one claim worth keeping."}]}
    page.locator("#paste-answer").fill("好的：\n```json\n" + json.dumps(pasted, ensure_ascii=False) + "\n```")
    page.locator("#take-pasted").click()
    page.wait_for_selector('#zone-changes .op-card[data-op="op1"]')
    check("a reply pasted as text goes to the thread the person is in, again without a call",
          "换了" in page.locator("#thread .turn-claude").last.inner_text() and page.evaluate("window.__sampleCalls") == 0)
    zone.locator(".op-card .accept").click()
    zone.locator("#land").click()
    page.wait_for_function("document.querySelectorAll('#zone-changes .history-entry').length === 2")
    page.locator("#thread-back").click()
    page.locator("#talk .suggestion .suggestion-open").nth(1).click()   # the thread whose answer is late
    page.wait_for_selector("#take-answer")
    give_answer(page, late_answer)
    page.wait_for_selector('#zone-changes .op-card[data-op="op1"]')
    check("an answer written before the unit changed is shown as out of date and cannot land",
          zone.locator(".op-card").first.get_attribute("data-status") == "void" and "已经变了" in zone.inner_text() and zone.locator("#land").is_disabled(), zone.inner_text()[:200])

    # what is not an answer for this page
    other = json.loads(late_answer)
    other["answer"]["handoff"] = "hffffffff"
    give_answer(page, json.dumps(other))
    check("an answer to a handoff this page never made is refused", problem_says(page, "不是从这个页面"))
    give_answer(page, "just some words, no JSON here", name="prose.txt", mime="text/plain")
    check("a file of prose gets one sentence", problem_says(page, "没有找到回答"))
    give_answer(page, b"x" * 21_000_000, name="big.json")
    check("so does a 21 MB file", problem_says(page, "太大"))
    check("and none of them touched the list", zone.locator(".op-card").count() == 1)
    context.close()

    # an answer given to the page as a file, outside any thread: it goes to its thread and the skill stays the skill
    context = new_context(browser)
    page = open_page(context)
    page.wait_for_selector('html[data-save="idle"]')
    start_thread(page)
    page.locator("#hand-off").click()
    page.wait_for_function("window.__saved.length === 1")
    _, handoff = page.evaluate(SAVED_JSON, 0)
    _, answer = cli_answer(tmp, handoff, merge, "drop.json")
    page.locator("#thread-back").click()
    before = units(page)
    (FIX / "tmp.answer.json").write_text(answer, encoding="utf-8")
    give(page, "tmp.answer.json")
    page.wait_for_selector('#zone-changes .op-card[data-op="op1"]')
    check("an answer picked as a file opens in its thread; nothing asks to replace the skill, and the skill is as it was",
          page.locator("#thread").is_visible() and page.locator("#dialog-root .dialog").count() == 0 and units(page) == before)
    page.wait_for_selector('html[data-save="idle"]')
    page.reload()
    page.wait_for_selector("#talk .suggestion")
    check("after a reload the imported list is still there, and so is the skill", page.locator("#zone-changes .op-card").count() == 0 and units(page) == before and "有改动清单" in page.locator("#talk .suggestion").first.inner_text(), page.locator("#talk .suggestion").first.inner_text())
    (FIX / "tmp.answer.json").write_text(json.dumps(json.loads(answer)["answer"]), encoding="utf-8")
    give(page, "tmp.answer.json")
    check("an answer alone, given again, is recognised and refused as already there", problem_says(page, "已经导入"))
    context.close()


def test_help_covers_tidy(browser):
    context = new_context(browser)
    page = open_page(context)
    page.wait_for_selector("#open-help")
    page.locator("#open-help").click()
    text = page.locator("#dialog-root .dialog").inner_text()
    check("help explains tidy, findings, the cap and the trash", all(w in text for w in ["整理", "AI 发现", "体量上限", "回收站"]), text[-400:])
    check("help explains the app: installing, writing back, the permission", all(w in text for w in ["安装成应用", "写回文件夹", "backups", "组织"]), text[-300:])
    check("help explains working with several skills", all(w in text for w in ["skill 之间", "上提", "新建 skill", "成套下载"]), text[-300:])
    check("help explains the conversation entry: when to use it, what the file holds, where landing happens",
          all(w in text for w in ["交给对话", "配套 skill", "导入对话的回答"]) and "落地仍然在这个页面" in text, text[-500:])
    context.close()


def test_relations(browser):
    context = new_context(browser, example="family.json")
    page = open_page(context)
    page.wait_for_selector("#view-switch:not([hidden])")
    check("with several skills the structure zone offers 「skill 之间」", page.locator("#view-relations").inner_text() == "skill 之间")
    page.locator("#view-relations").click()
    page.wait_for_selector("#relations:not([hidden]) .relations-map")
    check("the map is put away while the relations are shown", not page.locator("#map").is_visible())
    check("the view shows note-basics as the base", page.locator(".rel-bubble.role-base .rel-name").all_text_contents() == ["note-basics"])
    check("and the other two as relying on it", sorted(page.locator(".rel-bubble.role-upper .rel-name").all_text_contents()) == ["book-notes", "talk-notes"])
    check("the zone says what the view is for", "谁依赖谁" in page.locator("#zone-map .zone-purpose").inner_text())
    picks = page.locator(".rel-pick")
    check("one line per pair", picks.count() == 2, str(picks.count()))
    picks.first.click()
    rows = page.locator(".relations-detail li")
    check("a line lists which units refer to which", rows.count() >= 1 and "→" in rows.first.inner_text(), rows.first.inner_text() if rows.count() else "")
    page.locator(".relations-detail .rel-unit").first.click()
    page.wait_for_selector("#relations", state="hidden")
    check("a unit in the list opens in the structure, with its card", page.locator("#map").is_visible() and page.locator("#drawer").is_visible())
    page.locator("#view-relations").click()
    page.wait_for_selector("#relations:not([hidden])")
    page.locator("#view-structure").click()
    check("and back to the structure", page.locator("#map").is_visible() and not page.locator("#relations").is_visible())
    context.close()

    context = new_context(browser)
    page = open_page(context)
    page.wait_for_selector("#map .node")
    check("one skill: no relations switch", page.locator("#view-switch").is_hidden())
    page.locator("#switch-skill").click()
    check("the switcher offers the three-skill example", page.locator("#open-family").count() == 1)
    context.close()


def test_new_skill(browser):
    context, page = analysed(browser, "NEW_SKILL_DUP", text="我想要一个写菜谱笔记的 skill", example="family.json")
    card = page.locator('#zone-changes .op-card[data-kind="add_file"]')
    check("a new file is one card, with its path", card.count() == 1 and "recipe-notes/SKILL.md" in card.inner_text() and "新建文件" in card.inner_text())
    units = card.locator(".newfile-unit")
    check("the new file is shown unit by unit", units.count() >= 4, str(units.count()))
    check("the description is marked as one that cannot go", card.locator(".newfile-unit.fixed .drop-unit").count() == 0 and card.locator(".newfile-unit.fixed").count() == 1)
    dup = card.locator(".newfile-unit.repeats")
    check("the unit that repeats note-basics is marked, naming where", dup.count() == 1 and "note-basics" in dup.inner_text() and "100%" in dup.inner_text(), dup.inner_text() if dup.count() else "")
    check("where each part comes from is listed", "引用现有的" in card.locator(".newfile-routes").inner_text() and "新写" in card.locator(".newfile-routes").inner_text())
    card.locator(".accept").click()
    check("a repeated unit holds the landing back, and says why", page.locator("#land").is_disabled() and "重复" in page.locator("#zone-changes .blockers").inner_text())
    before = units.count()
    third = card.locator(".newfile-unit:not(.fixed):not(.repeats)").last
    gone = third.locator(".newfile-text").inner_text()
    third.locator(".drop-unit").click()
    page.wait_for_function(f"document.querySelectorAll('#zone-changes .newfile-unit').length === {before - 1}")
    check("a unit can be dropped", gone not in card.inner_text())
    dup.locator(".keep-unit").click()
    page.wait_for_selector("#land:not([disabled])")
    check("keeping the repeat lets the list land", "你决定保留它" in card.inner_text())
    page.locator("#land").click()
    page.wait_for_selector("#bar >> text=recipe-notes")
    check("the new skill is in the workspace, with its own budget", "recipe-notes" in page.locator("#bar").inner_text())
    sets = page.locator(".download-set")
    check("a skill that relies on another is offered with it", sets.count() >= 1 and "note-basics" in sets.first.inner_text(), sets.first.inner_text() if sets.count() else "")
    n0 = page.evaluate("window.__saved.length")
    page.locator('.download-skill:has-text("recipe-notes") + .download-set').click()
    page.wait_for_function(f"window.__saved.length === {n0 + 2}")
    names = page.evaluate("window.__saved.slice(-2).map(s => s.filename)")
    check("the set comes as one zip per skill", sorted(names) == ["note-basics.zip", "recipe-notes.zip"], str(names))
    context.close()

    context, page = analysed(browser, "NEW_SKILL_DUP", "NEW_SKILL_REF", text="我想要一个写菜谱笔记的 skill", example="family.json")
    calls = page.evaluate("window.__sampleCalls")
    page.locator("#zone-changes .newfile-unit.repeats .ask-reference").click()
    page.wait_for_function(f"window.__sampleCalls === {calls + 1}")
    page.wait_for_function("document.querySelectorAll('#zone-changes .newfile-unit').length > 0 && !document.querySelector('#zone-changes .newfile-unit.repeats')")
    asked = page.evaluate("window.__sampleInputs[window.__sampleInputs.length - 1]")
    check("asking for a reference sends one turn that names the existing unit", "note-basics" in json.dumps(asked, ensure_ascii=False) and "引用" in json.dumps(asked, ensure_ascii=False))
    check("and the next list has the reference in place of the repeat", "Date the note the way" in page.locator('#zone-changes .op-card[data-kind="add_file"]').inner_text())
    context.close()


def test_desktop(browser):
    context = new_context(browser)
    page = open_page(context, "desktop-installable")
    page.wait_for_selector("#install-app")
    check("where the platform offers it, the bar has 安装成应用", page.locator("#install-app").inner_text() == "安装成应用")
    page.locator("#install-app").click()
    page.wait_for_function("window.__installRequested === true")
    check("and it asks the platform to install", True)
    context.close()

    context = new_context(browser)
    page = open_page(context)
    page.wait_for_selector("#map .node")
    check("in a browser there is no install button and no folder button", page.locator("#install-app").count() == 0 and page.locator("#reload-folder").count() == 0)
    page.locator("#switch-skill").click()
    check("and the switcher has no 打开本机文件夹", page.locator("#open-folder").count() == 0)
    context.close()

    context, page = scripted(browser, "MERGE_5_6", flag="desktop")
    page.wait_for_function("window.__dockIcon && window.__dockIcon.startsWith('data:image/png')")
    check("the app draws its own icon and sets its window", page.evaluate("window.__windowOptions.titleBarStyle") == "hiddenInset")
    dark = page.evaluate("""async () => {
      const img = new Image(); img.src = window.__dockIcon; await img.decode();
      const c = document.createElement('canvas'); c.width = c.height = 256;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, 256, 256).data; let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && d[i] < 45 && d[i + 1] < 45 && d[i + 2] < 60) n++;
      return n;
    }""")
    check("the icon has no black lines in it", dark == 0, str(dark))
    page.locator("#switch-skill").click()
    page.evaluate("window.__folderPick = '~/skills/reading-notes'")
    page.locator("#open-folder").click()
    page.wait_for_selector("#bar .bar-folder")
    check("the folder opens and the bar names it", "~/skills/reading-notes" in page.locator("#bar .bar-folder").inner_text())
    check("it was chosen in the system's own dialog", "osascript" in page.evaluate("window.__pickCommand"))
    start_thread(page, text="把第 5 步和第 6 步合成一步")
    page.locator("#analyse").click()
    page.wait_for_selector("#zone-changes .op-card")
    page.locator("#zone-changes .accept").first.click()
    page.locator("#land").click()
    page.wait_for_selector('[data-notice="written"]')
    disk = page.evaluate("Object.fromEntries(window.__disk)")
    skill = disk["~/skills/reading-notes/SKILL.md"]
    backups = [k for k in disk if k.startswith("/Users/me/.skill-manager/backups/")]
    check("landing writes the file back in the folder", "quote count in §2" in skill, skill[:200])
    check("after keeping a backup outside the skill folder", len(backups) == 1 and backups[0].endswith("/reading-notes/SKILL.md") and "quote count in §2" not in disk[backups[0]], str(backups))
    check("and says so, with a way to the backup", "已写回 1 个文件" in page.locator('[data-notice="written"]').inner_text())
    page.locator('[data-notice="written"] button:has-text("在访达中显示备份")').click()
    page.wait_for_function("window.__shown !== undefined")
    page.locator("#zone-changes .undo").first.click()
    page.wait_for_function("!window.__disk.get('~/skills/reading-notes/SKILL.md').includes('quote count in §2')")
    check("undo writes the folder back too", True)
    # a file edited behind the page's back: nothing is written
    page.evaluate("window.__disk.set('~/skills/reading-notes/SKILL.md', window.__disk.get('~/skills/reading-notes/SKILL.md') + '\\nEdited in another editor.\\n')")
    page.locator("#land").click()
    page.wait_for_selector('[data-notice="land"]')
    text = page.locator('[data-notice="land"]').inner_text()
    check("a file changed on disk stops the landing, and is named", "reading-notes/SKILL.md" in text and "改过" in text, text)
    check("nothing was written", "quote count in §2" not in page.evaluate("window.__disk.get('~/skills/reading-notes/SKILL.md')"))
    check("and the list is still there to land", page.locator("#zone-changes .op-card").count() == 1)
    page.locator('[data-notice="land"] button:has-text("从文件夹重新读取")').click()
    page.wait_for_function("document.querySelector('#bar') && !document.querySelector('[data-notice=\"land\"]')")
    context.close()

    context = new_context(browser)
    page = open_page(context, "desktop-denied")
    page.wait_for_selector("#map .node")
    page.locator("#switch-skill").click()
    page.evaluate("window.__folderPick = '~/skills/reading-notes'")
    page.locator("#open-folder").click()
    page.wait_for_selector('[data-notice="desktop"]')
    check("without file access the app says what it cannot do", "不能读写这台电脑上的文件" in page.locator('[data-notice="desktop"]').inner_text())
    check("and the browser way is still there", page.locator("#pick-folder").count() == 1)
    context.close()


def test_desktop_review(browser):
    # I1: a folder-linked workspace that loses file access can drop the link and land as a download
    context, page = scripted(browser, "MERGE_5_6", flag="desktop")
    page.wait_for_function("window.__dockIcon")
    page.locator("#switch-skill").click()
    page.evaluate("window.__folderPick = '~/skills/reading-notes'")
    page.locator("#open-folder").click()
    page.wait_for_selector("#bar .bar-folder")
    start_thread(page, text="把第 5 步和第 6 步合成一步")
    page.locator("#analyse").click()
    page.wait_for_selector("#zone-changes .op-card")
    page.locator("#zone-changes .accept").first.click()
    page.evaluate("window.__denyNow = true")
    page.locator("#land").click()
    page.wait_for_selector('[data-notice="desktop"]')
    unlink = page.locator('[data-notice="desktop"] button:has-text("断开文件夹，改为下载")')
    check("without file access a linked workspace offers to drop the link", unlink.count() == 1)
    unlink.click()
    page.wait_for_selector("#bar .bar-folder", state="detached")
    page.locator("#land").click()
    page.wait_for_selector("#zone-changes .download-skill")
    check("and then lands as in a browser, with a download", page.locator("#zone-changes .download-skill").count() >= 1)
    context.close()

    # I2 and the review's test gaps: a one-skill folder refuses a new skill beside it; a folder of skills takes it, and undo trashes it
    context, page = scripted(browser, "NEW_SKILL_DUP", "NEW_SKILL_DUP", flag="desktop")
    page.wait_for_function("window.__dockIcon")
    page.evaluate("""async () => {
      const b = JSON.parse(await (await fetch('app/example-family.json')).text());
      for (const [path, f] of Object.entries(b.files)) if (typeof f.text === 'string') window.__disk.set('~/fam/' + path, f.text);
    }""")
    page.locator("#switch-skill").click()
    page.evaluate("window.__folderPick = '~/fam/note-basics'")
    page.locator("#open-folder").click()
    page.wait_for_selector("#bar .bar-folder")
    start_thread(page, text="我想要一个写菜谱笔记的 skill")
    page.locator("#analyse").click()
    page.wait_for_selector('#zone-changes .op-card[data-kind="add_file"]')
    page.locator("#zone-changes .accept").first.click()
    page.locator("#zone-changes .newfile-unit.repeats .keep-unit").click()
    page.wait_for_selector("#land:not([disabled])")
    page.locator("#land").click()
    page.wait_for_selector('[data-notice="land"]')
    text = page.locator('[data-notice="land"]').inner_text()
    check("a new skill beside a one-skill folder is refused, naming the folder to open", "~/fam" in text and "上一层" in text, text)
    check("and nothing was written", page.evaluate("[...window.__disk.keys()].filter(k => k.includes('recipe-notes')).length") == 0)
    page.locator("#switch-skill").click()
    page.evaluate("window.__folderPick = '~/fam'")
    page.locator("#open-folder").click()
    page.wait_for_selector("#confirm-replace")
    page.locator("#confirm-replace").click()
    page.wait_for_function("document.querySelector('#bar .bar-folder') && document.querySelector('#bar .bar-folder').textContent.includes('~/fam') && !document.querySelector('#bar .bar-folder').textContent.includes('note-basics')")
    check("a folder of skills opens all three", page.locator("#view-switch").is_visible())
    start_thread(page, text="我想要一个写菜谱笔记的 skill")
    page.locator("#analyse").click()
    page.wait_for_selector('#zone-changes .op-card[data-kind="add_file"]')
    page.locator("#zone-changes .accept").first.click()
    page.locator("#zone-changes .newfile-unit.repeats .keep-unit").click()
    page.wait_for_selector("#land:not([disabled])")
    page.locator("#land").click()
    page.wait_for_selector('[data-notice="written"]')
    check("in a folder of skills the new skill is written beside the others", page.evaluate("window.__disk.has('~/fam/recipe-notes/SKILL.md')"))
    page.locator("#zone-changes .undo").first.click()
    page.wait_for_function("!window.__disk.has('~/fam/recipe-notes/SKILL.md')")
    check("undo moves the new skill to the Trash", page.evaluate("window.__trashed.includes('~/fam/recipe-notes/SKILL.md')"))
    context.close()

    # M2: a folder governed by its own flow (landing: export) opens without a link and never writes
    context = new_context(browser)
    page = open_page(context, "desktop")
    page.wait_for_function("window.__dockIcon")
    page.evaluate("""() => {
      window.__disk.set('~/gov/skill-bubble.config.json', JSON.stringify({ landing: 'export' }));
      window.__disk.set('~/gov/skills/x/SKILL.md', '---\\nname: x\\ndescription: d\\n---\\n# X\\n\\n1. One rule that is long enough.\\n');
    }""")
    page.locator("#switch-skill").click()
    page.evaluate("window.__folderPick = '~/gov/skills'")
    page.locator("#open-folder").click()
    page.wait_for_selector('[data-notice="desktop"]')
    check("a governed folder says it is only exported from here", "自己的流程" in page.locator('[data-notice="desktop"]').inner_text())
    check("and is not linked for writing", page.locator("#bar .bar-folder").count() == 0 and "x" in page.locator("#bar").inner_text())
    context.close()


def test_desktop_synced(browser):
    # skills Claude Code syncs down from claude.ai are shown, but a landing that touches them writes nothing
    context, page = scripted(browser, "MERGE_5_6", flag="desktop")
    page.wait_for_function("window.__dockIcon")
    page.evaluate("""() => {
      for (const [k, v] of [...window.__disk]) if (k.startsWith('~/skills/reading-notes/')) window.__disk.set(k.replace('~/skills/', '~/.claude/skills/synced/'), v);
      window.__disk.set('~/.claude/skills/mine/SKILL.md', '---\\nname: mine\\ndescription: d\\n---\\n# Mine\\n\\n1. A rule of my own that is long enough.\\n');
    }""")
    page.locator("#switch-skill").click()
    page.evaluate("window.__folderPick = '~/.claude/skills'")
    page.locator("#open-folder").click()
    page.wait_for_selector("#bar .bar-folder")
    notes = page.locator("#notices").inner_text()
    check("opening says which skills come from claude.ai and stay read-only", "claude.ai" in notes and "reading-notes" in notes, notes)
    check("they are still in the workspace", page.locator("#view-switch").is_visible())
    before = page.evaluate("window.__disk.get('~/.claude/skills/synced/reading-notes/SKILL.md')")
    start_thread(page, text="把第 5 步和第 6 步合成一步")
    page.locator("#analyse").click()
    page.wait_for_selector("#zone-changes .op-card")
    page.locator("#zone-changes .accept").first.click()
    page.locator("#land").click()
    page.wait_for_selector('[data-notice="land"]')
    text = page.locator('[data-notice="land"]').inner_text()
    check("a landing on a synced skill is refused, saying where to change it", "claude.ai" in text and "synced/reading-notes/SKILL.md" in text, text)
    check("and nothing was written", page.evaluate("window.__disk.get('~/.claude/skills/synced/reading-notes/SKILL.md')") == before)
    check("the notice offers to drop the link and download instead", page.locator('[data-notice="land"] button:has-text("断开文件夹，改为下载")').count() == 1)
    context.close()


def test_desktop_found(browser):
    # the app finds the skills on this computer: click one to open it alone, tick several of one place to open them together
    context, page = scripted(browser, "MERGE_5_6", flag="desktop")
    page.wait_for_function("window.__dockIcon")
    page.evaluate("""() => {
      const sk = (n, d) => `---\\nname: ${n}\\ndescription: ${d}\\n---\\n# ${n}\\n\\n1. A rule that is long enough to count here.\\n`;
      for (const [k, v] of [...window.__disk]) if (k.startsWith('~/skills/reading-notes/')) window.__disk.set(k.replace('~/skills/', '/Users/me/.claude/skills/'), v);
      window.__disk.set('/Users/me/.claude/skills/odd/SKILL.md', sk('<img src=x onerror=window.__pwned=1>', 'Odd one. Second.'));
      window.__disk.set('/Users/me/.claude/plugins/cache/m/tools/1.0.0/skills/delta/SKILL.md', sk('delta', 'A plugin skill.'));
    }""")
    # open ~/skills once, so it is remembered
    page.locator("#switch-skill").click()
    page.fill("#folder-path", "~/skills")
    page.locator("#open-path").click()
    page.wait_for_selector("#bar .bar-folder")
    page.locator("#switch-skill").click()
    page.wait_for_selector("#found-skills .found-group")
    kinds = page.eval_on_selector_all("#found-skills .found-group", "els => els.map(e => e.dataset.kind)")
    check("the list has my skills, the plugin's and the folder opened before", kinds == ["mine", "plugin", "recent"], kinds)
    plugin = page.locator('#found-skills .found-group[data-kind="plugin"]')
    check("a plugin's skills are marked read-only, with the plugin's name", "只读" in plugin.inner_text() and "tools" in plugin.inner_text(), plugin.inner_text())
    mine = page.locator('#found-skills .found-group[data-kind="mine"]')
    check("names and descriptions from disk are text, never markup", page.evaluate("window.__pwned") is None and "<img" in mine.inner_text() and mine.locator("img").count() == 0)
    check("each skill shows its first sentence and its size", "Odd one." in mine.inner_text() and "Second." not in mine.inner_text() and "词" in mine.inner_text())
    together = mine.locator(".found-together")
    check("one tick does not offer to open together", (mine.locator(".found-pick").first.check() or True) and together.is_hidden())
    mine.locator(".found-pick").nth(1).check()
    check("two ticks offer to open them together", together.is_visible() and "2" in together.inner_text(), together.inner_text())
    plugin.locator(".found-pick").first.check()
    check("a tick in another place clears this place", mine.locator(".found-pick:checked").count() == 0 and together.is_hidden())
    plugin.locator(".found-pick").first.uncheck()
    mine.locator(".found-pick").nth(0).check()
    mine.locator(".found-pick").nth(1).check()
    together.click()
    page.locator("#confirm-replace").click()        # the workspace open now is the person's own: asked first
    page.wait_for_selector("#view-switch:not([hidden])")
    page.locator("#view-relations").click()
    page.wait_for_selector("#relations:not([hidden]) .relations-map")
    names = sorted(page.locator(".rel-name").all_text_contents())
    check("both open as one workspace, and skill 之间 is there", len(names) == 2 and "reading-notes" in names, names)
    check("the link names their place", "/Users/me/.claude/skills" in page.locator("#bar .bar-folder").inner_text(), page.locator("#bar .bar-folder").inner_text())
    page.wait_for_selector('html[data-save="idle"]')
    page.locator("#switch-skill").click()
    page.wait_for_selector("#found-skills .found-group")
    page.locator('#found-skills .found-group[data-kind="plugin"] .found-open').first.click()
    page.locator("#confirm-replace").click()
    page.wait_for_selector('#notices :text("插件")')
    check("a plugin skill opens alone, saying it is not written back", "delta" in page.locator("#notices").inner_text() and ".claude/plugins" in page.locator("#notices").inner_text())
    page.reload()
    page.wait_for_function("window.__dockIcon")
    page.locator("#switch-skill").click()
    page.wait_for_selector("#found-skills .found-group")
    where = page.eval_on_selector_all('#found-skills .found-group[data-kind="recent"] .found-where', "els => els.map(e => e.textContent)")
    check("the folders opened before are remembered across a reload", any("~/skills" in w for w in where), where)
    context.close()


def test_forget_suggestion(browser):
    context, page = analysed(browser, "MERGE_5_6", "MERGE_5_6")
    page.locator("#thread-back").click()
    start_thread(page, text="笔记最长改成 150 词")
    page.locator("#analyse").click()
    page.wait_for_selector("#zone-changes .op-card")
    page.locator("#thread-back").click()
    items = page.locator("#talk .suggestion")
    check("two suggestions are listed", items.count() == 2)
    first_text = items.first.locator(".suggestion-text").inner_text()
    items.first.locator(".suggestion-delete").click()
    confirm = items.first.locator(".suggestion-confirm")
    check("deleting asks once, in place, saying what goes and what stays", "已落地" in confirm.inner_text() and "对话" in confirm.inner_text(), confirm.inner_text())
    confirm.locator(".cancel-delete").click()
    check("cancel keeps it", page.locator("#talk .suggestion").count() == 2 and page.locator(".suggestion-confirm").count() == 0)
    page.locator("#talk .suggestion").first.locator(".suggestion-delete").click()
    page.locator(".suggestion-confirm .confirm-delete").click()
    page.wait_for_function("document.querySelectorAll('#talk .suggestion').length === 1")
    check("the record is gone", first_text not in page.locator("#talk").inner_text())
    page.wait_for_selector('html[data-save="idle"]')
    page.reload()
    page.wait_for_selector("#talk .suggestion")
    check("and stays gone after a reload", page.locator("#talk .suggestion").count() == 1 and first_text not in page.locator("#talk").inner_text())
    context.close()


def test_desktop_bundle(browser):
    # a repository run by its own flow: one press runs its own export and opens the bundle it wrote
    context = new_context(browser)
    page = open_page(context, "desktop")
    page.wait_for_function("window.__dockIcon")
    page.evaluate("""async () => {
      window.__disk.set('~/repo/skill-bubble.config.json', JSON.stringify({ landing: 'export', bundle: { command: 'node tools/export_bundle.mjs', file: 'dist/repo.bundle.json' } }));
      window.__disk.set('~/repo/skills/x/SKILL.md', '---\\nname: x\\ndescription: d\\n---\\n# X\\n\\n1. One rule that is long enough.\\n');
      const text = await (await fetch('app/example.json')).text();
      window.__runs = [];
      window.__onExec = async (cmd, options) => { window.__runs.push([cmd, options && options.cwd]); window.__disk.set('~/repo/dist/repo.bundle.json', text); return { stdout: 'ok', stderr: '', code: 0 }; };
    }""")
    page.locator("#switch-skill").click()
    page.evaluate("window.__folderPick = '~/repo/skills'")
    page.locator("#open-folder").click()
    page.wait_for_selector("#run-bundle")
    shown = page.locator("#dialog-root").inner_text()
    check("before anything runs, the command and the folder are shown", "node tools/export_bundle.mjs" in shown and "~/repo" in shown, shown)
    check("nothing has run yet", page.evaluate("window.__runs.length") == 0)
    page.locator("#run-bundle").click()
    page.wait_for_selector('[data-notice="bundle"]')
    runs = page.evaluate("window.__runs")
    check("one press runs it, in the repository, through the login shell", len(runs) == 1 and runs[0][1] == "~/repo" and runs[0][0].startswith("/bin/zsh -ilc "), str(runs))
    check("and the bundle it wrote is open", "reading-notes" in page.locator("#bar").inner_text())
    check("not linked for writing", page.locator("#bar .bar-folder").count() == 0)
    page.locator("#rerun-bundle").click()
    page.wait_for_function("window.__runs.length === 2")
    check("the bar runs it again for the next round", True)
    page.wait_for_selector('html[data-save="idle"]')
    page.reload()
    page.wait_for_selector("#rerun-bundle")
    check("and still offers it after a reload", True)
    # a command that fails says what it printed, and nothing is replaced
    page.evaluate("window.__onExec = async () => ({ stdout: '', stderr: 'Error: Cannot find module kernel', code: 1 })")
    page.locator("#rerun-bundle").click()
    page.wait_for_selector('[data-notice="bundle"].notice-warn')
    check("a failed export says why", "Cannot find module kernel" in page.locator('[data-notice="bundle"]').inner_text())
    context.close()


TESTS = [test_shell, test_map_and_drawer, test_labels_clear_the_drawer, test_hostile_text, test_big_workspace, test_own_skill, test_storage_fallbacks,
         test_guide_and_suggestions, test_saved_work_is_safe, test_narrow_search, test_fonts_are_local, test_conversation, test_changes, test_impact_on_map, test_review_findings, test_rules_on_cards, test_candidates_and_tidy, test_budget_cap, test_trash, test_restore_and_cap_never_cost_a_call, test_signals_on_a_heavy_skill, test_handoff, test_answer, test_help_covers_tidy, test_relations, test_new_skill, test_desktop, test_desktop_review, test_desktop_synced, test_forget_suggestion, test_desktop_bundle, test_desktop_found]

if __name__ == "__main__":
    subprocess.run(["node", str(ROOT / "test/page/make-fixtures.mjs")], check=True, capture_output=True)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for t in TESTS:
            try:
                t(browser)
            except Exception as e:  # a check that cannot even run is a failure, not a crash
                failures.append(f"{t.__name__} stopped: {str(e).splitlines()[0]}")
        browser.close()
    print(f"\n{passed} passed, {len(failures)} failed")
    for f in failures:
        print("  -", f)
    sys.exit(1 if failures else 0)
