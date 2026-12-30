"""Headless Chromium in a disposable profile. Runs against the built MV3 package.

Run after npm run build on an isolated machine or in the dedicated test image.
No real drafts, external network requests or personal profiles are used.
"""

from __future__ import annotations

import asyncio
import os
import secrets
import socket
import tempfile
import threading
import time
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


def test_ui(page, service, settings):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda e: print("console error", e.text[:140]) if e.type == "error" else None)
    page.set_default_timeout(12000)

    def btn(label):
        return page.get_by_role("button", name=label, exact=True).first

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
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1"), name + " overflow"
        print("checked", name, flush=True)

    def size(width, height):
        page.set_viewport_size(dict(width=width, height=height))

    try:
        page.goto(EXTENSION_ORIGIN + "/index.html")
        page.locator("input[name=key]").wait_for()
        shot("01-connect")
        page.locator(".welcome-demo").click()
        expect(page.locator("pereplet-preview section")).to_have_count(6)
        btn("Библиотека").click()
        page.locator("input[name=key]").fill("not-the-key")
        btn("Подключить").click()
        page.get_by_text("Ключ не подошёл", exact=False).first.wait_for()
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
        for selector in (".brand", ".hero h1"):
            nid = cdp.send("DOM.querySelector", {"nodeId": root,"selector":selector})["nodeId"]
            fonts = cdp.send("CSS.getPlatformFontsForNode", {"nodeId":nid})["fonts"]
            print("Rendered fonts",selector, fonts,flush=True)
            assert any(row["isCustomFont"] and "Inter" in row["familyName"] for row in fonts)
        assert page.locator("svg.lucide").count() > 6
        primary = page.locator(".primary").first
        assert primary.evaluate("e=>getComputedStyle(e).color") == "rgb(20, 34, 25)"
        assert primary.evaluate("e=>getComputedStyle(e).backgroundColor") == "rgb(189, 239, 200)"
        shot("02-library")
        btn("Тёмная").click()
        assert primary.evaluate("e=>getComputedStyle(e).color") == "rgb(20, 34, 25)"
        assert primary.evaluate("e=>getComputedStyle(e).backgroundColor") == "rgb(189, 239, 200)"
        shot("03-library-dark")
        size(390, 844)
        shot("04-narrow-dark")
        btn("Настройки").click()
        btn("English").click()
        shot("05-settings-en")
        btn("Light").click()
        btn("Library").click()
        page.locator(".card img").first.wait_for()
        shot("06-library-en")
        page.reload()
        page.locator(".card img").first.wait_for()
        expect(page.locator("html")).to_have_attribute("lang", "en")
        page.locator(".card-body").filter(has_text="книжной ярмарки").first.click()
        page.locator("pereplet-preview section").first.wait_for()
        shot("07-preview-en")
        size(1440, 920)
        btn("Settings").click()
        btn("Русский").click()
        btn("Библиотека").click()
        page.locator(".card-body").filter(has_text="книжной ярмарки").first.click()
        page.locator("pereplet-preview section").first.wait_for()
        shot("08-preview")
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
        shot("09-versions-dark")
        btn("Сравнить").click()
        page.locator(".changes").wait_for()
        shot("10-diff")
        btn("Светлая").click()
        btn("Перенос").click()
        btn("Локальная модель").click()
        btn("Проверить перед переносом").click()
        btn("Создать черновик").wait_for()
        shot("11-review")
        btn("Создать черновик").click()
        page.locator("progress[value]:not([value='0'])").wait_for(timeout=45000)
        shot("12-progress")
        btn("Открыть в Pereplet").wait_for(timeout=90000)
        shot("13-complete")
        btn("Изменить в модели").click()
        page.locator("dialog textarea").fill("Подпись из модели")
        btn("Сохранить в модели").click()
        btn("Открыть в Pereplet").click()
        page.locator("pereplet-preview").wait_for()
        btn("Перенос").click()
        btn("Проверить перед переносом").click()
        btn("Применить изменения").click()
        btn("Открыть в Pereplet").wait_for(timeout=90000)
        btn("Открыть в Pereplet").click()
        expect(page.locator("pereplet-preview figcaption").first).to_have_text(
            "Подпись из модели", timeout=18000
        )
        btn("Журнал").click()
        page.locator(".log").first.wait_for()
        shot("14-journal")
        btn("Сохранить в Pereplet").click()
        btn("Проверить перед переносом").click()
        btn("Сохранить в Pereplet").click()
        btn("Открыть в Pereplet").wait_for(timeout=90000)
        assert len(service.journal.jobs()) == 3
        assert all(j["state"] == "done" for j in service.journal.jobs())
        assert not errors, errors
    except Exception:
        print("page errors", errors, flush=True)
        print(page.locator("body").inner_text()[:1000], flush=True)
        page.screenshot(path=SCREENS / "failure.png")
        raise


def run():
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
                    test_ui(ctx.new_page(), service, settings)
                finally:
                    ctx.close()
        finally:
            server.should_exit = True
            thread.join(10)
            sock.close()


if __name__ == "__main__":
    run()
