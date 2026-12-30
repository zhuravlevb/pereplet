"""Client for the opt-in renderer. The core itself never visits project websites."""

from __future__ import annotations

import json
from typing import Literal

import httpx
from mcp.types import ImageContent, TextContent
from pydantic import BaseModel, ConfigDict, Field

from . import media, model
from .config import Settings
from .contracts import Revision
from .paths import MAX_FILE, MIB, Problem, component, require
from .projects import Studio


class Step(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["scroll", "pause", "link"]
    amount: int = Field(default=500, ge=0, le=3000)
    label: str | None = Field(default=None, max_length=100)


class Browser:
    def __init__(self, studio: Studio, settings: Settings):
        self.studio, self.url = studio, settings.worker
        self.headers = {"Authorization": f"Bearer {settings.browser_key}"}

    def available(self):
        if not self.url:
            return False
        try:
            return httpx.get(
                self.url + "/healthz", headers=self.headers, timeout=1, trust_env=False
            ).is_success
        except httpx.HTTPError:
            return False

    def request(self, route, **kwargs):
        require(self.url, "Playwright не подключён", "browser")
        try:
            res = httpx.post(self.url + route, headers=self.headers, timeout=110, trust_env=False, **kwargs)
            if not res.is_success:
                raise Problem(
                    "Браузер не выполнил задачу. Проверьте адрес и список разрешённых источников.",
                    "browser",
                )
            require(len(res.content) <= MAX_FILE, "Ответ браузера слишком велик")
            return res
        except httpx.HTTPError:
            raise Problem("Нет связи с модулем Playwright", "browser") from None

    def register(self, expose):
        @expose
        def visual_check(library_id: str, project_id: str, width: Literal[480, 960, 1280] = 960):
            """Run structural checks and render the same local preview. Inspect the returned contact sheet."""
            with self.studio.project(library_id, project_id) as h:
                snap = h.snapshot()
                report = model.enforce(snap.files)
                require(
                    sum(a["bytes"] for a in report["assets"]) <= 96 * MIB,
                    "Слишком много медиа для одного просмотра",
                )
                files = [
                    ("images", (a["name"], snap.files[media.COPY + a["name"]], a["mime"]))
                    for a in report["assets"]
                ]
                plan = model.legacy(snap.files)
            res = self.request(
                "/review", data={"width": str(width), "plan": json.dumps(plan)}, files=files
            ).json()
            sheet = res.pop("sheet")
            return [
                TextContent(
                    type="text", text=json.dumps({**res, "revision": snap.revision}, ensure_ascii=False)
                ),
                ImageContent(type="image", data=sheet, mimeType="image/jpeg"),
            ]

        def capture(lid, pid, revision, url, name, steps, width):
            video = steps is not None
            name = component(name)
            require(name.lower().endswith(".webm" if video else ".png"), "Проверьте расширение файла")
            with self.studio.project(lid, pid) as h:
                initial = h.snapshot()
                initial.expect(revision)
                require(
                    url in model.parse(initial.files)[0].get("references", []),
                    "Сначала укажите ссылку в references презентации",
                )
            body = {"url": url, "width": width, "steps": [s.model_dump() for s in steps] if video else None}
            result = self.request("/capture", json=body).content
            path = ("sources/" if video else media.ORIGINAL) + name
            with self.studio.project(lid, pid) as h:
                state = h.snapshot()
                state.expect(revision)
                require(path not in state.files, "Выберите свободное имя")
                files = {**state.files, path: result}
                if video:
                    require(result.startswith(b"\x1aE\xdf\xa3"), "Повреждённое видео")
                else:
                    media.register(files, [name])
                updated = h.replace(state, files)
            return {**updated.status(), "file": path}

        @expose
        def capture_site(
            library_id: str,
            project_id: str,
            expected_revision: Revision,
            url: str,
            name: str,
            width: Literal[960, 1280, 1440] = 1280,
        ) -> dict[str, object]:
            """Capture one PNG from an explicitly permitted site in project references. No personal session."""
            return capture(library_id, project_id, expected_revision, url, name, None, width)

        @expose
        def record_scenario(
            library_id: str,
            project_id: str,
            expected_revision: Revision,
            url: str,
            name: str,
            steps: list[Step],
            width: Literal[960, 1280, 1440] = 1280,
        ) -> dict[str, object]:
            """Record agreed scrolling, pauses and named same-origin links in sources/*.webm."""
            require(1 <= len(steps) <= 12, "Нужно 1–12 шагов")
            return capture(library_id, project_id, expected_revision, url, name, steps, width)
