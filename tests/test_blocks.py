import asyncio
from pathlib import Path
from typing import get_args

import httpx
import pytest
from asset_samples import example
from jsonschema import Draft202012Validator
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from test_http import client, serve
from test_import import pack

from pereplet import model
from pereplet.contracts import Block, clean_blocks
from pereplet.paths import Problem, as_json

cases, assets = example()
blocks = cases["blocks"]
exchange = {k: cases[k] for k in ("version", "title", "blocks")}


def test_schema_and_mcp_agree():
    Draft202012Validator.check_schema(model.SCHEMA)
    Draft202012Validator(model.SCHEMA).validate(exchange)
    assert list(model.STYLES) == [b["type"] for b in blocks]
    assert len(model.STYLES) == len(set(model.STYLES.values())) == 18
    assert set(model.STYLES) == set(get_args(Block.model_fields["type"].annotation))
    for block in blocks + cases["more"]:
        model.validate_block(block, set())
        assert clean_blocks([Block(**block)]) == [block]
    for block in cases["invalid"]:
        with pytest.raises(Problem):
            model.validate_block(block, set())


@pytest.mark.parametrize("kind", ["model", "socials"])
def test_singles(studio, kind):
    item = next(b for b in blocks if b["type"] == kind)
    with pytest.raises(Problem) as issue:
        studio.create("one", "Комплект", blocks=[item, {**item, "anchor": "Ещё один"}], assets=assets)
    assert issue.value.code == "single"


def test_lossless_block_import_export_and_versions(studio):
    legacy = studio.load_archive("one", pack({"demo.hse.json": as_json(exchange), **assets}))
    lib = ("one", legacy["project_id"])
    info = legacy["validation"]
    assert info["valid"] and info["uploads"] == 10
    assert info["bytes"] == sum(a["bytes"] * a["uses"] for a in info["assets"])
    assert [{k: v for k, v in b.items() if k != "id"} for b in legacy["blocks"]] == blocks
    original = legacy["blocks"]
    changed = [dict(b) for b in original]
    changed[3]["author"] = "Автор другой цитаты"
    changed[10]["rows"] = [["Май", "2", "3"], ["Июнь", "4", "5"]]
    result = studio.update(*lib, legacy["revision"], blocks=changed, message="Автор и данные")
    diff = studio.compare(*lib, legacy["head"], result["head"])["changes"]
    assert [d["new_index"] for d in diff] == [3, 10]
    for include in (True, False):
        archive = studio.export(*lib, result["revision"], include_history=include)
        moved = studio.load_archive("two", archive)
        assert moved["blocks"] == changed
        assert moved["validation"]["assets"] == info["assets"]
        if include:
            assert moved["head"] == result["head"]
            assert studio.get("two", moved["project_id"], legacy["head"])["blocks"] == original


async def write_blocks(url):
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
                assert caps["block_types"] == list(model.STYLES)
                info = await call("get_block_schema")
                assert info["styles"] == model.STYLES and set(info["once_per_project"]) == set(model.SINGLE)
                assert info["quote_marks"] == {
                    "type1": "Лапки “ ”",
                    "type2": "Ёлочки « »",
                    "type3": "Без кавычек",
                    "default": "type3",
                }
                assert info["background"]["phone"] == {
                    "display": "#ffffff",
                    "preserve_saved_color": True,
                    "max_width": 743,
                }
                fresh = await call("create_project", library_id="test", title=cases["title"])
                project.update(library_id="test", project_id=fresh["project_id"])
                base = await call("get_status")
                for name, stream in assets.items():
                    (Path(base["path"]) / "assets/originals" / name).write_bytes(stream)
                current = await call("get_status")
                stored = await call(
                    "register_assets", expected_revision=current["revision"], names=list(assets)
                )
                ready = await call(
                    "optimize_assets",
                    expected_revision=stored["revision"],
                    names=["print.png", "field.png"],
                )
                doc = await call("update_blocks", blocks=blocks, expected_revision=ready["revision"])
                check = await call("validate_project")
                assert check["valid"] and check["blocks"] == 18 and check["uploads"] == 10
                failed = await mcp.call_tool(
                    "update_blocks",
                    {
                        **project,
                        "blocks": blocks + [blocks[-1]],
                        "expected_revision": doc["revision"],
                        "base_revision": base["revision"],
                    },
                )
                assert failed.isError and (await call("get_status"))["revision"] == doc["revision"]
                saved = await call(
                    "save_version",
                    base_revision=base["revision"],
                    expected_revision=doc["revision"],
                    title="Звук, графика и макет",
                    paths=doc["changed"],
                )
                assert saved["created"] and not saved["changed"]
                assert [b["type"] for b in (await call("get_preview"))["blocks"]] == caps["block_types"]
                return project["project_id"], saved["head"]


def test_mcp_editor_round_trip(tmp_path):
    with serve(tmp_path) as (url, _), client(url) as api:
        pid, head = asyncio.run(write_blocks(url))
        path = "/api/libraries/test/projects/" + pid
        doc = api.get(path).json()
        assert doc["head"] == head
        assert [{k: v for k, v in b.items() if k != "id"} for b in doc["blocks"]] == blocks
        for name, mime in (
            ("Звук.wav", "audio/wav"),
            ("Ещё.mp3", "audio/mpeg"),
            ("Грани.glb", "model/gltf-binary"),
            ("Сгиб.fbx", "model/fbx"),
        ):
            response = api.get(path + "/media/" + name)
            assert response.headers["content-type"] == mime
            assert response.content == assets[name]
