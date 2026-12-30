from __future__ import annotations

import secrets
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from pydantic import ValidationError
from starlette.datastructures import Headers, MutableHeaders

from . import appearance
from .browser import Browser
from .config import EXTENSION_ORIGIN, Settings
from .contracts import (
    Change,
    Copy,
    Create,
    Expected,
    Export,
    Optimize,
    Receipt,
    Restore,
    Save,
    Version,
    clean_blocks,
)
from .paths import MAX_FILE, MAX_PROJECT, MIB, Problem, asset_name, require
from .projects import Studio
from .tools import create_mcp


class LocalOnly:
    """One loopback port, separate credentials, one extension origin."""

    def __init__(self, app, settings: Settings):
        self.app, self.settings = app, settings

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = Headers(scope=scope)
        path = scope["path"]
        mcp = path == "/mcp"
        page = path.startswith("/api/")
        health = path == "/healthz"
        runner = path in ("/runner/next", "/runner/result", "/runner/leave") and self.settings.worker
        hosts = self.settings.hosts
        if runner and self.settings.worker == "container":
            hosts = [*hosts, "app:8765"]

        async def reject(status, code):
            await JSONResponse({"code": code, "detail": code}, status_code=status)(scope, receive, send)

        if len(headers.getlist("host")) != 1 or headers.get("host") not in hosts:
            return await reject(421, "host")
        origin = headers.get("origin")
        if "origin" in headers and (
            mcp or runner or origin != EXTENSION_ORIGIN or len(headers.getlist("origin")) != 1
        ):
            return await reject(403, "origin")
        if not (page or mcp or health or runner):
            return await reject(404, "missing")

        async def secure(message):
            if message["type"] == "http.response.start":
                target = MutableHeaders(scope=message)
                if origin == EXTENSION_ORIGIN and not mcp:
                    target["Access-Control-Allow-Origin"] = origin
                    target["Access-Control-Allow-Headers"] = "Authorization,Content-Type"
                    target["Access-Control-Allow-Methods"] = "GET,POST,OPTIONS"
                    target["Vary"] = "Origin"
                target["Cache-Control"] = "no-store"
                target["X-Content-Type-Options"] = "nosniff"
                target["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'"
            await send(message)

        if scope["method"] == "OPTIONS" and origin and not mcp:
            return await Response(status_code=204)(scope, receive, secure)
        if not health:
            key = self.settings.mcp_key if mcp else self.settings.api_key
            if runner:
                key = self.settings.browser_key
            if len(headers.getlist("authorization")) != 1 or not secrets.compare_digest(
                headers.get("authorization", "").encode(), ("Bearer " + key).encode()
            ):
                return await reject(401, "unauthorized")
        if (page or runner) and scope["method"] == "POST":
            limit = (
                MAX_PROJECT + 4 * MIB if path.endswith(("/archive", "/edit", "/with-assets")) else 6 * MIB
            )
            if runner:
                limit = MAX_FILE if path == "/runner/result" else 0
            size = headers.get("content-length", "")
            if (
                not size.isdecimal()
                or len(size) > 10
                or int(size) > limit
                or "transfer-encoding" in headers
            ):
                return await reject(413, "size")
        return await self.app(scope, receive, secure)


def uploads(images):
    result, total = {}, 0
    for image in images:
        name = asset_name(image.filename)
        require(name not in result, "Имя файла повторяется")
        content = image.file.read(MAX_FILE + 1)
        total += len(content)
        require(
            len(content) <= MAX_FILE and total <= MAX_PROJECT,
            "Один файл может весить до 128 МиБ, все вместе — до 512 МиБ",
        )
        result[name] = content
    return result


def create_app(settings: Settings | None = None):
    settings = settings or Settings.load()
    require(settings.api_key != settings.mcp_key, "Используйте разные ключи для расширения и агента")
    if settings.worker:
        require(
            settings.worker in ("container", "local")
            and settings.browser_key
            and settings.browser_key not in (settings.api_key, settings.mcp_key),
            "Для браузера нужен отдельный ключ и выбранный режим",
        )
    studio = Studio(settings.libraries, settings.data, settings.source)
    browser = Browser(studio, settings)
    mcp = create_mcp(studio, settings, browser)
    mcp_app = mcp.streamable_http_app()

    @asynccontextmanager
    async def lifespan(app):
        marker = settings.data / "demo-created"
        if settings.seed and not marker.exists():
            lib = settings.libraries[0]
            if lib.available:
                if not any(lib.root.iterdir()):
                    studio.demo(lib.id, "pp-example")
                marker.touch()
        async with mcp.session_manager.run():
            yield

    app = FastAPI(
        title="Pereplet",
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        redirect_slashes=False,
    )
    app.state.studio = studio
    browser.runner.mount(app)
    app.add_middleware(LocalOnly, settings=settings)

    @app.exception_handler(Problem)
    async def problem(request: Request, ex: Problem):
        return JSONResponse({"code": ex.code, "detail": str(ex)}, status_code=ex.status)

    @app.exception_handler(ValidationError)
    @app.exception_handler(RequestValidationError)
    async def malformed(request: Request, ex):
        return JSONResponse({"code": "payload", "detail": "Проверьте поля и типы данных"}, status_code=422)

    @app.exception_handler(OSError)
    async def io_error(request: Request, ex):
        return JSONResponse(
            {"code": "disk", "detail": "Проверьте доступ к диску и свободное место"}, status_code=409
        )

    @app.get("/healthz")
    def health():
        return {"ok": True}

    @app.get("/api/capabilities")
    def capabilities():
        return {
            "version": "0.1.0",
            "mcp": True,
            "browser": browser.available(),
            "browser_mode": settings.worker,
            "libraries": studio.list_libraries(),
            "host_opener": False,
            "cover": appearance.COVER,
            "background": appearance.BACKGROUND,
        }

    @app.get("/api/projects")
    def projects(library_id: str | None = None, trash: bool = False):
        return studio.projects(library_id, trash)

    base = "/api/libraries/{lid}"
    project = base + "/projects/{pid}"

    @app.post(base + "/projects")
    def create(lid: str, data: Create):
        return studio.create(
            lid,
            data.title,
            blocks=clean_blocks(data.blocks),
            references=data.references,
            background=data.background,
            cover=data.cover,
        )

    @app.post(base + "/demo")
    def sample(lid: str):
        return studio.demo(lid)

    @app.post(base + "/archive")
    def unpack(
        lid: str, archive: Annotated[UploadFile, File()], preserve_history: Annotated[bool, Form()] = True
    ):
        return studio.load_archive(
            lid, archive.file.read(MAX_PROJECT + 1), preserve_history=preserve_history
        )

    @app.post(base + "/with-assets")
    def new_material(
        lid: str,
        data: Annotated[str, Form()],
        images: list[UploadFile] = File(default=[]),
        received: bool = Form(default=False),
        project_id: str | None = Form(default=None),
    ):
        payload = Create.model_validate_json(data)
        return studio.create(
            lid,
            payload.title,
            blocks=clean_blocks(payload.blocks),
            references=payload.references,
            background=payload.background,
            cover=payload.cover,
            assets=uploads(images),
            received=received,
            pid=project_id,
        )

    @app.get(project)
    def get(lid: str, pid: str, version: Version | None = None):
        return studio.get(lid, pid, version)

    @app.get(project + "/media/{name}")
    def image(
        lid: str,
        pid: str,
        name: str,
        version: Version | None = None,
        revision: str | None = None,
        optimized: bool = True,
    ):
        raw, mime = studio.file(lid, pid, name, version, revision=revision, optimized=optimized)
        return Response(content=raw, media_type=mime)

    @app.post(project + "/edit")
    def edit(
        lid: str,
        pid: str,
        data: Annotated[str, Form()],
        images: list[UploadFile] = File(default=[]),
        received: bool = Form(default=False),
    ):
        change = Change.model_validate_json(data)
        return studio.update(
            lid,
            pid,
            change.revision,
            title=change.title,
            blocks=clean_blocks(change.blocks),
            references=change.references,
            background=change.background,
            cover=change.cover,
            replace_cover=change.replace_cover,
            assets=uploads(images),
            received=received,
            message=change.message,
        )

    @app.post(project + "/optimize")
    def optimize(lid: str, pid: str, data: Optimize):
        return studio.update(lid, pid, data.revision, optimize=data.names)

    @app.post(project + "/duplicate")
    def duplicate(lid: str, pid: str, data: Copy):
        return studio.duplicate(lid, pid, data.revision, data.title, data.destination)

    @app.post(project + "/trash")
    def trash(lid: str, pid: str, data: Expected, restore: bool = False):
        return studio.trash(lid, pid, data.revision, restore)

    @app.post(project + "/export")
    def export(lid: str, pid: str, data: Export):
        return Response(
            content=studio.export(lid, pid, data.revision, include_history=data.include_history),
            media_type="application/zip",
            headers={"Content-Disposition": f'attachment; filename="{pid}.zip"'},
        )

    @app.get(project + "/versions")
    def versions(lid: str, pid: str):
        return studio.versions(lid, pid)

    @app.post(project + "/versions")
    def save(lid: str, pid: str, data: Save):
        return studio.save(lid, pid, data.revision, data.paths, data.title, manual=True)

    @app.post(project + "/restore")
    def restore(lid: str, pid: str, data: Restore):
        return studio.restore(lid, pid, data.revision, data.version)

    @app.get(project + "/compare")
    def compare(lid: str, pid: str, before: Version, after: Version | None = None):
        return studio.compare(lid, pid, before, after)

    @app.get(project + "/links")
    def links(lid: str, pid: str):
        studio.library(lid).folder(pid)
        return studio.journal.links(lid, pid)

    @app.get("/api/jobs")
    def jobs():
        return studio.journal.jobs()

    @app.get("/api/jobs/{job_id}")
    def job(job_id: str):
        return studio.journal.jobs(job_id)

    @app.post("/api/jobs/{job_id}")
    def record(job_id: str, data: Receipt):
        studio.library(data.library).folder(data.project)
        return studio.journal.record(job_id, data.model_dump())

    # Mount last. The outer ASGI gate only forwards the exact /mcp path with the MCP key.
    app.mount("/", mcp_app)
    return app
