"""Headless Chromium in a disposable profile. Runs against the built MV3 package.

Run after npm run build on an isolated machine or in the dedicated test image.
No real drafts, external network requests or personal profiles are used.
"""

from __future__ import annotations

import asyncio
import os
import secrets
import shutil
import socket
import tempfile
import threading
import time
import zipfile
from pathlib import Path

import httpx
import uvicorn
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from playwright.sync_api import expect, sync_playwright

from pereplet.api import create_app
from pereplet.config import EXTENSION_ORIGIN, Settings
from pereplet.paths import ROOT, Library

SCREENS = Path(os.getenv("PEREPLET_SCREENSHOTS", ROOT / "test-results"))
SCREENS.mkdir(exist_ok=True, parents=True)
EXTENSION = ROOT / "dist/extension"
URL = "http://127.0.0.1:8765"


def inspection_copy(page, name, key):
    """Local, script-free copies of the test DOM for independent layout tools.

    Only the disposable fixtures from this test are eligible. Resolve local
    object URLs while the page is still open, remove any form values.
    """
    folder = SCREENS / "ui"
    folder.mkdir(exist_ok=True)
    for mask in ("*.woff2", "*.css", "icon*.png"):
        for path in EXTENSION.glob(mask):
            shutil.copyfile(path, folder / path.name)
    # This audit covers application chrome. Preserve each author's own typography,
    # words and colours as a capture from its independent Shadow DOM, like an image.
    # Live assertions and the unaltered page screenshots still include the originals.
    previews = page.locator("pereplet-preview")
    art = []
    scroll_y = page.evaluate("scrollY")
    for i in range(previews.count()):
        filename = f"{name}-artwork-{i}.png"
        preview_element = previews.nth(i)
        if preview_element.is_visible():
            preview_element.screenshot(path=folder / filename)
            art.append(filename)
        else:
            art.append(None)
    if art:
        page.evaluate("y=>window.scrollTo(0,y)", scroll_y)
    doc = page.evaluate(
        """async art => {
        let i=0
        const html=document.documentElement.innerHTML.replace(/<pereplet-preview[^>]*><\\/pereplet-preview>/g,()=>{
            const file=art[i++]
            return file ? '<pereplet-preview><img src="'+file+'" alt="" style="display:block;width:100%;height:auto"></pereplet-preview>' : ''
        })
        let body = '<!doctype html><html lang="' + document.documentElement.lang +
            '" data-theme="' + document.documentElement.dataset.theme + '">' + html + '</html>'
        body = body.replace(/<script[^>]*><\\/script>/g, '').replace(/<input[^>]*type="password"[^>]*>/g,
            input => input.replace(/ value="[^"]*"/g,''))
        for (const root of [document]) {
            for (const img of root.querySelectorAll('img[src^="blob:"]')) {
                if (!img.complete || !img.naturalWidth) continue
                const canvas = document.createElement('canvas')
                canvas.width = img.naturalWidth
                canvas.height = img.naturalHeight
                canvas.getContext('2d').drawImage(img, 0, 0)
                body = body.replaceAll(img.src, canvas.toDataURL())
            }
        }
        return body
    }""",
        art,
    )
    assert key not in doc and "<script" not in doc
    (folder / (name + ".html")).write_text(doc, encoding="utf-8")


def check_opening(page):
    opening = page.locator("pereplet-preview .opening")
    expect(opening.locator("button, [role=button], a")).to_have_count(0)
    expect(opening.locator("h1")).to_have_text("Навигация для книжной ярмарки «Поле»")
    expect(opening.locator("img")).to_be_visible()
    layout = opening.evaluate(
        """async (el) => {
            const cover = el.querySelector('img')
            const first = el.nextElementSibling.querySelector('.image img')
            await Promise.all([document.fonts.ready, cover.decode(), first.decode()])
            const [a, b, t] = [cover, first, el.querySelector('h1')].map(e => e.getBoundingClientRect())
            return {
                width: b.width, left: a.left - b.left, inset: t.top - a.top, ratio: a.width / b.width,
                portrait: a.width / a.height, gap: (b.top - a.bottom) / b.width,
                gutter: (t.left - a.right) / b.width, pixels: [cover.naturalWidth, cover.naturalHeight],
            }
        }"""
    )
    assert layout["pixels"] == [1140, 1600]
    assert abs(layout["left"]) < 1
    # Extra title space requested after matching the platform proportions.
    inset = max(12, min(40, layout["width"] / 0.9844 * 0.021))
    assert abs(layout["inset"] - inset) < 1
    assert abs(layout["portrait"] - 1140 / 1600) < 0.001
    assert abs(layout["ratio"] - 815 / 1676) < 0.001
    assert abs(layout["gap"] - 90 / 1676) < 0.001
    assert abs(layout["gutter"] - 45 / 1676) < 0.001
    print("Presentation opening", layout, flush=True)


