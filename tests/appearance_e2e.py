"""Verify the opening and edit project-level art in a built MV3 extension."""

import os
import threading

from artwork import picture
from extension_e2e import EXTENSION_ORIGIN, ROOT, SCREENS, check_opening, expect, inspection_copy, run


def typography(page):
    # Exercise the shipped shadow component, including emphasis across a
    # word boundary. Check actual line boxes at widths between 320 and 1280.
    results = page.evaluate(r"""async () => {
        const host = document.createElement('pereplet-preview')
        host.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden'
        const text = 'На <b>площади</b> и <em>в</em> метро<br>Проект <strong>о</strong> городе'
        const doc={title:'Вывески в городе',blocks:[
            {type:'text',format:'html',text},
            {type:'text',text:'От вокзала к парку и до дома.\nВ парке много деревьев.',caption:'Печать на бумаге'}
        ]}
        document.body.appendChild(host)
        try {
            host.data = {doc,images:new Map()}
            const root = host.shadowRoot
            await document.fonts.ready
            const pairs = [[root.querySelector('h1'),'в'],[root.querySelector('p'),'к'],
                [root.querySelector('figcaption'),'на']]
            let checked = 0
            for (const width of [320,375,390,480,600,768,960,1042,1280]) {
                host.style.width=width+'px'
                for(const [element,word] of pairs) {
                    const text=element.firstChild
                    const start=text.data.indexOf(' '+word+'\u00a0')+1
                    if(start<1)throw Error('Missing binding for '+word)
                    const box=i=>{
                        const r=new Range()
                        r.setStart(text,i)
                        r.setEnd(text,i+1)
                        return r.getBoundingClientRect()
                    }
                    if(box(start).top!==box(start+word.length+1).top) throw Error('Dangling '+word+' at '+width)
                    checked++
                }
            }
            return {checked, rich:root.querySelector('.rich').textContent, raw:doc.blocks[0].text===text,
                    plain:root.querySelector('p').textContent}
        } finally {host.remove()}
    }""")
    assert results["checked"] == 27 and results["raw"]
    assert results["rich"] == "На\u00a0площади и\u00a0в\u00a0метроПроект о\u00a0городе"
    assert (
        results["plain"]
        == "От\u00a0вокзала к\u00a0парку и\u00a0до\u00a0дома.\nВ\u00a0парке много деревьев."
    )
    print("verified wrapping at nine widths, inline emphasis, soft and hard spaces", flush=True)


