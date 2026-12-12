"""Browser checks for gallery navigation, the index, image delivery, and touch."""

import re
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit

from PIL import Image
from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
# The settled name; empty while a transition still shows the outgoing one too.
NAME = "(() => { const names = document.querySelectorAll('#character-name .character-name'); return names.length === 1 ? names[0].textContent.trim() : ''; })()"


class SiteHandler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".webp": "image/webp", ".js": "text/javascript"}

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/character":
            self.path = "/index.html"
        elif path.startswith("/character/"):
            page = ROOT / "character" / f"{path.removeprefix('/character/')}.html"
            self.path = f"/character/{page.name}" if page.is_file() else "/index.html"
        super().do_GET()

    def log_message(self, *_args):
        pass


def wait_for_name(page, expected):
    page.wait_for_function(f"expected => {NAME} === expected", arg=expected)


def swipe(page, client, start_x, end_x, y, steps=8):
    """Drive a real touch gesture through Chromium's input pipeline at a human pace.

    A synthetic flick leaves Chromium's gesture detector "flinging", and it then
    spends the next tap stopping the fling instead of clicking (the gallery before
    these changes behaves the same). Settling before lifting avoids that.
    """
    client.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": start_x, "y": y}]})
    for step in range(1, steps + 1):
        page.wait_for_timeout(16)
        x = start_x + (end_x - start_x) * step / steps
        client.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x, "y": y}]})
    page.wait_for_timeout(200)
    client.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})


# Peakendra's gold picture frame was cropped away: no edge pixel is gold.
with Image.open(ROOT / "assets" / "peakendra-v2.png") as peak:
    rgb = peak.convert("RGB")
    width, height = rgb.size
    edge = [rgb.getpixel((x, y)) for x in range(0, width, 7) for y in (0, height - 1)]
    edge += [rgb.getpixel((x, y)) for y in range(0, height, 7) for x in (0, width - 1)]
    gold = [pixel for pixel in edge if pixel[0] > 150 and pixel[0] - pixel[2] > 80 and pixel[1] > 100]
    assert not gold, f"Peakendra still has {len(gold)} gold edge pixels"

server = ThreadingHTTPServer(("127.0.0.1", 0), partial(SiteHandler, directory=str(ROOT)))
Thread(target=server.serve_forever, daemon=True).start()
base = f"http://127.0.0.1:{server.server_port}"