async def agent(key):
    async with httpx.AsyncClient(
        headers={"Authorization": "Bearer " + key}, trust_env=False, timeout=40
    ) as http:
        async with streamable_http_client(URL + "/mcp", http_client=http) as (read, write, _):
            async with ClientSession(read, write) as session:
                await session.initialize()

                async def call(name, **args):
                    reply = await session.call_tool(name, args)
                    assert not reply.isError
                    return reply.structuredContent

                doc = await call("create_project", library_id="works", title="Атлас городских маршрутов")
                project = dict(library_id="works", project_id=doc["project_id"])
                state = await call("get_status", **project)
                changed = await call(
                    "update_blocks",
                    **project,
                    expected_revision=state["revision"],
                    blocks=[
                        {"type": "heading", "text": "Атлас"},
                        {"type": "text", "text": "Три остановки по пути к школе."},
                    ],
                )
                assert (await call("validate_project", **project))["valid"]
                saved = await call(
                    "save_version",
                    **project,
                    base_revision=state["revision"],
                    expected_revision=changed["revision"],
                    paths=changed["written"],
                    title="Собраны материалы маршрута",
                )
                assert not saved["changed"]


def lifecycle(page, service, btn, shot):
    """Drive the public UI through a round trip, including a real browser download."""
    title = "Атлас городских маршрутов"
    copied = "Атлас · печатная версия"
    renamed = "Атлас · второй том"
    modal = page.locator("dialog[open]")

    def confirm(text):
        modal.get_by_role("button", name=text, exact=True).click()
        modal.wait_for(state="hidden", timeout=30000)

    def menu(name, item):
        btn("Действия · " + name).click()
        page.locator("[popover]:popover-open").get_by_role("button", name=item, exact=True).click()

    def card(name):
        return page.locator(".card-body").filter(has_text=name)

    # A cancelled form must not create anything or lose the keyboard position.
    btn("Новая презентация").click()
    expect(modal.locator("input[name=title]")).to_be_focused()
    page.keyboard.press("Escape")
    expect(btn("Новая презентация")).to_be_focused()
    menu(title, "Создать копию")
    modal.locator("input[name=title]").fill(copied)
    modal.get_by_role("combobox").select_option("study")
    confirm("Создать копию")
    expect(card(copied)).to_have_count(1)
    assert len(service.projects("study")) == 1
    menu(copied, "Переименовать")
    modal.locator("input[name=title]").fill(renamed)
    confirm("Переименовать")
    expect(card(copied)).to_have_count(0)
    menu(renamed, "Удалить")
    shot("22-trash-confirm")
    confirm("Удалить")
    expect(card(renamed)).to_have_count(0)
    btn("Корзина").click()
    expect(card(renamed)).to_have_count(1)
    btn("Вернуть из корзины").click()
    page.get_by_text("Корзина пуста").wait_for()
    btn("Библиотека").click()
    card(renamed).click()
    page.locator(".outline .line").first.wait_for()
    btn("Переместить блок 1").drag_to(btn("Переместить блок 2"))
    expect(page.locator(".line-label").first).to_contain_text("Текст", timeout=25000)
    btn("Добавить блок").click()
    modal.locator("textarea[name=text]").fill("Остановка у набережной")
    confirm("Сохранить версию")
    expect(page.locator("pereplet-preview section")).to_have_count(3)
    btn("Версии").click()
    expect(page.locator(".version")).to_have_count(4, timeout=20000)
    page.locator(".version").nth(1).click()
    btn("Восстановить").click()
    shot("23-restore-confirm")
    confirm("Восстановить")
    expect(page.locator("pereplet-preview section")).to_have_count(2)
    item = service.projects("study")[0]
    pid = item["project_id"]
    assert item["title"] == renamed and len(service.versions("study", pid)) == 5
    with page.expect_download(timeout=30000) as downloaded:
        menu(renamed, "Экспорт ZIP")
        expect(modal.get_by_role("combobox", name="Содержимое архива")).to_have_value("all")
        confirm("Подготовить ZIP")
    archive = downloaded.value.path()
    assert archive.stat().st_size > 1000
    with page.expect_download(timeout=30000) as working:
        menu(renamed, "Экспорт ZIP")
        modal.get_by_role("combobox", name="Содержимое архива").select_option("current")
        shot("26-export-snapshot")
        confirm("Подготовить ZIP")
    plain = working.value.path()
    with zipfile.ZipFile(plain) as new:
        assert not any(name.startswith(".git") for name in new.namelist())
        assert {"project.json", "blocks.json"} <= set(new.namelist())
    btn("Библиотека").click()
    btn("Импорт").click()
    expect(modal.get_by_role("button", name="Импорт", exact=True)).to_be_disabled()
    expect(modal.get_by_role("combobox")).to_have_count(0)
    with page.expect_file_chooser() as picker:
        btn("ZIP презентации").click()
    picker.value.set_files(
        {"name": "copy.zip", "mimeType": "application/zip", "buffer": archive.read_bytes()}
    )
    modal.get_by_text("copy.zip", exact=False).wait_for()
    modal.get_by_role("combobox", name="Куда сохранить").select_option("works")
    expect(modal.get_by_role("combobox", name="История изменений")).to_have_value("auto")
    shot("24-import")
    confirm("Импорт")
    expect(page.locator(".doc-label h1")).to_have_text(renamed)
    imported = next(x for x in service.projects("works") if x["title"] == renamed)
    assert imported["head"] == item["head"]
    assert service.versions("works", imported["project_id"]) == service.versions("study", pid)
    btn("Библиотека").click()
    expect(card(renamed)).to_have_count(2, timeout=22000)
    for fresh, content in [(False, plain.read_bytes()), (True, archive.read_bytes())]:
        btn("Импорт").click()
        with page.expect_file_chooser() as picker:
            btn("ZIP презентации").click()
        picker.value.set_files({"name": "project.zip", "mimeType": "application/zip", "buffer": content})
        modal.get_by_text("project.zip", exact=False).wait_for()
        if fresh:
            modal.get_by_role("combobox", name="История изменений").select_option("fresh")
            shot("25-import-fresh")
        modal.get_by_role("combobox", name="Куда сохранить").select_option("works")
        confirm("Импорт")
        expect(page.locator(".doc-label h1")).to_have_text(renamed)
        expect(page.locator("#feedback")).to_contain_text("Создана первая версия")
        btn("Версии").click()
        expect(page.locator(".version")).to_have_count(1, timeout=20000)
        btn("Библиотека").click()
    expect(card(renamed)).to_have_count(4, timeout=22000)
    with tempfile.TemporaryDirectory() as work:
        folder = Path(work) / "Версия без Git"
        with zipfile.ZipFile(plain) as current:
            current.extractall(folder)
        for source in [folder, service.library("study").folder(pid)]:
            btn("Импорт").click()
            with page.expect_file_chooser() as picker:
                btn("Папка Pereplet").click()
            picker.value.set_files(str(source))
            modal.get_by_text("Браузер может скрыть папку", exact=False).wait_for()
            paths = picker.value.element.evaluate("el => Array.from(el.files, f=>f.webkitRelativePath)")
            has_git = any("/.git/" in name for name in paths)
            assert source != folder or not has_git
            modal.get_by_role("combobox", name="Куда сохранить").select_option("works")
            confirm("Импорт")
            expect(page.locator(".doc-label h1")).to_have_text(renamed)
            btn("Версии").click()
            expect(page.locator(".version")).to_have_count(5 if has_git else 1, timeout=20000)
            print("checked directory import, .git received:", has_git, flush=True)
            btn("Библиотека").click()
    expect(card(renamed)).to_have_count(6, timeout=22000)
    assert len(service.versions("study", pid)) == 5
    print(
        "checked duplicate / rename / trash / restore / reorder / add / revert / ZIP / import", flush=True
    )


