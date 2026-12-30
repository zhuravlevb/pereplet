"""A cover is one project image, independent of all cover-like content blocks."""

import asyncio
import base64
import json
from io import BytesIO
from pathlib import Path

import httpx
import pytest
from artwork import picture
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from PIL import Image
from test_http import client, serve

from pereplet import appearance, model
from pereplet.paths import Problem, digest


async def design(url, jpeg):
    async with httpx.AsyncClient(
        headers={"Authorization": "Bearer agent-credential"}, timeout=45, trust_env=False
    ) as http:
        async with streamable_http_client(url + "/mcp", http_client=http) as (read, write, _):
            async with ClientSession(read, write) as mcp:
                await mcp.initialize()
                project = {}

                async def call(tool, **kw):
                    reply = await mcp.call_tool(tool, {**project, **kw})
                    assert not reply.isError, reply.content[0].text
                    return reply.structuredContent

                caps = await call("get_capabilities")
                assert not caps["browser"]
                assert caps["cover"] == (await call("get_block_schema"))["cover"]
                doc = await call("create_project", library_id="test", title="Оттиск")
                assert doc["cover_requirements"] == caps["cover"]
                project.update(library_id="test", project_id=doc["project_id"])
                base = await call("get_status")
                edits = {"expected_revision": base["revision"], "base_revision": base["revision"]}
                assert doc["validation"]["cover"] is None
                for invalid in ["data:image/jpeg;base64,xxx", "@@", base64.b64encode(b"bad").decode()]:
                    result = await mcp.call_tool(
                        "upload_cover", {**project, **edits, "name": "demo.jpg", "image_base64": invalid}
                    )
                    assert result.isError and (await call("get_status"))["revision"] == base["revision"]
                attached = await call(
                    "upload_cover",
                    name="Оттиск.jpeg",
                    image_base64=base64.b64encode(jpeg).decode(),
                    **edits,
                )
                assert attached["meta"]["cover"] == "Оттиск.jpeg"
                stale = await mcp.call_tool("set_background", {**project, **edits, "background": "#FFFFFF"})
                assert stale.isError
                edits["expected_revision"] = attached["revision"]
                styled = await call("set_background", background="#f6F1e7", **edits)
                assert styled["meta"]["background"] == "#f6f1e7"
                edits["expected_revision"] = styled["revision"]
                state = await call(
                    "update_blocks", blocks=[{"type": "text", "text": "Печать в два цвета."}], **edits
                )
                edits["expected_revision"] = state["revision"]
                info = await call("validate_project")
                assert info["valid"] and info["uploads"] == info["bytes"] == info["original_bytes"] == 0
                assert info["blocks"] == 1 and info["assets"][0]["is_cover"]
                assert info["cover"]["source"] == digest(jpeg) and info["cover"]["valid"]
                assert (info["cover"]["width"], info["cover"]["height"]) == appearance.SIZE
                assert (await call("get_preview"))["cover"] == info["cover"]
                preview = await mcp.call_tool("preview_cover", project)
                assert not preview.isError
                assert json.loads(preview.content[0].text)["revision"] == state["revision"]
                assert preview.content[1].mimeType == "image/jpeg"
                with Image.open(BytesIO(base64.b64decode(preview.content[1].data, validate=True))) as im:
                    assert im.size == (456, 640) and im.format == "JPEG"
                assert set(state["changed"]) == {
                    "assets/catalog.json",
                    "project.json",
                    "blocks.json",
                    "assets/originals/Оттиск.jpeg",
                    "assets/optimized/Оттиск.jpeg",
                }
                saved = await call("save_version", title="Обложка и текст", paths=state["changed"], **edits)
                assert saved["created"] and not saved["changed"]
                assert (await call("get_status"))["head"] == saved["head"]
                diff = (await call("compare_versions", before=base["head"]))["appearance"]
                assert diff["before"]["cover"] is None
                assert diff["after"]["cover_source"] == digest(jpeg)
                assert diff["after"]["background"] == "#f6f1e7"
                # An agent with direct access can also attach an existing file by name.
                other = Path(base["path"]) / "assets/originals/Второй.jpg"
                other.write_bytes(picture(color="#a83c16"))
                next_status = await call("get_status")
                edits = {"expected_revision": next_status["revision"], "base_revision": saved["revision"]}
                failed = await mcp.call_tool("upload_cover", {**project, **edits, "name": other.name})
                assert failed.isError and (await call("get_status"))["revision"] == next_status["revision"]
                revised = await call("upload_cover", name=other.name, replace_existing=True, **edits)
                assert revised["validation"]["cover"]["source"] == digest(other.read_bytes())
                previous = await mcp.call_tool("preview_cover", {**project, "version": saved["head"]})
                assert previous.content[1].data == preview.content[1].data
                return doc["project_id"], saved["head"]


