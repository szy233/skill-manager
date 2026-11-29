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
        failures.append(f"request to the outside: {url}")
        return route.abort()

    context.route("**/*", serve)
    context.add_init_script(MOCK)
    return context


def open_page(context, flag=""):
    page = context.new_page()
    page.on("console", lambda m: failures.append(f"console error: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: failures.append(f"page error: {e}"))
    page.goto(ORIGIN + "/" + (("#" + flag) if flag else ""))
    return page


def test_boot(browser):
    context = new_context(browser)
    page = open_page(context)
    page.wait_for_selector("[data-skill]")
    text = page.inner_text("#app")
    check("the example skill is on screen", "reading-notes" in text, text[:80])
    count = int("".join(ch for ch in text.split("·")[-1] if ch.isdigit()) or 0)
    check("it shows more than 30 units", count > 30, str(count))
    context.close()


TESTS = [test_boot]

if __name__ == "__main__":
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for t in TESTS:
            t(browser)
        browser.close()
    print(f"\n{passed} passed, {len(failures)} failed")
    for f in failures:
        print("  -", f)
    sys.exit(1 if failures else 0)