def test_ui(page, service, settings):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("requestfailed", lambda req: print("failed:", req.url[:120], req.failure, flush=True))
    page.on("console", lambda e: print("console error", e.text[:140]) if e.type == "error" else None)
    page.set_default_timeout(30000)

    def btn(label):
        return page.get_by_role("button", name=label, exact=True).first

    def accent(control, dark=False):
        mint, pine = "rgb(189, 239, 200)", "rgb(20, 34, 25)"
        expect(control).to_have_css("color", mint if dark else pine)
        expect(control).to_have_css("background-color", pine if dark else mint)

    def shot(name):
        page.evaluate("document.fonts.ready")
        page.wait_for_timeout(200)
        if "library" in name or "narrow" in name:
            assert page.locator(".card").evaluate_all(
                """cards => cards.every(c => c.scrollHeight <= c.clientHeight + 1 &&
                   c.querySelector('.card-meta').getBoundingClientRect().bottom
                   <= c.getBoundingClientRect().bottom + 1)"""
            ), name + " card overflow"
        page.screenshot(path=SCREENS / (name + ".png"))
        if os.getenv("PEREPLET_INSPECT_UI"):
            inspection_copy(page, name, settings.api_key)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1"), name + " overflow"
        print("checked", name, flush=True)

    def size(width, height):
        page.set_viewport_size(dict(width=width, height=height))

    try:
        page.goto(EXTENSION_ORIGIN + "/index.html")
        page.locator("input[name=key]").wait_for()
        contexts = page.evaluate(
            "chrome.runtime.getContexts({contextTypes:['TAB'], documentUrls:[location.href]})"
        )
        assert len(contexts) == 1 and contexts[0]["tabId"] >= 0
        shot("01-connect")
        page.locator(".welcome-demo").click()
        expect(page.locator("pereplet-preview section")).to_have_count(6)
        check_opening(page)
        btn("Вернуться к подключению").click()
        page.locator("input[name=key]").fill("not-the-key")
        btn("Подключить").click()
        page.get_by_text("Ключ не подошёл", exact=False).first.wait_for()
        expect(page.locator("input[name=key]")).to_have_attribute("aria-invalid", "true")
        page.locator("input[name=key]").fill("")
        shot("15-invalid-key")
        page.locator("input[name=key]").fill(settings.api_key)
        btn("Подключить").click()
        page.locator(".card img").first.wait_for()
        page.locator(".toast .icon").click() if page.locator(".toast .icon").is_visible() else None
        expect(page.get_by_text("Атлас городских маршрутов")).to_be_visible()
        assert page.evaluate("document.fonts.check('16px \"Inter Variable\"', 'Презентации')")
        cdp = page.context.new_cdp_session(page)
        cdp.send("DOM.enable")
        cdp.send("CSS.enable")
        root = cdp.send("DOM.getDocument")["root"]["nodeId"]
        mac = page.evaluate("navigator.platform.startsWith('Mac')")
        for selector in (".brand", ".hero h1"):
            nid = cdp.send("DOM.querySelector", {"nodeId": root, "selector": selector})["nodeId"]
            fonts = cdp.send("CSS.getPlatformFontsForNode", {"nodeId": nid})["fonts"]
            print("Rendered fonts", selector, fonts, flush=True)
            if mac:
                # Only the app chrome uses the system font on macOS. The
                # presentation itself must still render Inter on every platform.
                assert page.locator(selector).evaluate(
                    "el => getComputedStyle(el).fontFamily.startsWith('system-ui')"
                )
                assert any(not row["isCustomFont"] and row["glyphCount"] for row in fonts)
            else:
                assert any(row["isCustomFont"] and "Inter" in row["familyName"] for row in fonts)
        assert page.locator("svg.lucide").count() > 6
        primary = page.locator(".primary").first
        accent(primary)
        shot("02-library")
        page.keyboard.press("/")
        search = page.locator("input[type=search]")
        expect(search).to_be_focused()
        has_focus = page.evaluate("document.activeElement.matches(':focus-visible')")
        assert has_focus
        page.keyboard.press("Tab")
        assert page.evaluate(
            "document.activeElement.tagName === 'SELECT' && getComputedStyle(document.activeElement).outlineStyle==='solid'"
        )
        search.fill("атлас")
        expect(page.locator(".card")).to_have_count(1)
        search.fill("ничего нет")
        btn("Сбросить поиск").wait_for()
        btn("Сбросить поиск").click()
        expect(page.locator(".card")).to_have_count(8)
        folders = page.get_by_role("combobox", name="Фильтр по папке")
        folders.select_option("study")
        page.get_by_text("Здесь пока нет презентаций").wait_for()
        shot("16-empty-library")
        folders.select_option("works")
        page.get_by_role("combobox", name="Сортировка").select_option("name")
        original_list = service.projects
        gate = threading.Event()

        def delayed_list(*args, **kwargs):
            gate.wait(timeout=20)
            return original_list(*args, **kwargs)

        service.projects = delayed_list
        try:
            page.reload()
            page.locator("main.loading").wait_for()
            shot("29-loading")
            size(375, 812)
            shot("30-loading-narrow")
            size(1440, 920)
        finally:
            gate.set()
            service.projects = original_list
        page.locator(".card img").first.wait_for()
        expect(folders).to_have_value("works")
        sort = page.get_by_role("combobox", name="Сортировка")
        expect(sort).to_have_value("name")
        folders.select_option("")
        sort.select_option("date")
        btn("Тёмная").click()
        accent(primary, dark=True)
        expect(page.locator(".status-symbol.clean svg").first).to_have_css("color", "rgb(189, 239, 200)")
        page.mouse.move(0, 0)
        shot("03-library-dark")
        size(390, 844)
        shot("04-narrow-dark")
        size(375, 812)
        shot("17-dark-375")
        size(390, 844)
        btn("Настройки").click()
        btn("English").click()
        shot("05-settings-en")
        page.get_by_text("Agents and browser", exact=True).click()
        page.get_by_text("Separate browser in Docker").click()
        expect(page.get_by_text("./start.sh browser local", exact=True)).to_be_visible()
        expect(page.get_by_text("./start.sh browser on", exact=True)).to_be_visible()
        btn("Check connection").click()
        shot("20-browser-en")
        btn("Light").click()
        btn("Library").click()
        page.locator(".card img").first.wait_for()
        shot("06-library-en")
        page.reload()
        page.locator(".card img").first.wait_for()
        expect(page.locator("html")).to_have_attribute("lang", "en")
        page.locator(".card-body").filter(has_text="книжной ярмарки").first.click()
        page.locator("pereplet-preview section").first.wait_for()
        check_opening(page)
        shot("07-preview-en")
        size(1440, 920)
        btn("Settings").click()
        btn("Русский").click()
        shot("21-settings-wide")
        btn("Назад").click()
        page.locator("pereplet-preview section").first.wait_for()
        page.evaluate("document.fonts.ready")
        cdp.send("DOM.getDocument", {"depth": -1, "pierce": True})
        for selector in ("h1", "section p", "figcaption"):
            obj = cdp.send(
                "Runtime.evaluate",
                {
                    "expression": "document.querySelector('pereplet-preview').shadowRoot.querySelector('"
                    + selector
                    + "')"
                },
            )["result"]["objectId"]
            nid = cdp.send("DOM.requestNode", {"objectId": obj})["nodeId"]
            fonts = cdp.send("CSS.getPlatformFontsForNode", {"nodeId": nid})["fonts"]
            print("Presentation fonts", selector, fonts, flush=True)
            assert any(row["isCustomFont"] and "Inter" in row["familyName"] for row in fonts)
        check_opening(page)
        shot("08-preview")
        btn("Тёмная").click()
        page.mouse.move(0, 0)
        accent(btn("Перенести"), dark=True)
        shot("34-outline-dark")
        btn("Светлая").click()
        btn("Изменить · 1").click()
        page.locator("textarea[name=caption]").fill("Маршруты книжной ярмарки")
        btn("Сохранить версию").click()
        expect(page.locator("pereplet-preview figcaption").first).to_have_text(
            "Маршруты книжной ярмарки", timeout=18000
        )
        btn("Версии").click()
        page.locator(".version").first.wait_for()
        expect(page.locator(".version")).to_have_count(2)
        btn("Тёмная").click()
        accent(page.locator(".version.selected"), dark=True)
        expect(btn("Превью")).to_be_visible()
        expect(btn("Перенести")).to_have_count(0)
        page.mouse.move(0, 0)
        shot("09-versions-dark")
        btn("Сравнить").click()
        page.locator(".changes").wait_for()
        shot("10-diff")
        expect(page.locator(".changes .diff-head div").first).to_contain_text("Версия 1")
        expect(page.locator(".changes pereplet-preview figcaption mark").last).to_contain_text("Маршруты")
        btn("Светлая").click()
        btn("Превью").click()
        expect(btn("Перенести")).to_be_visible()
        assert btn("Перенести").bounding_box()["height"] >= 50
        btn("Перенести").click()
        step = page.locator('.step-list [aria-current="step"]')
        expect(step).to_contain_text("Черновик")
        accent(btn("Скопировать название"))
        expect(page.locator(".tab-guide li")).to_have_count(2)
        expect(page.locator(".draft-title")).to_contain_text("Навигация для книжной ярмарки")
        expect(btn("Проверить черновик")).to_have_count(0)
        expect(page.locator("dialog[open]")).to_have_count(0)
        shot("32-transfer")
        page.get_by_text("Параметры переноса", exact=False).first.click()
        with page.expect_download() as jpeg:
            btn("Скачать обложку").click()
        example = next(p for p in service.projects("works") if "книжной ярмарки" in p["title"])
        copy = service.file("works", example["project_id"], "pole-cover.jpg", example["head"])[0]
        assert jpeg.value.path().read_bytes() == copy
        assert not service.journal.jobs()
        btn("Скопировать название").click()
        expect(page.locator("#feedback")).to_contain_text("Скопировано")
        expect(page.locator("dialog[open]")).to_have_count(0)
        page.keyboard.press("Escape")
        expect(page.locator("#feedback")).to_be_hidden()
        expect(btn("Перенести")).to_be_focused()
        btn("Перенести").click()
        assert not service.journal.jobs()
        btn("Пробный черновик").click()
        shot("33-transfer-model")
        btn("Проверить перенос").click()
        btn("Создать пробный черновик").wait_for()
        expect(step).to_contain_text("Проверка")
        expect(page.locator(".move h1")).to_be_focused()
        page.keyboard.press("Escape")
        expect(step).to_contain_text("Черновик")
        expect(btn("Пробный черновик")).to_have_attribute("aria-pressed", "true")
        btn("Проверить перенос").click()
        btn("Создать пробный черновик").wait_for()
        assert not service.journal.jobs()
        shot("11-review")
        expect(page.locator(".file-summary li")).to_have_count(7)
        expect(page.locator(".file-summary")).to_contain_text("pole-cover.jpg")
        btn("Создать пробный черновик").click()
        page.locator("progress[value]:not([value='0'])").wait_for(timeout=45000)
        btn("Приостановить").click()
        page.get_by_text("Перенос на паузе.", exact=False).wait_for()
        held = service.journal.jobs()
        assert len(held) == 1 and held[0]["state"] == "paused"
        detail = service.journal.jobs(held[0]["id"])
        assert 1 <= detail["body"]["confirmed"] < 6
        # Simulate closing the extension: only the persistent journal and model survive.
        page.reload()
        page.locator(".card img").first.wait_for()
        btn("Журнал").click()
        page.locator(".log").first.click()
        expect(page.locator("dialog .log-list")).to_be_hidden()
        page.get_by_text("Ход переноса", exact=True).click()
        expect(page.locator("dialog .log-list")).to_be_visible()
        btn("Проверить и продолжить").click()
        expect(btn("Продолжить")).to_be_enabled(timeout=22000)
        assert 0 < page.locator(".file-summary li").count() < 6
        shot("27-resume")
        btn("Продолжить").click()
        btn("Приостановить").wait_for()
        expect(step).to_contain_text("Перенос")
        shot("12-progress")
        btn("Тёмная").click()
        page.mouse.move(0, 0)
        shot("31-progress-dark")
        btn("Открыть в Pereplet").wait_for(timeout=90000)
        accent(btn("Открыть в Pereplet"), dark=True)
        btn("Светлая").click()
        accent(btn("Открыть в Pereplet"))
        resumed = service.journal.jobs(held[0]["id"])
        assert resumed["state"] == "done" and resumed["body"]["confirmed"] == 6
        assert sum(e["phase"] == "created" for e in resumed["events"]) == 1
        assert sum(e["phase"] == "uploaded" for e in resumed["events"]) == 6
        assert sum(e["phase"] == "resume" for e in resumed["events"]) == 1
        assert sum(e["phase"] == "appearanceSaved" for e in resumed["events"]) == 1
        assert resumed["body"]["expected"]["appearance"]["cover"] is not None
        assert "base64" not in str(resumed["body"])
        expect(step).to_contain_text("Готово")
        shot("13-complete")
        btn("Изменить черновик").click()
        page.locator("dialog textarea").fill("Подпись из модели")
        btn("Сохранить в черновике").click()
        btn("Открыть в Pereplet").click()
        page.locator("pereplet-preview").wait_for()
        btn("Изменить · 1").click()
        page.locator("textarea[name=caption]").fill("Подпись из библиотеки")
        # Replace an image with different bytes under the exact same filename.
        original_image = page.locator(".image-input img").get_attribute("src")
        page.locator(".image-input input").set_input_files(
            {
                "name": "field.png",
                "mimeType": "image/png",
                "buffer": (ROOT / "examples/print.png").read_bytes(),
            }
        )
        assert page.locator(".image-input img").get_attribute("src") != original_image
        btn("Сохранить версию").click()
        expect(page.locator("pereplet-preview figcaption").first).to_have_text(
            "Подпись из библиотеки", timeout=18000
        )
        btn("Перенести").click()
        btn("Сверить изменения").click()
        expect(page.locator(".conflict .decision")).to_have_count(2)
        expect(page.locator(".conflict .decision img")).to_have_count(2)
        page.locator(".conflict .decision img").evaluate_all(
            "(items)=>Promise.all(items.map(img=>img.decode()))"
        )
        assert page.locator(".decision img").first.get_attribute("src") != page.locator(
            ".decision img"
        ).last.get_attribute("src")
        expect(btn("Применить изменения")).to_be_disabled()
        shot("28-conflict")
        page.locator(".conflict .decision").filter(has_text="Подпись из модели").click()
        expect(btn("Применить изменения")).to_be_enabled()
        btn("Применить изменения").click()
        btn("Открыть в Pereplet").wait_for(timeout=90000)
        btn("Открыть в Pereplet").click()
        expect(page.locator("pereplet-preview figcaption").first).to_have_text(
            "Подпись из модели", timeout=18000
        )
        matched = next(item for item in service.journal.jobs() if item["kind"] == "sync")
        current = service.get(matched["library"], matched["project"])
        restored_name = current["blocks"][0]["files"][0]
        assert restored_name != "field.png"
        location = service.library(matched["library"]).folder(matched["project"])
        assert (location / "assets/originals/field.png").read_bytes() == (
            ROOT / "examples/print.png"
        ).read_bytes()
        previous = service.get(matched["library"], matched["project"], held[0]["head"])
        assert next(
            a["source"] for a in current["validation"]["assets"] if a["name"] == restored_name
        ) == next(a["copy"] for a in previous["validation"]["assets"] if a["name"] == "field.png")
        btn("Перенести").click()
        btn("Сверить изменения").click()
        page.get_by_text("Версии совпадают. Изменений нет.").wait_for()
        expect(btn("Применить изменения")).to_be_disabled()
        assert len(service.journal.jobs()) == 2
        btn("Журнал").click()
        page.locator(".log").first.wait_for()
        expect(page.locator(".log").first).to_contain_text("Навигация для книжной ярмарки")
        expect(page.locator(".log")).to_have_count(2)
        shot("14-journal")
        btn("Сохранить в Pereplet").click()
        btn("Проверить перед сохранением").click()
        btn("Сохранить в Pereplet").click()
        btn("Открыть в Pereplet").wait_for(timeout=90000)
        assert len(service.journal.jobs()) == 3
        assert all(j["state"] == "done" for j in service.journal.jobs())
        btn("Открыть в Pereplet").click()
        expect(page.locator("pereplet-preview .opening img")).to_be_visible(timeout=20000)
        pulled = next(job for job in service.journal.jobs() if job["kind"] == "pull")
        assert (
            service.get(pulled["library"], pulled["project"])["validation"]["cover"]["source"]
            == resumed["body"]["expected"]["appearance"]["cover"]
        )
        btn("Библиотека").click()
        page.locator(".card img").first.wait_for()
        lifecycle(page, service, btn, shot)
        # A corrupt neighbour and a disconnected disk must not hide valid presentations.
        bad = service.create("works", "Тест повреждения")
        corrupt = service.library("works").folder(bad["project_id"])
        (corrupt / "blocks.json").write_text("not JSON")
        other = service.library("study").root
        other.rename(other.with_name("ejected"))
        btn("Обновить").click()
        page.locator(".damaged").first.wait_for()
        expect(page.locator(".damaged").first).to_contain_text("blocks.json")
        page.get_by_text("Диск недоступен", exact=False).first.wait_for()
        search.fill(bad["project_id"])
        shot("18-damaged")
        search.fill("")
        page.locator(".card-body").filter(has_text="Атлас городских").first.click()
        page.locator("pereplet-preview section").first.wait_for()
        btn("Библиотека").click()
        page.locator(".card img").first.wait_for()
        # Simulate the local server disappearing. No outgoing website connection.
        offline = URL + "/api/**"
        page.route(offline, lambda route: route.abort())
        btn("Обновить").click()
        page.get_by_text("Сервер недоступен", exact=False).first.wait_for()
        shot("19-offline")
        page.unroute(offline)
        btn("Проверить ещё раз").click()
        page.locator(".card img").first.wait_for()
        assert not errors, errors
    except Exception:
        print("page errors", errors, flush=True)
        print(page.locator("body").inner_text()[:1000], flush=True)
        page.screenshot(path=SCREENS / "failure.png")
        raise