def scenario(page, service, settings):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(30000)

    def btn(label):
        return page.get_by_role("button", name=label, exact=True).first

    def shot(name):
        page.mouse.move(0, 0)
        page.evaluate("document.fonts.ready")
        page.wait_for_timeout(200)
        page.screenshot(path=SCREENS / (name + ".png"), full_page=name == "38-transfer-appearance")
        if os.getenv("PEREPLET_INSPECT_UI"):
            inspection_copy(page, name, settings.api_key)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
        print("checked", name, flush=True)

    def size(width, height):
        page.set_viewport_size(dict(width=width, height=height))

    modal = page.locator("dialog[open]")
    sheet = page.locator(".sheet pereplet-preview")
    poster = ROOT / "examples/pole-cover.jpg"

    def choose(content):
        modal.locator("input[type=file]").set_input_files(
            {
                "name": poster.name,
                "mimeType": "image/jpeg",
                "buffer": content,
            }
        )

    def save():
        modal.get_by_role("button", name="Сохранить версию", exact=True).click()
        modal.wait_for(state="hidden")

    try:
        page.goto(EXTENSION_ORIGIN + "/index.html")
        page.locator("input[name=key]").fill(settings.api_key)
        btn("Подключить").click()
        # A slow image endpoint must not block editing or change the page geometry.
        original_file = service.file
        gate = threading.Event()

        def delayed(*args, **kwargs):
            if kwargs.get("optimized", True):
                assert gate.wait(timeout=20)
            return original_file(*args, **kwargs)

        def boxes():
            return sheet.locator("img").evaluate_all(
                "els => els.map(el => {const r = el.getBoundingClientRect();return [r.width,r.height]})"
            )

        service.file = delayed
        try:
            page.locator(".card-body").filter(has_text="книжной ярмарки").first.click()
            sheet.wait_for()
            expect(page.locator("body")).not_to_have_attribute("aria-busy", "true")
            expect(btn("Добавить блок")).to_be_enabled()
            expect(sheet.locator("section")).to_have_count(6)
            expect(sheet.locator("img[aria-busy=true]").first).to_be_visible()
            page.evaluate("document.fonts.ready")
            pending = boxes()
            assert len(pending) >= 5 and pending[0][1] > 0
        finally:
            gate.set()
            service.file = original_file
        expect(sheet.locator("img[aria-busy]")).to_have_count(0, timeout=20000)
        assert boxes() == pending
        assert sheet.locator("img").evaluate_all("els => els.every(el => el.naturalWidth > 0)")
        typography(page)
        assert "для\u00a0книжной" in page.locator(".doc-label h1").text_content()
        assert "для\u00a0книжной" in sheet.locator("h1").text_content()
        demo = next(p for p in service.projects("works") if "книжной" in p["title"])
        project = "works", demo["project_id"]
        before = service.get(*project)
        btn("Тёмная").click()
        size(1440, 1260)
        check_opening(page)
        shot("35-opening-dark")
        btn("Вид на телефоне").click()
        expect(sheet.locator("article")).to_have_attribute("data-layout", "phone")
        shot("47-phone-view")
        btn("Вид на компьютере").click()
        size(390, 844)
        check_opening(page)
        size(1440, 960)
        btn("Оформление").click()
        with page.expect_download() as downloaded:
            btn("Скачать оригинал").click()
        assert downloaded.value.path().read_bytes() == poster.read_bytes()
        choose(picture(kind="PNG"))
        expect(modal.locator(".warning").first).to_contain_text("JPEG")
        choose(picture(size=(1600, 1140)))
        expect(modal.locator(".warning").first).to_contain_text("1140")
        page.keyboard.press("Escape")
        assert service.status(*project)["revision"] == before["revision"]
        btn("Оформление").click()
        field = modal.locator("#paper-hex")
        field.fill("#abc")
        btn("Сохранить версию").click()
        expect(modal.locator("#modal-error")).to_contain_text("#123ABC")
        field.fill("#F7F4E8")
        expect(modal.locator("article")).to_have_css("background-color", "rgb(247, 244, 232)")
        page.keyboard.press("Escape")
        btn("Оформление").click()
        field.fill("#F7F4E8")
        shot("36-appearance-dark")
        size(375, 812)
        assert modal.evaluate("(el) => el.scrollWidth <= el.clientWidth + 1")
        shot("37-appearance-narrow")
        size(1440, 960)
        drawing = picture(color="#275238")
        choose(drawing)
        expect(modal.locator(".cover-picker")).to_contain_text("pole-cover-2.jpg")
        modal.locator("input[name=message]").fill("Тёмный фон и зелёная обложка")
        field.fill("#153428")
        save()
        check_opening(page)
        expect(sheet.locator("article")).to_have_css("background-color", "rgb(21, 52, 40)")
        expect(sheet.locator("h1")).to_have_css("color", "rgb(255, 255, 255)")
        expect(sheet.locator("figcaption").first).to_have_css("color", "rgb(255, 255, 255)")
        after = service.get(*project)
        assert after["meta"]["background"] == "#153428" and after["blocks"] == before["blocks"]
        assert after["validation"]["uploads"] == before["validation"]["uploads"] == 6
        assert service.file(*project, poster.name, optimized=False)[0] == poster.read_bytes()
        assert service.file(*project, "pole-cover-2.jpg", optimized=False)[0] == drawing
        assert len(service.versions(*project)) == 2
        # A mobile page is white. This is purely a reader preference, not
        # a change to the author's saved background or a new revision.
        btn("Вид на телефоне").click()
        expect(sheet.locator("article")).to_have_css("background-color", "rgb(255, 255, 255)")
        expect(sheet.locator("h1")).to_have_css("color", "rgb(21, 21, 20)")
        assert abs(sheet.bounding_box()["width"] - 390) < 1
        btn("Вид на компьютере").click()
        expect(sheet.locator("article")).to_have_css("background-color", "rgb(21, 52, 40)")
        size(390, 844)
        expect(sheet.locator("article")).to_have_css("background-color", "rgb(255, 255, 255)")
        size(1440, 960)
        expect(sheet.locator("article")).to_have_css("background-color", "rgb(21, 52, 40)")
        assert service.get(*project)["head"] == after["head"]
        assert service.get(*project)["meta"]["background"] == "#153428"
        assert len(service.versions(*project)) == 2
        btn("Перенести").click()
        page.get_by_text("Параметры переноса", exact=False).first.click()
        expect(page.locator(".manual-appearance")).to_contain_text("#153428")
        expect(page.locator(".manual-appearance .swatch rect")).to_have_css("fill", "rgb(21, 52, 40)")
        shot("38-transfer-appearance")
        btn("Скопировать цвет").click()
        expect(page.locator("#feedback")).to_contain_text("Скопировано")
        # No clipboard read permission or site connection is required by the extension.
        page.get_by_role("combobox", name="Версии").select_option(before["head"])
        expect(page.locator(".manual-appearance")).not_to_contain_text("#153428")
        with page.expect_download() as downloaded:
            btn("Скачать обложку").click()
        assert (
            downloaded.value.path().read_bytes() == service.file(*project, poster.name, before["head"])[0]
        )
        assert not service.journal.jobs()
        btn("Превью").click()
        btn("Версии").click()
        btn("Сравнить").click()
        diff = page.locator(".paper-diff")
        expect(diff.locator("img")).to_have_count(2, timeout=20000)
        expect(diff.locator(".split>div").first).to_contain_text("#FFFFFF")
        expect(diff.locator(".split>div").last).to_contain_text("#153428")
        expect(page.locator(".change")).to_have_count(1)
        btn("Превью").click()
        btn("Оформление").click()
        btn("Убрать обложку").click()
        btn("Белый").click()
        save()
        expect(sheet.locator(".blank-cover")).to_have_text("Без обложки")
        expect(sheet.locator("article")).to_have_css("background-color", "rgb(255, 255, 255)")
        assert len(service.versions(*project)) == 3
        assert not errors, errors
        print(
            "verified JPEG download, bad files, cancel, color contrast, replacement, diff, reset",
            flush=True,
        )
    except Exception:
        print("page errors", errors, flush=True)
        print(page.locator("body").inner_text()[:1000], flush=True)
        page.screenshot(path=SCREENS / "appearance-failure.png")
        raise


if __name__ == "__main__":
    run(scenario)
