import asyncio
import json
import socket
import threading
import time
from contextlib import contextmanager
from pathlib import Path

import httpx
import uvicorn
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

from pereplet.api import create_app
from pereplet.config import EXTENSION_ORIGIN, Settings
from pereplet.paths import ROOT, Library


@contextmanager
def serve(path, seed=False, worker=None):
    lib = path / "Эскизы"
    lib.mkdir(exist_ok=True)
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    settings = Settings(
        path / "database",
        [Library("test", lib, str(lib))],
        "extension-credential",
        "agent-credential",
        port=port,
        seed=seed,
        worker=worker,
        browser_key="example",
    )
    service = create_app(settings)
    server = uvicorn.Server(
        uvicorn.Config(service, log_level="error", access_log=False, ws="none", proxy_headers=False)
    )
    thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
    thread.start()
    try:
        for i in range(250):
            if server.started:
                break
            time.sleep(0.025)
        assert server.started
        yield f"http://127.0.0.1:{port}", service
    finally:
        server.should_exit = True
        thread.join(timeout=10)
        sock.close()


def client(url):
    return httpx.Client(
        base_url=url,
        timeout=40,
        trust_env=False,
        headers={"Authorization": "Bearer extension-credential", "Origin": EXTENSION_ORIGIN},
    )


def test_perimeter(tmp_path):
    with serve(tmp_path) as (url, _), client(url) as api:
        assert api.get("/healthz").json()["ok"]
        assert api.get("/api/projects", headers={"Authorization": ""}).status_code == 401
        assert (
            api.get("/api/projects", headers={"Authorization": "Bearer agent-credential"}).status_code
            == 401
        )
        for origin in ["https://hsedesign.ru", "null", EXTENSION_ORIGIN + "a"]:
            assert api.get("/api/projects", headers={"Origin": origin}).status_code == 403
        assert api.get("/api/projects", headers={"Host": "wrong.test"}).status_code == 421
        assert api.get("/mcp").status_code == 403
        assert httpx.get(url + "/mcp", trust_env=False).status_code == 401
        assert api.get("/api/projects").json() == []
        assert api.get("/api/projects").headers["Access-Control-Allow-Origin"] == EXTENSION_ORIGIN
        bad = {"title": "Test", "publish": True}
        assert api.post("/api/libraries/test/projects", json=bad).status_code == 422
        assert api.post("/api/libraries/test/projects", json={"title": "Отчёт"}).status_code == 200


async def run_mcp(url):
    async with httpx.AsyncClient(
        headers={"Authorization": "Bearer agent-credential"}, timeout=45, trust_env=False
    ) as http:
        async with streamable_http_client(url + "/mcp", http_client=http) as (read, write, _):
            async with ClientSession(read, write) as session:
                await session.initialize()

                async def call(name, **args):
                    reply = await session.call_tool(name, args)
                    assert not reply.isError, reply.content
                    result = reply.structuredContent
                    return result["result"] if result is not None and set(result) == {"result"} else result

                names = {t.name for t in (await session.list_tools()).tools}
                assert names == {
                    "get_status",
                    "list_projects",
                    "list_libraries",
                    "get_capabilities",
                    "get_project",
                    "create_project",
                    "upload_cover",
                    "preview_cover",
                    "set_background",
                    "get_block_schema",
                    "get_blocks",
                    "update_blocks",
                    "list_assets",
                    "register_assets",
                    "optimize_assets",
                    "validate_project",
                    "get_preview",
                    "list_versions",
                    "save_version",
                    "compare_versions",
                }
                assert not (await call("get_capabilities"))["browser"]
                assert (await call("list_libraries"))[0]["id"] == "test"
                doc = await call(
                    "create_project", library_id="test", title="Макет", references=["https://example.org/"]
                )
                project = {"library_id": "test", "project_id": doc["project_id"]}
                status = await call("get_status", **project)
                src = Path(status["path"]) / "assets/originals/Первый.png"
                src.write_bytes((ROOT / "examples/field.png").read_bytes())
                raw = await call("get_status", **project)
                registered = await call(
                    "register_assets", **project, expected_revision=raw["revision"], names=[src.name]
                )
                opt = await call(
                    "optimize_assets", **project, expected_revision=registered["revision"], names=[src.name]
                )
                plan = [
                    {"type": "text", "text": "Авторский текст\nи абзац."},
                    {"type": "image", "files": [src.name], "caption": "Подпись"},
                ]
                change = await call(
                    "update_blocks", **project, expected_revision=opt["revision"], blocks=plan
                )
                check = await call("validate_project", **project)
                assert check["valid"] and not check["visual_checked"]
                version = await call(
                    "save_version",
                    **project,
                    expected_revision=check["revision"],
                    base_revision=status["revision"],
                    title="Собраны материалы",
                    paths=change["changed"],
                )
                assert version["created"] and version["changed"] == []
                assert (await call("list_versions", **project))[0]["sha"] == version["head"]
                assert (await call("get_blocks", **project))[0]["text"] == plan[0]["text"]
                assert (await call("compare_versions", **project, before=status["head"]))["changes"][0][
                    "flags"
                ] == ["added"]
                assert (await call("get_preview", **project))["browser"] is False
                return doc["project_id"], version["head"]


def test_real_client_and_extension_api(tmp_path):
    with serve(tmp_path) as (url, _), client(url) as api:
        pid, sha = asyncio.run(run_mcp(url))
        assert api.get("/api/projects").json()[0]["head"] == sha
        path = "/api/libraries/test/projects/" + pid
        doc = api.get(path).json()
        assert doc["meta"]["references"] == ["https://example.org/"]
        assert api.get(path + "/media/Первый.png").content.startswith(b"\x89PNG")
        assert api.get(path + "/media/.git").status_code == 400
        doc["blocks"][1]["caption"] = "Другая подпись"
        payload = {"blocks": doc["blocks"], "message": "Новая подпись", "revision": doc["revision"]}
        result = api.post(path + "/edit", data={"data": json.dumps(payload)})
        assert result.status_code == 200, result.text
        assert result.json()["head"] != sha
        assert api.post(path + "/edit", data={"data": json.dumps(payload)}).status_code == 409
        download = api.post(path + "/export", json={"revision": result.json()["revision"]})
        assert download.content.startswith(b"PK")
        imported = api.post(
            "/api/libraries/test/archive", files={"archive": ("Работа.zip", download.content)}
        )
        assert imported.json()["head"] == result.json()["head"]


def test_durable_journal(tmp_path):
    with serve(tmp_path, seed=True) as (url, _), client(url) as api:
        doc = api.get("/api/projects").json()[0]
        path = "/api/jobs/jone"
        data = dict(
            library="test",
            project=doc["project_id"],
            head=doc["head"],
            target="model:" + "a" * 32,
            kind="push",
            state="running",
            version=0,
            event={"phase": "check"},
            body={"confirmed": 0},
        )
        assert api.post(path, json=data).json()["version"] == 1
        assert api.post(path, json=data).status_code == 409
        assert api.post("/api/jobs/jtwo", json=data).status_code == 409
    with serve(tmp_path, seed=True) as (url, _), client(url) as api:
        assert len(api.get("/api/projects").json()) == 1
        assert api.get(path).json()["events"][0]["phase"] == "check"
        data.update(version=1, state="done", common={"title": "Пример"})
        assert api.post(path, json=data).json()["version"] == 2
        assert api.get("/api/projects").json()[0]["linked"]