def run(scenario=test_ui):
    with tempfile.TemporaryDirectory() as work:
        path = Path(work)
        libs = [Library("works", path / "works", "~/Pereplet"), Library("study", path / "study", "~/Учёба")]
        for lib in libs:
            lib.root.mkdir()
        settings = Settings(
            path / "db", libs, secrets.token_urlsafe(32), secrets.token_urlsafe(32), seed=False
        )
        app = create_app(settings)
        service = app.state.studio
        for i, title in enumerate(
            [
                "Метро после полуночи",
                "Карта звука",
                "Антиква для чтения с экрана",
                "Сетка и ритм",
                "Пространство театра",
                "Северный ветер",
            ]
        ):
            service.create(
                "works", title, blocks=[{"type": "text", "text": title + "."} for _ in range(i + 2)]
            )
        service.demo("works")
        sock = socket.socket()
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind(("127.0.0.1", 8765))
        server = uvicorn.Server(
            uvicorn.Config(app, access_log=False, log_level="error", ws="none", proxy_headers=False)
        )
        thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        try:
            for i in range(500):
                if server.started:
                    break
                time.sleep(0.025)
            assert server.started
            asyncio.run(agent(settings.mcp_key))
            with sync_playwright() as pw:
                ctx = pw.chromium.launch_persistent_context(
                    path / "browser",
                    executable_path=os.getenv("PEREPLET_CHROMIUM", "/usr/bin/chromium"),
                    headless=True,
                    locale="ru-RU",
                    viewport={"width": 1440, "height": 920},
                    ignore_default_args=["--disable-extensions"],
                    args=[f"--disable-extensions-except={EXTENSION}", f"--load-extension={EXTENSION}"],
                )
                try:
                    if not ctx.service_workers:
                        ctx.wait_for_event("serviceworker", timeout=15000)
                    assert ctx.service_workers[0].url == EXTENSION_ORIGIN + "/start.js"
                    scenario(ctx.new_page(), service, settings)
                finally:
                    ctx.close()
        finally:
            server.should_exit = True
            thread.join(10)
            sock.close()


if __name__ == "__main__":
    run()
