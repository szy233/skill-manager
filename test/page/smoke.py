#!/usr/bin/env python3
"""Browser smoke test for the page.

The repo is served to the browser by route interception at http://app.test/ (no server), the four
libraries come from node_modules, and test/page/mock-claude.js stands in for the platform.
Run: npm run test:page        Exit code 0 means every check passed and no page logged an error.
"""
import mimetypes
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


def new_context(browser, width=1280, height=800, scheme="light"):
    """A fresh browser profile whose every request is answered from disk."""
    context = browser.new_context(viewport={"width": width, "height": height}, color_scheme=scheme)

    def serve(route):
        url = route.request.url.split("#")[0].split("?")[0]
        if url in LIBS:
            return route.fulfill(path=str(ROOT / LIBS[url]), content_type="text/javascript")
        if url.startswith(ORIGIN + "/"):
            rel = url[len(ORIGIN) + 1:] or "index.html"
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


TESTS = [test_shell]

if __name__ == "__main__":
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
