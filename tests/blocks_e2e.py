"""Look at a full offline presentation in the actual packaged MV3 extension."""

import os

from asset_samples import example
from extension_e2e import EXTENSION_ORIGIN, ROOT, SCREENS, expect, inspection_copy, run


def scenario(page, service, settings):
    sample, assets = example()
    assets["book.jpg"] = (ROOT / "examples/pole-cover.jpg").read_bytes()
    doc = service.create("works", sample["title"], blocks=sample["blocks"], assets=assets, cover="book.jpg")
    errors, requests, notices = [], [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: requests.append(r.url))
    page.on("console", lambda e: notices.append(e.text[:180]) if e.type in ("error", "warning") else None)
    page.set_default_timeout(12000)

    def btn(label):
        return page.get_by_role("button", name=label, exact=True)

    sheet = page.locator(".sheet pereplet-preview")

    def shot(name):
        page.evaluate("document.fonts.ready")
        page.wait_for_timeout(200)
        page.screenshot(path=SCREENS / (name + ".png"))
        if os.getenv("PEREPLET_INSPECT_UI"):
            inspection_copy(page, name, settings.api_key)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
        print("checked", name, flush=True)

    def show(css):
        sheet.locator(css).first.evaluate("(el)=>el.scrollIntoView({block:'center',behavior:'instant'})")

    def geometry():
        broken = sheet.locator("section").evaluate_all(
            """rows=>rows.map((r,i)=>[i,r.scrollWidth,r.clientWidth,r.clientHeight,r.querySelector('.missing')?.textContent]).filter(row=>row[1]>row[2]+2||row[3]<5||row[4])"""
        )
        assert not broken, broken

    try:
        page.goto(EXTENSION_ORIGIN + "/index.html")
        page.locator("input[name=key]").fill(settings.api_key)
        btn("Подключить").click()
        page.locator(".card-body").filter(has_text=sample["title"]).first.click()
        sheet.wait_for()
        expect(sheet.locator("section")).to_have_count(18)
        expect(sheet.locator("iframe, object, embed")).to_have_count(0)
        expect(sheet.locator(".missing")).to_have_count(0)
        assert "«" in sheet.locator("blockquote p").text_content()
        for width in [375, 480, 768, 1024, 1440]:
            page.set_viewport_size({"width": width, "height": 920})
            page.evaluate("document.fonts.ready")
            geometry()
            if width == 375:
                show(".track")
                shot("42-tracks-narrow")
        show("blockquote")
        shot("43-quote")
        audio = sheet.locator("audio")
        expect(audio).to_have_count(2)
        for i in [0, 1]:
            audio.nth(i).evaluate("async a=>{a.muted=true;await a.play();a.pause()}")
            assert audio.nth(i).evaluate("a=>a.readyState>0 && a.duration>0")
        show(".diagram")
        shot("44-chart")
        sheet.locator(".diagram summary").click()
        assert sheet.locator(".chart-data tbody tr").count() == 3
        assert sheet.locator(".chart-data tbody tr").nth(1).locator("td").nth(1).text_content() == "145"
        sheet.locator(".diagram summary").click()
        assert (
            sheet.locator("section").nth(13).locator("a").get_attribute("href")
            == sample["blocks"][13]["url"]
        )
        assert not [r for r in requests if r.endswith("/mesh.js")]
        show(".illustrated")
        shot("45-image-link")
        show(".mesh-tools")
        sheet.locator(".mesh-tools button").click()
        view = sheet.locator(".mesh-stage canvas,.mesh-stage svg")
        view.first.wait_for()
        focus = view.first.evaluate(
            "el=>[document.activeElement?.tagName,el.getRootNode().activeElement?.tagName,el.matches(':focus'),document.hasFocus()]"
        )
        print("focus", focus, flush=True)
        assert view.first.evaluate("el=>el.getRootNode().activeElement===el")
        assert page.locator("dialog[open]").count() == 0
        frame = view.first.screenshot()
        view.first.press("ArrowRight")
        page.wait_for_timeout(150)
        assert view.first.screenshot() != frame
        show(".mesh-stage")
        shot("46-model")
        print("rendered GLB with", sheet.locator(".mesh-stage").get_attribute("data-renderer"), flush=True)
        sheet.locator(".mesh-tools button").click()
        expect(view).to_have_count(0)
        assert page.locator("dialog[open]").count() == 0
        assert not [
            r
            for r in requests
            if r.startswith(("https://", "http://")) and not r.startswith("http://127.0.0.1:8765/")
        ], requests[-5:]
        assert not errors, errors
        print(
            "verified 18 blocks, no third-party requests, responsive preview, audio and model",
            doc["head"][:8],
            flush=True,
        )
    except Exception:
        print("page errors", errors, notices[-5:], flush=True)
        print(page.locator("body").inner_text()[:620], flush=True)
        page.screenshot(path=SCREENS / "blocks-failure.png")
        raise


if __name__ == "__main__":
    run(scenario)
