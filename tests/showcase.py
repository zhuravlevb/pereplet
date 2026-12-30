"""Build the replaceable 'Оттиск' demonstration in a disposable test library.

The test driver plays two distinct roles. Only the MCP client changes a new
local presentation. A separate UI client tests ZIP export after the commits.
The only permitted website in this fixture serves examples/site/ statically.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import io
import json
import shutil
import subprocess
import zipfile
from pathlib import Path

import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

from pereplet.paths import ROOT
from tools.demo_art import impression

NAME = "Оттиск. Открытая мастерская ручной печати"
HOME = "http://host.docker.internal:4173"
URL = "http://127.0.0.1:8765"


def narrative():
    # Content was written from the two actual source pages, without a separate
    # project brief or a claim that the studio exists.
    index = (ROOT / "examples/site/index.html").read_text().replace("\u00a0", " ")
    program = (ROOT / "examples/site/program.html").read_text().replace("\u00a0", " ")
    assert "Выбрать занятие" in index and "метки в углах" in index
    assert "Печать в два цвета" in program and "19 мар" in program and "Тираж для друзей" in program
    return [
        {"type": "image", "files": ["poster.png"], "caption": "Главная страница мастерской «Оттиск»."},
        {
            "type": "text",
            "anchor": "Задача",
            "text": "Как показать ручную печать человеку, который ещё не\u00a0держал трафарет? На\u00a0учебном сайте мастерской «Оттиск» это видно по\u00a0цветку. На\u00a0бумагу ложатся две краски, а\u00a0там, где они пересекаются, появляется третий цвет.",
        },
        {"type": "heading", "anchor": "Плакат", "color": "#ff5522", "text": "Два слоя краски"},
        {
            "type": "text",
            "text": "У\u00a0цветка синие и\u00a0оранжевые лепестки. Обычно печатник совмещает слои по\u00a0меткам в\u00a0углах. Здесь синий оттиск чуть повёрнут и\u00a0сдвинут вправо, чтобы были видны оба слоя.",
        },
        {
            "type": "image",
            "anchor": "Программа",
            "files": ["program.png"],
            "caption": "Три занятия в\u00a0марте.",
        },
        {
            "type": "text",
            "text": "В\u00a0расписании у\u00a0каждого занятия свой знак. Для\u00a0занятия по\u00a0печати в\u00a0два цвета это два круга. Для\u00a0«Букв из\u00a0бумаги» — перекрещённые полосы, для\u00a0«Тиража для\u00a0друзей» — два квадрата.",
        },
    ]


def inspect_video(clip):
    assert clip.startswith(b"\x1aE\xdf\xa3")
    if shutil.which("ffprobe"):
        raw = subprocess.check_output(
            [
                "ffprobe",
                "-loglevel",
                "error",
                "-count_frames",
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=codec_name,width,height,nb_read_frames",
                "-of",
                "json",
                "pipe:0",
            ],
            input=clip,
        )
        stream = json.loads(raw)["streams"][0]
        assert stream["codec_name"] == "vp8" and int(stream["nb_read_frames"]) >= 3
        assert stream["width"] == 1280 and stream["height"] == 800
        print("Decoded frames", stream["nb_read_frames"], flush=True)


async def write_demo(session, lib, origin, report):
    async def call(name, /, **args):
        reply = await session.call_tool(name, args)
        assert not reply.isError, (name, str(reply.content[0])[:200])
        result = reply.structuredContent
        return result["result"] if result and set(result) == {"result"} else result

    assert (await call("get_capabilities"))["browser"]
    plan = narrative()
    references = [origin + "/", origin + "/program.html"]
    created = await call("create_project", library_id=lib, title=NAME, references=references)
    project = dict(library_id=lib, project_id=created["project_id"])
    print("New project", project["project_id"], flush=True)
    base = await call("get_status", **project)
    state = base
    assert not state["changed"] and not (await call("get_blocks", **project))
    for url, name in zip(references, ["poster.png", "program.png"], strict=True):
        state = await call(
            "capture_site", **project, expected_revision=state["revision"], url=url, name=name
        )
    state = await call(
        "record_scenario",
        **project,
        expected_revision=state["revision"],
        url=references[0],
        name="selection.webm",
        steps=[
            {"action": "scroll", "amount": 540},
            {"action": "pause", "amount": 550},
            {"action": "link", "label": "Выбрать занятие"},
            {"action": "pause", "amount": 400},
        ],
    )
    print("Captured the two source screens and the path between them", flush=True)

    # The agent draws the actual image. No hidden generator or dummy art
    # runs in the service. Only this client's upload assigns the poster.
    jpeg = impression()
    state = await call(
        "upload_cover",
        **project,
        expected_revision=state["revision"],
        base_revision=base["revision"],
        name="ottisk.jpg",
        image_base64=base64.b64encode(jpeg).decode("ascii"),
    )
    state = await call(
        "set_background",
        **project,
        expected_revision=state["revision"],
        base_revision=base["revision"],
        background="#f7f4e8",
    )
    cover = await session.call_tool("preview_cover", project)
    assert not cover.isError and cover.content[1].mimeType == "image/jpeg"
    info = json.loads(cover.content[0].text)
    assert info["valid"] and (info["width"], info["height"]) == (1140, 1600)
    (report / "showcase-cover.jpg").write_bytes(jpeg)
    print("Attached 1140 × 1600 poster and set the page color over MCP", flush=True)

    async def finish(title, initial, previous, blocks, second=False):
        changed = await call(
            "update_blocks", **project, expected_revision=previous["revision"], blocks=blocks
        )
        diff = await call("compare_versions", **project, before=initial["head"])
        assert len(diff["changes"]) == (1 if second else 6)
        validated = await call("validate_project", **project)
        assert validated["valid"] and validated["revision"] == changed["revision"]
        for width in [480, 960] if second else [960]:
            result = await session.call_tool("visual_check", {**project, "width": width})
            assert not result.isError, result.content[:1]
            details = json.loads(result.content[0].text)
            assert details["revision"] == changed["revision"]
            opening = details["opening"]
            assert opening["cover"] and not opening["missing"] and not opening["overflow"]
            # HSE displays white on phones without changing the saved swatch.
            paper = "rgb(255, 255, 255)" if width <= 743 else "rgb(247, 244, 232)"
            assert opening["background"] == paper, (width, opening)
            assert not details["overflow"] and details["visual_checked"] and len(details["blocks"]) == 6
            assert not any(b["empty"] or b["overflow"] or b["missing"] for b in details["blocks"])
            (report / f"showcase-{width}.jpg").write_bytes(
                base64.b64decode(result.content[1].data, validate=True)
            )
        saved = await call(
            "save_version",
            **project,
            expected_revision=changed["revision"],
            base_revision=initial["revision"],
            title=title,
            paths=changed["changed"],
        )
        assert saved["created"] and not saved["changed"]
        versions = await call("list_versions", **project)
        assert versions[0]["sha"] == saved["head"] and len(versions) == (3 if second else 2)
        print("Verified", saved["head"][:10], title, flush=True)
        return saved

    await finish("Сайт мастерской и обложка", base, state, plan)
    initial = await call("get_status", **project)
    actual = await call("get_blocks", **project)
    actual[4]["caption"] = "Первое занятие пройдёт 12 марта. Начало в\u00a018:30."
    saved = await finish("Уточнена подпись к расписанию", initial, initial, actual, True)
    assert (await call("get_blocks", **project)) == actual
    return project["project_id"], saved


async def generate(config, library):
    report = ROOT / "test-results"
    report.mkdir(exist_ok=True)
    token = (config / "keys/mcp.key").read_text().strip()
    async with httpx.AsyncClient(
        headers={"Authorization": "Bearer " + token}, timeout=140, trust_env=False
    ) as http:
        async with streamable_http_client(URL + "/mcp", http_client=http) as (read, write, _):
            async with ClientSession(read, write) as session:
                await session.initialize()
                pid, saved = await write_demo(session, library, HOME, report)
    # This is now the export test for the UI, after the MCP client has closed.
    with httpx.Client(
        base_url=URL,
        headers={"Authorization": "Bearer " + (config / "keys/extension.key").read_text().strip()},
        timeout=75,
        trust_env=False,
    ) as ui:
        endpoint = f"/api/libraries/{library}/projects/{pid}/export"
        request = {"revision": saved["revision"]}
        data = ui.post(endpoint, json=request).raise_for_status().content
        current = ui.post(endpoint, json={**request, "include_history": False}).raise_for_status().content
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        assert archive.read(".git/refs/heads/main").decode().strip() == saved["head"]
        assert archive.read("assets/originals/ottisk.jpg") == (report / "showcase-cover.jpg").read_bytes()
        clip = archive.read("sources/selection.webm")
        inspect_video(clip)
        with zipfile.ZipFile(io.BytesIO(current)) as plain:
            assert not any(n.startswith(".git") for n in plain.namelist())
            assert set(plain.namelist()) == {n for n in archive.namelist() if not n.startswith(".git")}
            assert all(plain.read(name) == archive.read(name) for name in plain.namelist())
    (report / "showcase.webm").write_bytes(clip)
    (ROOT / "dist/pereplet-example-git.zip").write_bytes(data)
    (ROOT / "dist/pereplet-example.zip").write_bytes(current)
    print("Verified ZIPs", len(data), len(current), flush=True)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("config", type=Path, help="A disposable Docker test setup only")
    cli.add_argument("--library", required=True)
    args = cli.parse_args()
    asyncio.run(generate(args.config, args.library))