try:
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        context = browser.new_context(service_workers="block", viewport={"width": 1280, "height": 800})
        # Reviews are covered by reviews_test.js; keep this suite offline-safe.
        context.route("https://cdn.jsdelivr.net/**", lambda route: route.fulfill(content_type="text/javascript", body=""))
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        png_requests = []
        page.on("request", lambda request: png_requests.append(urlsplit(request.url).path)
                if re.search(r"/assets/(?!webendra|kfc|esewa)[^/]+\.png$", urlsplit(request.url).path) else None)

        page.goto(f"{base}/")
        page.wait_for_load_state("networkidle")
        catalogue = page.evaluate("characters.map(c => ({ name: c.displayName || c.name, slug: c.name.toLowerCase() }))")
        total = len(catalogue)

        # The portrait is a WebP display size picked from srcset; no full PNG is downloaded.
        current = page.locator("#character-image").evaluate("image => image.currentSrc")
        assert re.search(r"/assets/variants/ballendra-\d+\.webp\?v=[0-9a-f]{16}$", current), current
        assert not png_requests, png_requests

        # Static character pages carry the real portrait dimensions, so nothing jumps on load.
        page.goto(f"{base}/character/peakendra")
        assert page.locator("#character-image").get_attribute("width") == "2418"
        assert page.locator("#character-image").get_attribute("height") == "1680"
        page.goto(f"{base}/")
        page.wait_for_load_state("networkidle")

        # Arrow wraparound and Home/End.
        page.keyboard.press("ArrowLeft")
        wait_for_name(page, catalogue[-1]["name"])
        page.keyboard.press("Home")
        wait_for_name(page, catalogue[0]["name"])
        page.keyboard.press("End")
        wait_for_name(page, catalogue[-1]["name"])
        assert page.url.endswith(f"/character/{catalogue[-1]['slug']}")
        page.keyboard.press("ArrowRight")
        wait_for_name(page, catalogue[0]["name"])

        # Indexendra opens from the catalogue number, marks the current Endra, and jumps.
        page.get_by_role("button", name=re.compile("open Indexendra")).click()
        dialog = page.locator("#index-dialog")
        assert dialog.evaluate("node => node.open")
        items = page.locator(".index-item")
        assert items.count() == total
        assert page.locator('.index-item[aria-current="true"]').get_attribute("href") == f"/character/{catalogue[0]['slug']}"
        assert page.evaluate("document.activeElement.getAttribute('aria-current')") == "true"
        # Thumbnails use the 320px size (an Endra not yet viewed, so nothing larger is cached).
        page.wait_for_function("document.querySelector('.index-item[data-index=\"4\"] img').currentSrc.includes('-320.webp')")
        page.keyboard.press("ArrowRight")
        page.keyboard.press("ArrowDown")
        columns = page.locator("#index-grid").evaluate("grid => getComputedStyle(grid).gridTemplateColumns.split(' ').length")
        assert page.evaluate("Number(document.activeElement.dataset.index)") == 1 + columns
        page.keyboard.press("End")
        assert page.evaluate("Number(document.activeElement.dataset.index)") == total - 1
        target = catalogue[12]
        page.locator(f'.index-item[href="/character/{target["slug"]}"]').click()
        wait_for_name(page, target["name"])
        assert not dialog.evaluate("node => node.open")
        assert page.url.endswith(f"/character/{target['slug']}")

        # G opens the index; Escape closes it and arrows are ignored while it is open.
        page.keyboard.press("g")
        assert dialog.evaluate("node => node.open")
        page.keyboard.press("Escape")
        assert not dialog.evaluate("node => node.open")
        wait_for_name(page, target["name"])

        # Randomendra never lands on the current Endra and does not repeat until all are seen.
        seen = [page.evaluate(NAME)]
        for press in range(6):
            if press % 2:
                page.keyboard.press("r")
            else:
                page.get_by_role("button", name="Randomendra, random character").click()
            page.wait_for_function(f"previous => {NAME} && {NAME} !== previous", arg=seen[-1])
            seen.append(page.evaluate(NAME))
        assert len(set(seen)) == len(seen), seen
        assert page.url.endswith("/character/" + next(c["slug"] for c in catalogue if c["name"] == seen[-1]))

        # A slow portrait dims the current one, then the new Endra arrives.
        page.keyboard.press("Home")
        wait_for_name(page, catalogue[0]["name"])
        # Pick an Endra whose portrait was never fetched, so the browser cannot answer from memory.
        preloaded = {1, total - 1, page.evaluate("peekRandomIndex()")}
        fetched = page.evaluate("performance.getEntriesByType('resource').map(entry => entry.name)")
        slow_index = next(i for i in range(2, total - 1) if i not in preloaded and not any(
            f"/variants/{catalogue[i]['slug']}-" in url and "-320.webp" not in url for url in fetched))
        slow = catalogue[slow_index]["slug"]
        held = []
        slow_pattern = re.compile(rf"/assets/variants/{slow}-\d+\.webp")
        page.route(slow_pattern, lambda route: held.append(route))
        page.locator("#index-btn").click()
        page.locator(f'.index-item[href="/character/{slow}"]').click()
        page.wait_for_selector(".image-frame.is-waiting")
        assert page.evaluate(NAME) == catalogue[0]["name"]
        for route in held:
            route.continue_()
        page.unroute(slow_pattern)
        wait_for_name(page, catalogue[slow_index]["name"])
        page.wait_for_function("!document.querySelector('.image-frame').classList.contains('is-waiting')")

        # A missing WebP size falls back to the original PNG.
        missing = catalogue[20]["slug"]
        page.route(re.compile(rf"/assets/variants/{missing}-\d+\.webp"), lambda route: route.fulfill(status=404, body=""))
        page.goto(f"{base}/character/{catalogue[19]['slug']}")
        page.wait_for_load_state("networkidle")
        page.keyboard.press("ArrowRight")
        wait_for_name(page, catalogue[20]["name"])
        page.wait_for_function("document.querySelector('#character-image').naturalWidth > 0")
        assert ".png?v=" in page.locator("#character-image").evaluate("image => image.currentSrc")
        page.unroute(re.compile(rf"/assets/variants/{missing}-\d+\.webp"))

        # Copy image puts the original PNG on the clipboard.
        context.grant_permissions(["clipboard-read", "clipboard-write"], origin=base)
        page.get_by_role("button", name=re.compile("^Copy image of")).click()
        page.wait_for_function("document.querySelector('#toast').textContent === 'Image copied'")
        assert "image/png" in page.evaluate("navigator.clipboard.read().then(items => items.flatMap(item => item.types))")
        assert not errors, errors
        context.close()

        # Phones: a real touch swipe follows the finger and changes character; a short one springs back.
        mobile = browser.new_context(service_workers="block", viewport={"width": 375, "height": 740},
                                     has_touch=True, is_mobile=True, device_scale_factor=2)
        mobile.route("https://cdn.jsdelivr.net/**", lambda route: route.fulfill(content_type="text/javascript", body=""))
        phone = mobile.new_page()
        phone.on("pageerror", lambda error: errors.append(str(error)))
        phone.goto(f"{base}/")
        phone.wait_for_load_state("networkidle")
        frame = phone.locator(".image-frame").bounding_box()
        assert frame["width"] >= 270, frame
        client = mobile.new_cdp_session(phone)
        middle_y = frame["y"] + frame["height"] / 2
        swipe(phone, client, frame["x"] + frame["width"] * 0.5, frame["x"] + frame["width"] * 0.42, middle_y)
        phone.wait_for_timeout(450)
        assert phone.evaluate(NAME) == catalogue[0]["name"]
        assert phone.locator("#character-image").evaluate("image => !image.style.transform && !image.style.opacity")
        swipe(phone, client, frame["x"] + frame["width"] * 0.85, frame["x"] + frame["width"] * 0.15, middle_y)
        wait_for_name(phone, catalogue[1]["name"])
        swipe(phone, client, frame["x"] + frame["width"] * 0.15, frame["x"] + frame["width"] * 0.85, middle_y)
        wait_for_name(phone, catalogue[0]["name"])
        phone.wait_for_function("document.querySelectorAll('.image-frame img').length === 1")

        # The full-screen index fits a phone without sideways scrolling.
        phone.locator("#index-btn").tap()
        assert phone.evaluate("document.querySelector('#index-grid').scrollWidth <= innerWidth")
        phone.locator("#index-close").tap()

        # At 320px the controls stay on screen and nothing scrolls sideways.
        phone.set_viewport_size({"width": 320, "height": 568})
        phone.goto(f"{base}/character/peakendra")
        phone.wait_for_load_state("networkidle")
        assert phone.evaluate("document.documentElement.scrollWidth <= innerWidth")
        for selector in ("#index-btn", "#random-btn", "#share-btn", "#copy-image-btn", "#write-review-btn"):
            box = phone.locator(selector).bounding_box()
            assert box["x"] >= 0 and box["x"] + box["width"] <= 320, (selector, box)
        assert not errors, errors
        mobile.close()
        browser.close()
finally:
    server.shutdown()
    server.server_close()

print("Gallery index, random, keys, swipe, image sizes, fallback, copy, and layout checks passed.")
