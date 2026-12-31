from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import httpx
import pytest
from asset_samples import example
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from test_http import client, serve

from pereplet.origins import canonical
from pereplet.paths import ROOT


@pytest.mark.parametrize(
    "bad",
    [
        "file:///etc/hosts",
        "https://hsedesign.ru/edit/",
        "https://start.hsedesign.ru",
        "http://host.docker.internal:8765/",
        "https://api.mediiia.ru/",
        "https://a@b.test/",
        "chrome-extension://test/index.html",
        "http://localhost:3000",
        "http://127.0.0.1:8000/",
        "http://0x7f000001/",
        "https://example.org:0/",
        "https://example.org:/",
        "https://example.org@bad.test/",
        "https://%65xample.org/",
        "https://example.org./",
        "https://user:pass@host.docker.internal:4012/",
        "https://host.docker.internal:9222/",
    ],
)
def test_origin(bad):
    with pytest.raises(ValueError):
        canonical(bad)


@pytest.fixture
def web(tmp_path, monkeypatch):
    if not shutil.which("chromium"):
        pytest.skip("This optional test uses the local Chromium executable")
    if not shutil.which("node") or not (ROOT / "browser/node_modules/playwright-core").is_dir():
        pytest.skip("Optional worker needs Node and npm ci --prefix browser")
    monkeypatch.setenv("PEREPLET_CHROMIUM", shutil.which("chromium"))
    monkeypatch.setenv("HOME", str(tmp_path))

    class Page(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.end_headers()
            self.wfile.write(
                b'<body style="height:2000px;background:#F7F1DE"><h1>One</h1><a href="/two">Next</a><p>Project</p></body>'
            )

    website = ThreadingHTTPServer(("127.0.0.1", 0), Page)
    origin = f"http://host.docker.internal:{website.server_port}"
    http_thread = threading.Thread(target=website.serve_forever, daemon=True)
    http_thread.start()

    try:
        with serve(tmp_path, seed=True, worker="local") as (url, service), client(url) as api:
            with subprocess.Popen(
                ["node", str(ROOT / "tests/worker-fixture.mjs"), url, origin], env=os.environ.copy()
            ) as proc:
                try:
                    for _ in range(500):
                        assert proc.poll() is None
                        if api.get("/api/capabilities").json()["browser"]:
                            break
                        time.sleep(0.04)
                    assert api.get("/api/capabilities").json()["browser"]
                    yield url, origin, service.state.studio
                finally:
                    proc.terminate()
                    proc.wait(timeout=15)
    finally:
        website.shutdown()
        website.server_close()


def test_browser_mcp(tmp_path, web):
    assert (ROOT / "dist/renderer/preview.js").is_file(), "Build the renderer with npm run build first"
    url, origin, _ = web
    with client(url) as api:
        assert api.get("/runner/next").status_code == 403
        assert api.get("/api/capabilities").json()["browser"]
        doc = api.get("/api/projects").json()[0]

        async def run():
            async with httpx.AsyncClient(
                headers={"Authorization": "Bearer agent-credential"}, timeout=75, trust_env=False
            ) as http:
                async with streamable_http_client(url + "/mcp", http_client=http) as (read, write, _):
                    async with ClientSession(read, write) as session:
                        await session.initialize()
                        project = dict(library_id="test", project_id=doc["project_id"])
                        tools = {t.name for t in (await session.list_tools()).tools}
                        assert {"visual_check", "capture_site", "record_scenario"} <= tools
                        result = await session.call_tool("visual_check", project)
                        assert not result.isError, result.content[:1]
                        check = json.loads(result.content[0].text)
                        assert check["visual_checked"] and not check["overflow"]
                        assert check["font"] == "Inter Variable"
                        opening = check["opening"]
                        assert opening["cover"] and not opening["missing"] and not opening["overflow"]
                        assert abs(opening["coverWidth"] - 460) <= 1
                        assert abs(opening["titleLeft"] - 493) <= 1
                        assert opening["titleInset"] == 20
                        assert opening["background"] == "rgb(255, 255, 255)"
                        assert len(check["blocks"]) == 6 and not any(
                            b["empty"] or b["overflow"] or b["missing"] for b in check["blocks"]
                        )
                        assert result.content[1].type == "image"
                        created = (
                            await session.call_tool(
                                "create_project",
                                {"library_id": "test", "title": "Site", "references": [origin + "/"]},
                            )
                        ).structuredContent
                        target = {
                            "library_id": "test",
                            "project_id": created["project_id"],
                            "url": origin + "/",
                        }
                        capture = await session.call_tool(
                            "capture_site",
                            {**target, "expected_revision": created["revision"], "name": "site.png"},
                        )
                        assert not capture.isError, capture.content
                        path = Path(created["path"])
                        assert (path / "assets/originals/site.png").read_bytes().startswith(b"\x89PNG")
                        assert capture.structuredContent["file"] == "assets/originals/site.png"
                        clip = await session.call_tool(
                            "record_scenario",
                            {
                                **target,
                                "expected_revision": capture.structuredContent["revision"],
                                "name": "demo.webm",
                                "steps": [{"action": "scroll"}, {"action": "link", "label": "Next"}],
                            },
                        )
                        assert not clip.isError, clip.content
                        assert clip.structuredContent["file"] == "sources/demo.webm"
                        recording = path / "sources/demo.webm"
                        assert recording.read_bytes().startswith(b"\x1aE\xdf\xa3")
                        if shutil.which("ffprobe"):
                            probe = subprocess.run(
                                [
                                    "ffprobe",
                                    "-v",
                                    "error",
                                    "-select_streams",
                                    "v:0",
                                    "-count_frames",
                                    "-show_entries",
                                    "stream=codec_name,nb_read_frames",
                                    "-of",
                                    "json",
                                    str(recording),
                                ],
                                check=True,
                                timeout=10,
                                capture_output=True,
                            )
                            video = json.loads(probe.stdout)["streams"][0]
                            assert video["codec_name"] == "vp8" and int(video["nb_read_frames"]) > 1

        asyncio.run(run())


def test_runner_roles_and_origin(tmp_path):
    with (
        serve(tmp_path, worker="local") as (url, service),
        httpx.Client(base_url=url, trust_env=False) as http,
    ):
        request = {"Pereplet-Mode": "local", "Pereplet-Worker": "a" * 32}
        assert http.get("/runner/next", headers=request).status_code == 401
        for key in ["agent-credential", "extension-credential"]:
            assert (
                http.get("/runner/next", headers={**request, "Authorization": "Bearer " + key}).status_code
                == 401
            )
        auth = {"Authorization": "Bearer example"}
        connect = {**auth, **request, "Pereplet-Connect": "1"}
        assert http.get("/runner/next", headers=connect).status_code == 204
        assert http.get("/runner/next", headers={**connect, "Pereplet-Worker": "b" * 32}).status_code == 409
        assert http.post("/runner/leave", headers=connect, content=b"").status_code == 204
        assert http.get("/api/projects", headers=auth).status_code == 401
        assert http.get("/mcp", headers=auth).status_code == 401
        assert (
            http.get("/runner/next", headers={**auth, **request, "Origin": "http://localhost"}).status_code
            == 403
        )
        assert (
            http.get("/runner/next", headers={**auth, **request, "Pereplet-Mode": "container"}).status_code
            == 403
        )
        assert (
            http.post(
                "/runner/result", headers={**auth, **request, "Pereplet-Job": "b" * 32}, content=b"x"
            ).status_code
            == 409
        )


def test_one_renderer_no_duplicate_jobs(tmp_path, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor

    from pereplet.paths import Problem
    from pereplet.runner import Runner

    monkeypatch.setattr("pereplet.runner.WAIT", 2)
    monkeypatch.setattr("pereplet.runner.LIFETIME", 10)
    runner = Runner("local")
    monkeypatch.setattr("pereplet.browser.Runner", lambda mode: runner)
    first = {"Pereplet-Mode": "local", "Pereplet-Worker": "a" * 32}
    other = {"Pereplet-Mode": "local", "Pereplet-Worker": "b" * 32}

    with (
        serve(tmp_path, worker="local") as (url, service),
        httpx.Client(base_url=url, trust_env=False, headers={"Authorization": "Bearer example"}) as service,
        ThreadPoolExecutor(max_workers=2) as pool,
    ):
        with pytest.raises(Problem, match="Запустите"):
            runner.call("review")

        def claim():
            return service.get("/runner/next", headers=first)

        future = pool.submit(claim)
        for _ in range(160):
            if runner.available():
                break
            time.sleep(0.005)
        job = pool.submit(runner.call, "review", width=480)
        receipt = future.result(timeout=3).json()
        assert receipt["width"] == 480
        reply = {**first, "Pereplet-Job": receipt["id"]}
        assert service.get("/runner/next", headers=other).status_code == 409
        with pytest.raises(Problem, match="занят"):
            runner.call("review")
        assert (
            service.post("/runner/result", headers={**reply, **other}, content=b"fake").status_code == 409
        )
        assert service.post("/runner/result", headers=reply, content=b"ok").status_code == 204
        assert job.result(timeout=2) == b"ok"
        assert service.post("/runner/result", headers=reply, content=b"old").status_code == 409
        again = pool.submit(runner.call, "capture")
        next_id = claim().json()["id"]
        assert next_id != receipt["id"]
        assert service.post("/runner/result", headers=reply, content=b"old").status_code == 409
        assert service.post("/runner/leave", headers=first).status_code == 204
        with pytest.raises(Problem, match="не выполнил"):
            again.result(timeout=2)
        assert not runner.available()


def test_all_block_layouts_and_manual_checks(web):
    url, _, studio = web
    sample, assets = example()
    # Test the icon-only social block, a model with a poster, and a phone
    # switching to white after a presentation-specific color has been saved.
    sample["blocks"][16] = {
        "type": "socials",
        "links": [{"network": "telegram", "url": "https://t.me/example"}],
    }
    assets["book.jpg"] = (ROOT / "examples/pole-cover.jpg").read_bytes()
    doc = studio.create(
        "test",
        sample["title"],
        blocks=sample["blocks"],
        assets=assets,
        cover="book.jpg",
        background="#153428",
    )
    project = dict(library_id="test", project_id=doc["project_id"])

    async def run():
        async with httpx.AsyncClient(
            headers={"Authorization": "Bearer agent-credential"}, timeout=120, trust_env=False
        ) as http:
            async with streamable_http_client(url + "/mcp", http_client=http) as (read, write, _):
                async with ClientSession(read, write) as session:
                    await session.initialize()
                    for width, color in (
                        (1280, "rgb(21, 52, 40)"),
                        (480, "rgb(255, 255, 255)"),
                        (960, "rgb(21, 52, 40)"),
                    ):
                        result = await session.call_tool("visual_check", {**project, "width": width})
                        assert not result.isError, result.content[:1]
                        info = json.loads(result.content[0].text)
                        assert info["revision"] == doc["revision"]
                        assert info["opening"]["background"] == color
                        assert info["visual_checked"] and not info["overflow"]
                        assert info["playback_checked"] is info["external_content_checked"] is False
                        rows = info["blocks"]
                        assert len(rows) == 18
                        assert not [r for r in rows if r["empty"] or r["missing"] or r["overflow"]], rows
                        review = {r["type"]: r["manual"] for r in rows}
                        assert review["heading"] == []
                        assert review["audio"] == ["play_media"]
                        assert review["video"] == ["open_link_or_reference", "play_media"]
                        assert review["model"] == ["inspect_3d"]
                        assert review["projects"] == review["socials"] == ["open_link_or_reference"]
                        assert result.content[1].mimeType == "image/jpeg"

    asyncio.run(run())
    assert studio.get("test", doc["project_id"])["meta"]["background"] == "#153428"
