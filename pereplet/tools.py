"""Local-only MCP surface. No access to editor sessions, jobs, links or remote operations."""

from __future__ import annotations

import functools
from typing import Annotated

import anyio
from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from pydantic import Field

from . import model
from .config import Settings
from .contracts import Block, Revision, Title, Version, clean_blocks
from .paths import Problem, require
from .projects import Studio


def summary(doc):
    return {k: v for k, v in doc.items() if k != "blocks"}


def create_mcp(studio: Studio, settings: Settings, browser):
    server = FastMCP(
        "Pereplet",
        instructions="Work locally. Call get_status before editing, validate_project, then save_version with exact paths. The user controls all HSE Design actions in the extension.",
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
        """Local functions, visual checks and the exact boundary of this client."""
        return dict(
            version="0.1.0",
            schema=1,
            media=["png", "jpg", "jpeg", "gif"],
            history="git",
            browser=browser.available(),
            browser_mode=settings.worker,
            site_operations=False,
            local_only=True,
        )

    @expose
    def list_libraries() -> list[dict[str, object]]:
        """Registered folders and host-visible paths. Offline libraries remain listed."""
        return studio.list_libraries()

    @expose
    def list_projects(library_id: str | None = None) -> list[dict[str, object]]:
        """Find presentations. Always use both library_id and project_id."""
        return studio.projects(library_id)

    @expose
    def create_project(
        library_id: str, title: Title, references: list[str] | None = None
    ) -> dict[str, object]:
        """Create a blank independent folder. Optional user-provided http(s) links are recorded, not fetched."""
        return summary(studio.create(library_id, title, references=references))

    @expose
    def get_project(library_id: str, project_id: str, version: Version | None = None) -> dict[str, object]:
        """Metadata, host path, asset checks and version. Read exact content with get_blocks."""
        return summary(studio.get(library_id, project_id, version))

    @expose
    def get_block_schema() -> dict[str, object]:
        """HSE v1. Keep the extra local block id on existing blocks. New IDs are assigned automatically."""
        return {
            "schema": model.SCHEMA,
            "stable_local_id": "id",
            "units": "UTF-16",
            "max_transfer_bytes": 16 * 1024**2,
            "long_side": 5262,
            "short_side": 3720,
            "min_ratio": 0.6,
        }

    @expose
    def get_blocks(
        library_id: str, project_id: str, ids: list[str] | None = None, version: Version | None = None
    ) -> list[dict[str, object]]:
        """Read all or specific stable IDs in presentation order, without image bytes."""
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
        """Original and optimized bytes, fingerprints and problems. No binary data."""
        return studio.get(library_id, project_id)["validation"]["assets"]

    @expose
    def register_assets(
        library_id: str, project_id: str, expected_revision: Revision, names: list[str]
    ) -> dict[str, object]:
        """Register flat filenames after copying them into assets/originals. Re-read get_status after direct edits."""
        require(names, "Укажите имена изображений")
        return summary(studio.update(library_id, project_id, expected_revision, added=names))

    @expose
    def optimize_assets(
        library_id: str, project_id: str, expected_revision: Revision, names: list[str]
    ) -> dict[str, object]:
        """Create verified copies in assets/optimized. Never modify originals."""
        require(names, "Укажите имена изображений")
        return summary(studio.update(library_id, project_id, expected_revision, optimize=names))

    @expose
    def validate_project(library_id: str, project_id: str) -> dict[str, object]:
        """Structural validation including asset freshness. Block indexes start at zero."""
        doc = studio.get(library_id, project_id)
        return {**doc["validation"], "revision": doc["revision"]}

    @expose
    def get_preview(library_id: str, project_id: str, version: Version | None = None) -> dict[str, object]:
        """Preview outline, validation and a manual way to open the same rendering in Pereplet."""
        doc = studio.get(library_id, project_id, version)
        return dict(
            title=doc["meta"]["title"],
            validation=doc["validation"],
            version=version,
            blocks=[dict(id=b["id"], type=b.get("type"), anchor=b.get("anchor")) for b in doc["blocks"]],
            manual="Pereplet → Библиотека → " + doc["meta"]["title"],
            browser=browser.available(),
            browser_mode=settings.worker,
        )

    @expose
    def get_status(library_id: str, project_id: str) -> dict[str, object]:
        """Checkpoint the tree, HEAD and index. Keep the FIRST revision as base_revision until saved."""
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
        """Linear history, newest first. Verify the SHA after saving."""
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
