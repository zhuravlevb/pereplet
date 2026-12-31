"""Look at a full offline presentation in the actual packaged MV3 extension."""

import base64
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
        expect(sheet.locator("blockquote.type2 svg")).to_have_count(2)
        assert not sheet.locator("blockquote p").text_content().startswith("«")
        for width, height, layout, body, lead, short in (
            (375, 812, "phone", 16, 22, 22),
            (480, 920, "phone", 16, 22, 22),
            (743, 980, "phone", 16, 22, 22),
            (744, 980, "tablet", 16, 29, 28),
            (940, 1100, "tablet", 16, 29, 28),
            (1024, 900, "small", 16, 29, 28),
            (1199, 1000, "small", 16, 29, 28),
            (1200, 1000, "laptop", 16, 29, 52),
            (1920, 1080, "desktop", 20, 42, 84),
            (1920, 920, "laptop", 16, 29, 52),
            (1440, 920, "laptop", 16, 29, 52),
        ):
            page.set_viewport_size({"width": width, "height": height})
            expect(sheet.locator("article")).to_have_attribute("data-layout", layout)
            page.evaluate("document.fonts.ready")
            expect(sheet.locator(".rich")).to_have_css("font-size", f"{body}px")
            expect(sheet.locator("h2")).to_have_css("font-size", f"{lead}px")
            expect(sheet.locator("blockquote p")).to_have_css("font-size", f"{short}px")
            expect(sheet.locator("blockquote footer")).to_have_css("font-style", "italic")
            expect(sheet.locator("section").nth(1)).to_have_css(
                "margin-top", "16px" if layout == "phone" else "24px"
            )
            expect(sheet.locator(".pair")).to_have_css(
                "flex-direction", "column" if layout == "phone" else "row"
            )
            expect(sheet.locator(".rich")).to_have_css("grid-column-start", "1" if width <= 940 else "2")
            geometry()
            if width == 375:
                sheet.locator(".dots button").last.click()
                expect(sheet.locator(".frame span")).to_have_text("2/2")
                sheet.locator(".dots button").last.press("ArrowRight")
                expect(sheet.locator(".frame span")).to_have_text("1/2")
                sheet.locator(".slides").evaluate("""el=>{
                    for (const [type,x] of [['touchstart',300],['touchend',70]]) {
                        const t=new Touch({identifier:1,target:el,clientX:x,clientY:100})
                        el.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,
                            touches:type==='touchstart'?[t]:[],changedTouches:[t]}))
                    }
                }""")
                expect(sheet.locator(".frame span")).to_have_text("2/2")
                sheet.locator(".dots button").first.click()
                expect(page.locator("dialog[open]")).to_have_count(0)
                show(".track")
                shot("42-tracks-narrow")
        print(
            "verified site metrics at 11 window sizes, including 920px height and mobile swipe", flush=True
        )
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
        # Test literal source lengths, alternative block styles and a portrait
        # next to a landscape without saving generated variants in the project.
        expect(sheet.locator("img[aria-busy]")).to_have_count(0, timeout=20000)
        sheet.evaluate(
            """async (host,fbx)=>{
          const {doc,images}=host.last, [text,medium,title,quote,image,pair]=doc.blocks
          const data=doc.blocks[10], illustrated=doc.blocks[14]
          const url=URL.createObjectURL(new Blob([Uint8Array.fromBase64(fbx)]))
          const blocks=[
            ...[79,80].map(n=>({...quote,text:'Ж'.repeat(n),marks:'type1'})),
            {...pair,files:['book.jpg','field.png']},
            {...illustrated,layout:'wide'},
            ...['line','bar','scatter','pie','donut'].map((chart_type,i)=>({...data,chart_type,
              legend:['left','top','right','bottom','top'][i],
              columns:data.columns.slice(0,2),rows:data.rows.map(row=>row.slice(0,2))})),
            {type:'model',files:['Сгиб.fbx']}
          ]
          host.data={doc:{...doc,blocks},images:new Map([...images,['Сгиб.fbx',url]])}
          await Promise.all([...host.shadowRoot.querySelectorAll('img')].map(img=>img.decode()))
        }""",
            base64.b64encode(assets["Сгиб.fbx"]).decode(),
        )
        expect(sheet.locator("blockquote p").first).to_have_css("font-size", "52px")
        expect(sheet.locator("blockquote p").last).to_have_css("font-size", "42px")
        images = sheet.locator(".pair img")
        a, b = [images.nth(i).bounding_box() for i in [0, 1]]
        assert abs(a["height"] - b["height"]) < 1 and a["width"] < b["width"]
        expect(sheet.locator("figure .plot")).to_have_count(5)
        expect(sheet.locator(".diagram .ring")).to_have_count(2)
        expect(sheet.locator(".diagram path")).to_have_count(1)
        expect(sheet.locator(".diagram rect")).to_have_count(3)
        geometry()
        show(".mesh-tools")
        sheet.locator(".mesh-tools button").click()
        view.first.wait_for()
        assert view.first.evaluate("el=>el.getRootNode().activeElement===el")
        sheet.locator(".mesh-tools button").click()
        expect(view).to_have_count(0)
        print("verified 79/80-letter quotes, unequal images, five charts and FBX", flush=True)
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
