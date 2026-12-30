"""Read-only smoke test of the opted-in Compose profile. No profile discovery."""

import argparse
import asyncio
import base64
import json
from pathlib import Path

import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

from pereplet.paths import ROOT


async def run(folder, with_browser):
    key = (folder / "keys/mcp.key").read_text(encoding="ascii").strip()
    async with httpx.AsyncClient(
        headers={"Authorization": "Bearer " + key}, trust_env=False, timeout=150
    ) as http:
        async with streamable_http_client("http://127.0.0.1:8765/mcp", http_client=http) as (
            read,
            write,
            _,
        ):
            async with ClientSession(read, write) as session:
                await session.initialize()
                names = {t.name for t in (await session.list_tools()).tools}
                print("tools", len(names), flush=True)
                assert ("visual_check" in names) == with_browser
                caps = (await session.call_tool("get_capabilities", {})).structuredContent
                assert caps["browser"] == with_browser and caps["site_operations"] is False
                kwargs = {"library_id": "main", "project_id": "pp-example"}
                check = await session.call_tool("validate_project", kwargs)
                assert not check.isError and check.structuredContent["valid"]
                preview = await session.call_tool("get_preview", kwargs)
                assert not preview.isError and preview.structuredContent["browser"] == with_browser
                print("sample blocks", len(preview.structuredContent["blocks"]), flush=True)
                if with_browser:
                    review = await session.call_tool("visual_check", kwargs)
                    assert not review.isError, review.content[0].text
                    print(json.loads(review.content[0].text))
                    jpg = base64.b64decode(review.content[1].data, validate=True)
                    assert jpg.startswith(b"\xff\xd8")
                    (ROOT / "test-results").mkdir(exist_ok=True)
                    (ROOT / "test-results/docker-review.jpg").write_bytes(jpg)
                print("OK", flush=True)


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("config", type=Path)
    cli.add_argument("--browser", action="store_true")
    args = cli.parse_args()
    asyncio.run(run(args.config, args.browser))
