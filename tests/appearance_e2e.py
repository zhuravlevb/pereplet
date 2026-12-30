"""Verify the opening and edit project-level art in a built MV3 extension."""

import os

from artwork import picture
from extension_e2e import EXTENSION_ORIGIN, ROOT, SCREENS, check_opening, expect, inspection_copy, run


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
        page.screenshot(path=SCREENS / (name + ".png"))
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
        page.locator(".card-body").filter(has_text="книжной ярмарки").first.click()
        sheet.wait_for()
        demo = next(p for p in service.projects("works") if "книжной" in p["title"])
        project = "works", demo["project_id"]
        before = service.get(*project)
        btn("Тёмная").click()
        size(1440, 1260)
        check_opening(page)
        shot("35-opening-dark")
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
        btn("Перенос").click()
        expect(page.locator(".manual-appearance")).to_contain_text("#153428")
        btn("Скопировать цвет").click()
        expect(page.locator("#feedback")).to_contain_text("Скопировано")
        shot("38-transfer-appearance")
        # No clipboard read permission or site connection is required by the extension.
        page.get_by_role("combobox", name="Версии").select_option(before["head"])
        expect(page.locator(".manual-appearance")).not_to_contain_text("#153428")
        with page.expect_download() as downloaded:
            btn("Скачать обложку").click()
        assert (
            downloaded.value.path().read_bytes() == service.file(*project, poster.name, before["head"])[0]
        )
        assert not service.journal.jobs()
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
