"""Local-only MCP surface. No access to editor sessions, jobs, links or remote operations."""

from __future__ import annotations

import base64
import binascii
import functools
import json
from typing import Annotated

import anyio
from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ImageContent, TextContent
from pydantic import Field

from . import appearance, media, model
from .config import Settings
from .contracts import Block, Color, Revision, Title, Version, clean_blocks
from .paths import MAX_FILE, MIB, Problem, image_name, require
from .projects import Studio


def summary(doc):
    return {k: v for k, v in doc.items() if k != "blocks"}


def create_mcp(studio: Studio, settings: Settings, browser):
    server = FastMCP(
        "Pereplet",
        instructions="Work locally. Call get_status before editing. For a new presentation, use the author's cover or design one. Attach it with upload_cover (JPEG, 1140 × 1600). Set the page color with set_background. Run validate_project and save_version with your own paths. Only the user can transfer work to HSE Design in the extension.",
        streamable_http_path="/mcp",
        json_response=True,
        stateless_http=True,
        transport_security=TransportSecuritySettings(allowed_hosts=settings.hosts, allowed_origins=[]),
    )

    def expose(fn):
        # Resolve annotations here (not in FastMCP's wrapper) before publishing the tool.
        @functools.wraps(fn)
        async def run(*args, **kwargs):
            try:
                return await anyio.to_thread.run_sync(functools.partial(fn, *args, **kwargs))
            except Problem as ex:
                raise ValueError(f"{ex.code} · {ex}") from None
            except OSError:
                raise ValueError("Проверьте доступ к локальным файлам") from None

        server.add_tool(run)
        return fn

    @expose
    def get_capabilities() -> dict[str, object]:
        """Check which blocks and tools are available locally and whether the browser is connected."""
        return dict(
            version="0.1.0",
            schema=1,
            block_types=list(model.STYLES),
            media=["png", "jpg", "jpeg", "gif", "mp3", "wav", "glb", "fbx"],
            history="git",
            browser=browser.available(),
            browser_mode=settings.worker,
            site_operations=False,
            local_only=True,
            cover=appearance.COVER,
            background=appearance.BACKGROUND,
        )

    @expose
    def list_libraries() -> list[dict[str, object]]:
        """List library folders and their paths on this computer, including disconnected libraries."""
        return studio.list_libraries()

    @expose
    def list_projects(library_id: str | None = None) -> list[dict[str, object]]:
        """Find presentations. Always use both library_id and project_id."""
        return studio.projects(library_id)

    @expose
    def create_project(
        library_id: str, title: Title, references: list[str] | None = None, background: Color | None = None
    ) -> dict[str, object]:
        """Create an independent folder. Save links without opening them. Call get_status, then upload_cover with the author's JPEG or one you design for this project."""
        doc = studio.create(library_id, title, references=references, background=background)
        return {**summary(doc), "cover_requirements": appearance.COVER}

    @expose
    def get_project(library_id: str, project_id: str, version: Version | None = None) -> dict[str, object]:
        """Read project settings, the folder path, asset checks and the version. Use get_blocks for the full text."""
        return summary(studio.get(library_id, project_id, version))

    @expose
    def get_block_schema() -> dict[str, object]:
        """Check the 18 HSE Design block types, their fields and the quote styles. Keep existing IDs and omit id on new blocks."""
        return {
            "schema": model.SCHEMA,
            "styles": model.STYLES,
            "once_per_project": list(model.SINGLE),
            "quote_marks": {
                "default": "type3",
                "type1": "Лапки “ ”",
                "type2": "Ёлочки « »",
                "type3": "Без кавычек",
            },
            "rules": [
                "Use marks to select the outer quotation marks. Keep the author's spelling, source and internal quotation marks. To link the source, supply both source and url.",
                "Use the author's real project, card and questionnaire IDs. Do not invent references or publish a survey.",
                "For video or external audio, supply a supported HTTPS URL. For VK, Rutube or audio use the player iframe's src. Local preview does not load external sites.",
                "Start each chart row with a label. Add one decimal string for each data column. For pie and donut charts use exactly one series of nonnegative values with a positive sum.",
                "Use a single GLB or FBX with embedded resources. An optional second file supplies a JPEG or PNG poster.",
                "Store all files directly in assets/originals. Pass basenames in files. Register and validate them before saving.",
            ],
            "stable_local_id": "id",
            "units": "UTF-16",
            "html": model.HTML,
            "max_transfer_bytes": media.MAX_TRANSFER,
            "max_image_bytes": media.MAX_TRANSFER,
            "max_model_poster_bytes": 10 * MIB,
            "max_audio_or_model_bytes": MAX_FILE,
            "long_side": 5262,
            "short_side": 3720,
            "min_ratio": 0.6,
            "cover": appearance.COVER,
            "background": appearance.BACKGROUND,
        }

    @expose
    def get_blocks(
        library_id: str, project_id: str, ids: list[str] | None = None, version: Version | None = None
    ) -> list[dict[str, object]]:
        """Read blocks in presentation order. To read a selection, pass its IDs. Media files stay on disk."""
        blocks = studio.get(library_id, project_id, version)["blocks"]
        return blocks if ids is None else [b for b in blocks if b["id"] in ids]

    @expose
    def update_blocks(
        library_id: str,
        project_id: str,
        expected_revision: Revision,
        blocks: Annotated[list[Block], Field(max_length=100)],
        title: Title | None = None,
        base_revision: Revision | None = None,
    ) -> dict[str, object]:
        """Replace the entire ordered list, preserving IDs. Pass the original get_status base_revision for repeated edits in this task."""
        return summary(
            studio.update(
                library_id,
                project_id,
                expected_revision,
                blocks=clean_blocks(blocks),
                title=title,
                baseline=base_revision,
            )
        )

    @expose
    def list_assets(library_id: str, project_id: str) -> list[dict[str, object]]:
        """Compare file sizes and checksums for originals and optimized copies. Check which files need attention."""
        return studio.get(library_id, project_id)["validation"]["assets"]

    @expose
    def upload_cover(
        library_id: str,
        project_id: str,
        expected_revision: Revision,
        base_revision: Revision,
        name: str,
        image_base64: str | None = None,
        replace_existing: bool = False,
    ) -> dict[str, object]:
        """Attach a local 1140 × 1600 JPEG to the project. Give the filename in assets/originals or send raw JPEG as base64 from a file-capable client. Never paste media into chat. Only replace an existing cover with the author's consent. Use a new filename. No website request."""
        name = image_name(name)
        require(name.lower().endswith((".jpeg", ".jpg")), appearance.COVER_ERROR, "cover_format")
        assets = None
        if image_base64 is not None:
            limit = media.MAX_TRANSFER
            require(
                len(image_base64) <= 4 * ((limit + 2) // 3),
                "Для загрузки через MCP нужен JPEG до 16 МиБ.",
                "weight",
            )
            try:
                data = base64.b64decode(image_base64, validate=True)
            except (ValueError, binascii.Error):
                raise Problem(
                    "Не удалось прочитать обложку. Передайте JPEG в base64 без префикса.", "cover_format"
                ) from None
            require(len(data) <= limit, "Для загрузки через MCP нужен JPEG до 16 МиБ.", "weight")
            assets = {name: data}
        return summary(
            studio.update(
                library_id,
                project_id,
                expected_revision,
                baseline=base_revision,
                cover=name,
                assets=assets,
                replace_cover=replace_existing,
            )
        )

    @expose
    def preview_cover(library_id: str, project_id: str, version: Version | None = None):
        """Inspect the cover and a small JPEG preview. No browser required."""
        doc = studio.get(library_id, project_id, version)
        cover = doc["validation"]["cover"]
        require(cover and cover["valid"], "Добавьте обложку в формате JPEG 1140 × 1600.", "missing_cover")
        data, _ = studio.file(library_id, project_id, cover["name"], version, revision=doc["revision"])
        image = base64.b64encode(appearance.thumbnail(data)).decode("ascii")
        return [
            TextContent(
                type="text", text=json.dumps({**cover, "revision": doc["revision"]}, ensure_ascii=False)
            ),
            ImageContent(type="image", data=image, mimeType="image/jpeg"),
        ]

    @expose
    def set_background(
        library_id: str,
        project_id: str,
        expected_revision: Revision,
        base_revision: Revision,
        background: Color,
    ) -> dict[str, object]:
        """Set the presentation background (#RRGGBB). The phone view shows white and keeps this color for larger screens."""
        return summary(
            studio.update(
                library_id, project_id, expected_revision, background=background, baseline=base_revision
            )
        )

    @expose
    def register_assets(
        library_id: str, project_id: str, expected_revision: Revision, names: list[str]
    ) -> dict[str, object]:
        """Register flat filenames after copying them into assets/originals. Re-read get_status after direct edits."""
        require(names, "Укажите имена файлов")
        return summary(studio.update(library_id, project_id, expected_revision, added=names))

    @expose
    def optimize_assets(
        library_id: str, project_id: str, expected_revision: Revision, names: list[str]
    ) -> dict[str, object]:
        """Prepare image copies in assets/optimized. Validate audio and 3D files in place. Keep originals intact."""
        require(names, "Укажите имена файлов")
        return summary(studio.update(library_id, project_id, expected_revision, optimize=names))

    @expose
    def validate_project(library_id: str, project_id: str) -> dict[str, object]:
        """Validate the blocks and check that all media files are current. Block indexes start at zero."""
        doc = studio.get(library_id, project_id)
        return {**doc["validation"], "revision": doc["revision"]}

    @expose
    def get_preview(library_id: str, project_id: str, version: Version | None = None) -> dict[str, object]:
        """Check the outline and validation results. See where to open the preview in Pereplet."""
        doc = studio.get(library_id, project_id, version)
        return dict(
            title=doc["meta"]["title"],
            background=doc["meta"].get("background"),
            cover=doc["validation"]["cover"],
            validation=doc["validation"],
            version=version,
            blocks=[dict(id=b["id"], type=b.get("type"), anchor=b.get("anchor")) for b in doc["blocks"]],
            manual="Pereplet → Библиотека → " + doc["meta"]["title"],
            browser=browser.available(),
            browser_mode=settings.worker,
        )

    @expose
    def get_status(library_id: str, project_id: str) -> dict[str, object]:
        """Check the working files, HEAD and Git index. Keep the first revision as base_revision until you save."""
        return studio.status(library_id, project_id)

    @expose
    def save_version(
        library_id: str,
        project_id: str,
        expected_revision: Revision,
        base_revision: Revision,
        paths: list[str],
        title: str,
    ) -> dict[str, object]:
        """Save exactly the task's files in one validated local commit. Never include pre-existing changes."""
        return studio.save(library_id, project_id, expected_revision, paths, title, baseline=base_revision)

    @expose
    def list_versions(library_id: str, project_id: str) -> list[dict[str, object]]:
        """List versions, newest first. Verify the SHA after saving."""
        return studio.versions(library_id, project_id)

    @expose
    def compare_versions(
        library_id: str, project_id: str, before: Version, after: Version | None = None
    ) -> dict[str, object]:
        """Compare stable blocks, moves, text and media. Omit after to see working changes."""
        return studio.compare(library_id, project_id, before, after)

    if settings.worker:
        browser.register(expose)
    return server