def test_mcp_to_extension_with_and_without_inline_file(tmp_path):
    jpeg = picture()
    with serve(tmp_path) as (url, _), client(url) as api:
        pid, sha = asyncio.run(design(url, jpeg))
        path = "/api/libraries/test/projects/" + pid
        assert api.get(path).json()["meta"]["cover"] == "Второй.jpg"
        assert (
            api.get(path + "/media/Оттиск.jpeg", params={"version": sha, "optimized": "false"}).content
            == jpeg
        )
        assert api.get(path + "/media/Второй.jpg").headers["content-type"] == "image/jpeg"


@pytest.mark.parametrize(
    "filename,raw",
    [
        ("cover.png", picture(kind="PNG")),
        ("cover.jpg", picture(kind="PNG")),
        ("cover.jpg", picture((1140, 1599))),
        ("cover.jpeg", picture((1600, 1140))),
        ("cover.JPG", picture(orientation=6)),
        ("cover.JPG", picture()[:-500]),
    ],
)
def test_bad_cover_is_atomic(studio, created, filename, raw):
    project = "one", created["project_id"]
    with pytest.raises(Problem):
        studio.update(*project, created["revision"], cover=filename, assets={filename: raw})
    assert studio.status(*project)["revision"] == created["revision"]
    assert not (Path(created["path"]) / "assets/originals" / filename).exists()


@pytest.mark.parametrize(
    "background", ["#abcd", "#F00", "red", "url(https://example.org/)", "#000000\n", "123456", 42]
)
def test_background_only_allows_hex(studio, created, background):
    with pytest.raises(Problem) as ex:
        studio.update("one", created["project_id"], created["revision"], background=background)
    assert ex.value.code == "background"


def test_cover_roundtrip_and_explicit_replacement(studio, created):
    project = "one", created["project_id"]
    raw = picture()
    doc = studio.update(
        *project,
        created["revision"],
        cover="one.JPG",
        assets={"one.JPG": raw},
        background="#112233",
        message="Добавлена обложка",
    )
    for named in [None, "one.JPG", "next.jpg"]:
        with pytest.raises(Problem) as ex:
            studio.update(
                *project,
                doc["revision"],
                cover=named,
                assets={named or "one.JPG": picture(color="#ffffff")},
            )
        assert ex.value.code in {"collision", "existing_cover"}
    for history in [True, False]:
        archive = studio.export(*project, doc["revision"], include_history=history)
        copy = studio.load_archive("two", archive)
        assert copy["meta"] == doc["meta"] and copy["validation"]["cover"] == doc["validation"]["cover"]
        assert (Path(copy["path"]) / "assets/originals/one.JPG").read_bytes() == raw
        assert len(studio.versions("two", copy["project_id"])) == (2 if history else 1)
    reset = studio.update(
        *project,
        doc["revision"],
        background="",
        cover="",
        replace_cover=True,
        message="Убран фон и обложка",
    )
    assert set(reset["meta"]) == {"version", "title"}
    assert studio.file(*project, "one.JPG", optimized=False)[0] == raw
    restored = studio.restore(*project, reset["revision"], doc["head"])
    assert restored["meta"] == doc["meta"]


def test_cover_changes_are_separate_from_the_hse_block_format():
    files = model.materialize(
        "Поле", [{"type": "text", "text": "Афиша"}], cover="cover.jpg", background="#fafafa"
    )
    assert set(model.legacy(files)) == {"title", "version", "blocks"}
    issue = model.validate(files)["issues"][0]
    assert issue["field"] == "cover" and issue["code"] == "missing_cover"


def test_editor_copy_can_change_cover_only_as_an_explicit_saved_edit(studio, created):
    project = "one", created["project_id"]
    original = picture()
    saved = studio.update(
        *project,
        created["revision"],
        cover="one.jpg",
        assets={"one.jpg": original},
        message="Обложка автора",
    )
    for replace, message in [(False, "Правка"), (True, None)]:
        with pytest.raises(Problem) as ex:
            studio.update(
                *project,
                saved["revision"],
                cover="new.jpg",
                assets={"new.jpg": picture()},
                received=True,
                replace_cover=replace,
                message=message,
            )
        assert ex.value.code == "existing_cover"
    current = studio.update(
        *project,
        saved["revision"],
        cover="new.jpg",
        assets={"new.jpg": picture(color="#ff0")},
        background="#123456",
        received=True,
        replace_cover=True,
        message="Обложка из модели",
    )
    assert current["meta"]["cover"] == "new.jpg" and current["meta"]["background"] == "#123456"
    assert studio.file(*project, "one.jpg", optimized=False)[0] == original
    assert next(a["received"] for a in current["validation"]["assets"] if a["name"] == "new.jpg")
