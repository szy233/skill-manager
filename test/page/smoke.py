#!/usr/bin/env python3
"""Browser smoke test for the page.

The repo is served to the browser by route interception at http://app.test/ (no server), the four
libraries come from node_modules, and test/page/mock-claude.js stands in for the platform.
Run: npm run test:page        Exit code 0 means every check passed and no page logged an error.
"""
import mimetypes
import subprocess
import sys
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
        if url.startswith("https://fonts.googleapis.com/"):
            return route.fulfill(status=200, content_type="text/css", body="")
        if url.startswith("https://fonts.gstatic.com/"):
            return route.abort()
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


def test_hostile_text(browser):
    context = new_context(browser, example="hostile.json")
    page = open_page(context)
    page.wait_for_selector("#map g.node.center:not(.leaving)")
    for target in page.locator("#map g.node.child:not(.leaving)").evaluate_all("els => els.map(e => e.dataset.id)"):
        press(page, target)
        page.wait_for_timeout(700)
        for unit in page.locator('#map g.node.child:not(.leaving)[data-kind="rule"]').evaluate_all("els => els.map(e => e.dataset.id)"):
            press(page, unit)
            page.wait_for_selector("#drawer:not([hidden])")
        page.locator("#map-up").click()
        page.wait_for_timeout(700)
    check("nothing in a skill's text runs", page.evaluate("window.__pwned") is None, str(page.evaluate("window.__pwned")))
    check("no script or frame reaches the page", page.locator("#drawer script, #drawer iframe, #map script").count() == 0)
    hrefs = page.locator("#drawer a").evaluate_all("els => els.map(e => e.getAttribute('href'))")
    check("no javascript: link survives", all((h or "").startswith("https://") for h in hrefs), str(hrefs))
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


TESTS = [test_shell, test_map_and_drawer, test_hostile_text, test_big_workspace]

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
