"""Run a toolbar click and two-way transfer in the actual MV3 build.

Use the disconnected test container. Playwright fulfils the entire disposable
editor page and its sample assets locally. There are no real network calls to a
site. No additional extension permissions, flags or session grants are injected.
"""

import hashlib
import os
import random
from io import BytesIO

from extension_e2e import EXTENSION_ORIGIN, ROOT, SCREENS, expect, inspection_copy, run
from PIL import Image

DRAFT = "https://hsedesign.ru/edit/" + "a" * 32
FILES = "https://files.mediiia.ru/local/"
ORIGINAL = "https://files.mediiia.ru/postimages/1/" + "c" * 32 + "/saved-original.png"
DISPLAY = ORIGINAL.replace("original", "w800")
MOUNTED = ORIGINAL.replace("original", "w400")


def scenario(tab, service, settings):
    sample = {name: (ROOT / "examples" / name).read_bytes() for name in ("field.png", "pole-cover.jpg")}
    large = os.getenv("PEREPLET_TEST_LARGE") == "1"
    if large:
        # A reproducible fixture that still exceeds two 3 MiB slices after PNG optimization.
        size = (1536, 1440)
        pixels = random.Random(42).randbytes(3 * size[0] * size[1])
        stream = BytesIO()
        Image.frombytes("RGB", size, pixels).save(stream, "PNG", compress_level=1)
        sample["field.png"] = stream.getvalue()
    title = "Пробный оттиск"
    doc = service.create(
        "works",
        title,
        blocks=[
            {
                "type": "quote",
                "text": "В печати есть ритм.",
                "author": "Художник",
                "marks": "type2",
                "color": "#000000",
            },
            {"type": "image", "files": ["field.png"], "caption": "Поле"},
            {"type": "text", "text": "Набросок для каталога."},
        ],
        assets=sample,
        cover="pole-cover.jpg",
        background="#153428",
    )
    expected = {a["name"]: a["copy"] for a in doc["validation"]["assets"]}
    # GetMany returns a new file ID. Serve the exact optimized bytes sent to the uploader.
    sample["field.png"], _ = service.file("works", doc["project_id"], "field.png")
    assert hashlib.sha256(sample["field.png"]).hexdigest() == expected["field.png"]
    if large:
        field = next(a for a in doc["validation"]["assets"] if a["name"] == "field.png")
        assert min(field["bytes"], len(sample["field.png"])) > 6 * 1024 * 1024
    ctx = tab.context
    log = []
    errors = []
    previews = []
    available = large

    def locally(route):
        req = route.request
        if req.url == DRAFT and req.is_navigation_request():
            log.append("editor")
            route.fulfill(
                content_type="text/html",
                body="""<!doctype html>
                <div id="root"><div class="project-edit-longread">
                <div id="anchor-navigation-portal"></div>Offline test</div></div>
                <div id="lg-presentation-portal"><div></div></div>""",
            )
        elif req.url in (DISPLAY, MOUNTED):
            previews.append((req.url, req.resource_type))
            if req.resource_type == "fetch":
                assert "cookie" not in req.headers and "referer" not in req.headers
            width = 800 if req.url == DISPLAY else 400
            data = BytesIO()
            Image.new("RGB", (width, width // 2), "green").save(data, "PNG")
            route.fulfill(
                status=200 if available else 404,
                content_type="image/png",
                body=data.getvalue() if available else b"",
                headers={"Access-Control-Allow-Origin": "https://hsedesign.ru"},
            )
        elif req.url in (ORIGINAL, FILES + "pole-cover.jpg"):
            name = "field.png" if req.url == ORIGINAL else "pole-cover.jpg"
            log.append(name)
            assert "cookie" not in req.headers and "referer" not in req.headers
            body = sample[name]
            if not large and req.url == ORIGINAL and log.count(name) == 1:
                # The first response cannot prove the saved block. Resume must
                # re-read it and never upload the same image or append it again.
                body = body[:-1] + bytes([body[-1] ^ 1])
            route.fulfill(
                content_type="image/jpeg" if name.endswith(".jpg") else "image/png",
                body=body,
                headers={"Access-Control-Allow-Origin": "https://hsedesign.ru"},
            )
        else:
            errors.append("Unexpected request")
            route.abort()

    ctx.route("https://**/*", locally)
    tab.on("pageerror", lambda e: errors.append(str(e)))
    tab.goto(DRAFT)
    assert log == ["editor"]
    tab.add_script_tag(path=str(ROOT / "tests/tab-fixture.js"), type="module")
    tab.wait_for_function("() => !!window.checkEditor")

    def choose_editor(target):
        target.bring_to_front()
        cdp = ctx.browser.new_browser_cdp_session()
        try:
            tabs = cdp.send("Target.getTargets", {"filter": [{"type": "tab"}]})["targetInfos"]
            chosen = next(t for t in tabs if t["url"] == target.url)
            cdp.send(
                "Extensions.triggerAction",
                {"targetId": chosen["targetId"], "id": EXTENSION_ORIGIN.split("://")[1]},
            )
        finally:
            cdp.detach()

    with ctx.expect_page(timeout=15000) as opened:
        choose_editor(tab)
    page = opened.value
    page.wait_for_url(EXTENSION_ORIGIN + "/index.html")
    page.set_default_timeout(12000)
    page.on("pageerror", lambda e: errors.append(str(e)))

    def btn(label):
        return page.get_by_role("button", name=label, exact=True).first

    def editor():
        return tab.evaluate("window.checkEditor()")

    def finished():
        btn("Открыть в Pereplet").wait_for(timeout=40000)
        assert not errors, errors

    def shot(name):
        if large:
            return
        page.mouse.move(0, 0)
        page.evaluate("document.fonts.ready")
        page.screenshot(path=SCREENS / (name + ".png"), full_page=True)
        if os.getenv("PEREPLET_INSPECT_UI"):
            inspection_copy(page, name, settings.api_key)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")

    modal = page.locator("dialog[open]")
    try:
        page.locator("input[name=key]").fill(settings.api_key)
        btn("Подключить").click()
        page.locator(".card-body").filter(has_text=title).click()
        btn("Перенести").click()

        # A toolbar grant can change while a plan is on screen. Reuse this
        # Pereplet tab, invalidate the old plan and require a new check.
        btn("Проверить черновик").click()
        expect(btn("Перенести в черновик HSE Design")).to_be_enabled()
        other = ctx.new_page()
        second_draft = "https://hsedesign.ru/edit/" + "d" * 32
        other.route(second_draft, lambda route: route.fulfill(content_type="text/html", body="Test draft"))
        other.goto(second_draft)
        choose_editor(other)
        expect(page.locator(".chosen-tab")).to_contain_text("Название недоступно")
        expect(page.locator(".chosen-tab")).not_to_contain_text("Без названия")
        expect(page.locator(".chosen-tab")).not_to_contain_text("dddddddd")
        expect(btn("Перенести в черновик HSE Design")).to_have_count(0)
        other.set_content("""
            <div id="root"><div class="project-edit-longread">
            <div id="anchor-navigation-portal"></div></div></div>
            <div id="lg-presentation-portal"><div></div></div>
        """)
        other.add_script_tag(path=str(ROOT / "tests/tab-fixture.js"), type="module")
        other.wait_for_function("() => !!window.checkEditor")
        other.evaluate("checkEditor().project.title[0].name='Название появилось'")
        btn("Загрузить название ещё раз").click()
        expect(page.locator(".chosen-tab")).to_contain_text("Название появилось")
        expect(btn("Загрузить название ещё раз")).to_have_count(0)
        assert other.evaluate("checkEditor().log") == []
        other.close()
        expect(page.locator(".tab-guide")).to_be_visible()
        expect(page.get_by_text("Черновик не выбран", exact=False).first).to_be_visible()
        expect(btn("Проверить черновик")).to_have_count(0)
        # A late settings panel has no label yet. Resolve the saved card
        # without requiring a second click or treating the draft as untitled.
        tab.evaluate(
            "window.panel = document.querySelector('#lg-presentation-portal > div'); panel.remove()"
        )
        choose_editor(tab)
        expect(page.locator(".chosen-tab")).to_contain_text(title)
        tab.evaluate("document.querySelector('#lg-presentation-portal').append(window.panel)")
        expect(page.locator(".chosen-tab")).not_to_contain_text("aaaaaaaa")
        expect(btn("Проверить черновик")).to_be_enabled()
        assert [p for p in ctx.pages if p.url == page.url] == [page]
        assert editor()["log"] == [] and not service.journal.jobs()
        print("Checked toolbar reselection, closed draft and return without writing", flush=True)

        # Matching titles alone do not link a non-empty draft. The message
        # must not point at a comparison the author cannot start.
        tab.evaluate(
            """() => {
            const {rows, project} = checkEditor()
            rows.push({postId: 'existing', longreadId: project.longreadId, position: 0,
                       style: 'normal', text: 'Текст из редактора', attachments: []})
        }"""
        )
        btn("Проверить черновик").click()
        warning = page.locator(".check-error")
        expect(warning).to_contain_text("пустой черновик")
        expect(warning).not_to_contain_text("Сверить изменения")
        expect(btn("Сверить изменения")).to_have_count(0)
        assert editor()["log"] == [] and not service.journal.jobs()
        tab.evaluate("checkEditor().rows.pop()")

        # No browser sign-in, site requests or real profiles. Retry from the
        # same panel and verify each denial comes before the first upload.
        def blocked(reason):
            btn("Проверить черновик").click()
            page.get_by_text(reason, exact=False).first.wait_for()
            assert btn("Перенести в черновик HSE Design").count() == 0
            assert editor()["log"] == [] and tab.evaluate("window.checkUploads()") == {}
            text = page.locator("body").inner_text()
            assert "mock-artist" not in text and "private-sign" not in text
            assert "Запись недоступна" not in text

        tab.evaluate("checkEditor().project.status = 10")
        blocked("Проект уже доступен по ссылке")
        tab.evaluate("Object.assign(checkEditor().project, { status: 0, coAuthorIds: ['other'] })")
        blocked("У проекта есть соавторы")
        tab.evaluate("checkEditor().project.coAuthorIds = []; checkEditor().context.isLMSMain = true")
        blocked("Проект связан с курсом")
        tab.evaluate("checkEditor().context.isLMSMain = false; localStorage.setItem('userId', 'other')")
        blocked("Вкладка редактора и браузер указывают на разные профили")
        tab.evaluate("localStorage.removeItem('userId'); checkEditor().context.profileId = null")
        blocked("Pereplet не видит активный профиль")
        shot("56-profile-check")
        tab.evaluate("checkEditor().context.profileId = 'mock-artist'")
        tab.evaluate("checkEditor().project.teams = [{moderationType: 3}]")
        print("Checked draft diagnostics, retry, missing storage ID and regular team editor", flush=True)
        tab.evaluate("checkEditor().project.title = []")
        choose_editor(tab)
        expect(page.locator(".chosen-tab")).to_contain_text("Без названия")
        btn("Проверить черновик").click()
        expect(btn("Перенести в черновик HSE Design")).to_be_enabled()
        expect(page.locator(".review")).to_contain_text("останется без названия")
        page.locator(".review-details details > summary").first.click()
        expect(page.locator(".op-list .swatch rect")).to_have_css("fill", "rgb(21, 52, 40)")
        assert editor()["log"] == []
        shot("53-draft-review")
        btn("Перенести в черновик HSE Design").click()
        if not large:
            page.get_by_text("Не удалось сверить порядок вложений", exact=False).wait_for(timeout=40000)
            expect(page.locator(".meter")).to_contain_text("1 / 3")
            partial = editor()["log"]
            assert partial == ["background", "add:quote", "upload:field.png", "add:image"]
            btn("Журнал").click()
            page.locator("button.log").click()
            btn("Проверить и продолжить").click()
            expect(btn("Продолжить")).to_be_enabled()
            expect(page.locator(".review")).to_contain_text("Готово 2 из 3")
            assert editor()["log"] == partial
            assert log == ["editor", "field.png", "field.png"]
            btn("Продолжить").click()
            btn("Повторить проверку").wait_for(timeout=40000)
            expect(page.locator(".check-error")).to_contain_text("Блок 2, изображение 1")
            assert len(previews) > 1 and set(previews) == {(DISPLAY, "fetch")}
            assert service.journal.jobs()[0]["state"] == "paused"
            previous = editor()
            available = True
            btn("Повторить проверку").click()
            finished()
            assert editor() == previous
        finished()
        expect(page.locator(".progress")).to_contain_text("Проверено изображений")
        assert previews[-1] == (DISPLAY, "fetch")
        assert editor()["project"]["title"] == []
        tab.evaluate("name => checkEditor().project.title = [{lang:'Ru', name}]", title)
        saved = editor()
        assert saved["log"] == [
            "background",
            "add:quote",
            "upload:field.png",
            "add:image",
            "add:normal",
            "upload:pole-cover.jpg",
            "cover",
        ], saved["log"]
        assert saved["project"]["additionalInfo"]["color"] == "#153428"
        assert saved["project"]["tags"] == ["private-tag"]
        assert saved["project"]["titleImages"][0]["fileId"] == "upload2"
        assert tab.evaluate("window.checkUploads()") == expected
        print("Checked toolbar grant, settings, attachments and successful verification", flush=True)
        btn("Открыть в Pereplet").click()
        btn("Изменить · 1").click()
        modal.locator('input[value="type1"]').check()
        btn("Сохранить версию").click()
        modal.wait_for(state="hidden")
        page.locator(".line").nth(2).hover()
        btn("Изменить · 3").click()
        btn("Убрать блок").click()
        btn("Убрать блок").click()
        modal.wait_for(state="hidden")
        page.locator(".line .grip").nth(1).press("ArrowUp")
        expect(page.locator("body")).not_to_have_attribute("aria-busy", "true", timeout=20000)
        assert service.get("works", doc["project_id"])["blocks"][0]["type"] == "image"
        btn("Перенести").click()
        # A linked draft checked in New draft mode can go straight to
        # comparison. It must still require review and removal consent.
        action = page.get_by_role("combobox", name="Действие")
        expect(action).to_have_value("sync")
        action.select_option("push")
        btn("Проверить черновик").click()
        expect(warning).to_contain_text("уже есть блоки")
        expect(btn("Сверить изменения")).to_be_enabled()
        assert editor()["log"] == saved["log"]
        btn("Сверить изменения").click()
        consent = page.get_by_role("checkbox", name="Подтверждаю удаление из черновика")
        expect(page.locator(".review-details .op-list")).to_contain_text("1. Цитата, Лапки")
        expect(consent).not_to_be_checked()
        expect(btn("Применить изменения")).to_be_disabled()
        expect(page.locator(".review")).to_contain_text("Набросок для каталога.")
        consent.check()
        expect(btn("Применить изменения")).to_be_enabled()
        btn("Назад").click()
        expect(action).to_have_value("sync")
        expect(warning).to_have_count(0)
        btn("Сверить изменения").click()
        expect(consent).not_to_be_checked()
        expect(btn("Применить изменения")).to_be_disabled()
        page.locator(".toast").wait_for(state="hidden")
        shot("54-confirm-removal")
        assert editor()["log"] == saved["log"]
        consent.check()
        btn("Применить изменения").click()
        finished()
        now = editor()
        assert now["log"] == saved["log"] + ["replace:post0", "remove:post2", "move:post1:-1"], now["log"]
        assert [r["style"] for r in now["rows"]] == ["image", "quote"]
        assert "type1" in str(now["rows"][1]["additionalInfo"])
        assert now["project"] == saved["project"]
        checks = 1 if large else 3
        assert log == ["editor"] + ["field.png"] * checks, log
        jobs = service.journal.jobs()
        assert len(jobs) == 2
        for job in jobs:
            record = service.journal.jobs(job["id"])
            assert record["state"] == "done"
            assert all(
                s not in str(record)
                for s in [
                    "private-sign",
                    "private-tag",
                    "mock-artist",
                    FILES,
                    "postimages/",
                    settings.api_key,
                ]
            )
        print(
            "Checked review reset, explicit delete consent, marks, position, journal and retained uploads",
            flush=True,
        )
        btn("Библиотека").click()
        page.locator(".library .draft-actions").wait_for()
        expect(page.locator("body")).not_to_have_attribute("aria-busy", "true")
        # Simulate the editor having cached a 404 for another screen width.
        available = False
        tab.evaluate(
            """url => {
                const image = new Image()
                image.id = 'missing'
                document.querySelector('.project-edit-longread').append(image)
                image.src = url
            }""",
            MOUNTED,
        )
        tab.wait_for_function("() => missing.complete && !missing.naturalWidth")
        assert previews[-1] == (MOUNTED, "image")
        available = True
        page.locator(".library").get_by_role("button", name="Проверить изображения").click()
        expect(page.locator(".toast")).to_contain_text("Снова открылись в редакторе")
        tab.wait_for_function("() => missing.naturalWidth === 400")
        assert (MOUNTED, "fetch") in previews
        assert len(service.journal.jobs()) == 2 and editor() == now
        btn("Импортировать в Pereplet").click()
        btn("Проверить перед сохранением").click()
        expect(btn("Импортировать в Pereplet")).to_be_enabled()
        btn("Импортировать в Pereplet").click()
        finished()
        reverse = next(j for j in service.journal.jobs() if j["kind"] == "pull")
        assert reverse["project"] != doc["project_id"]
        received = service.get(reverse["library"], reverse["project"])
        assert received["meta"]["background"] == "#153428"
        assert (
            received["validation"]["cover"]["source"]
            == hashlib.sha256(sample["pole-cover.jpg"]).hexdigest()
        )
        assert received["blocks"][1]["marks"] == "type1"
        image = received["blocks"][0]["files"][0]
        asset = next(a for a in received["validation"]["assets"] if a["name"] == image)
        assert asset["source"] == hashlib.sha256(sample["field.png"]).hexdigest()
        if large:
            print("Verified three slices in each direction through chrome.scripting", flush=True)
        assert len(service.versions(reverse["library"], reverse["project"])) == 1
        assert editor() == now
        assert log.count("field.png") == checks + 2 and log.count("pole-cover.jpg") == 2, log
        print(
            "Checked reverse transfer from the bound tab, JPEG and media hashes, no extra writes",
            flush=True,
        )
    except Exception:
        page.screenshot(path=SCREENS / "tab-failure.png")
        print("Progress", editor()["log"], "intercepted", log, "errors", errors, flush=True)
        print("UI", page.locator("body").inner_text()[-720:].replace(settings.api_key, "***"), flush=True)
        raise


if __name__ == "__main__":
    run(scenario)
