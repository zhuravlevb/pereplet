from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field


class Payload(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Social(Payload):
    network: Literal["telegram", "vk", "max", "youtube", "tiktok", "pinterest", "other"]
    url: str
    text: str | None = None


class Block(Payload):
    type: Literal[
        "text",
        "medium",
        "heading",
        "quote",
        "image",
        "pair",
        "slider",
        "audio",
        "video",
        "projects",
        "infographic",
        "card",
        "products",
        "link",
        "dual_greeting",
        "questionnaire",
        "socials",
        "model",
    ]
    id: str | None = None
    text: str | None = None
    format: Literal["html"] | None = None
    files: list[str] | None = None
    anchor: str | None = None
    caption: str | None = None
    color: str | None = None
    author: str | None = None
    source: str | None = None
    marks: Literal["type1", "type2", "type3"] | None = None
    url: str | None = None
    project_ids: list[str] | None = None
    card_ids: list[str] | None = None
    questionnaire_id: str | None = None
    layout: Literal["wide", "compact"] | None = None
    links: list[Social] | None = None
    chart_type: Literal["line", "bar", "pie", "donut", "scatter"] | None = None
    columns: list[str] | None = None
    rows: list[list[str]] | None = None
    colors: list[str] | None = None
    legend: Literal["top", "bottom", "left", "right"] | None = None


def clean_blocks(blocks):
    return [b.model_dump(exclude_none=True) for b in blocks] if blocks is not None else None


Title = Annotated[str, Field(min_length=1, max_length=150)]
Revision = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
Version = Annotated[str, Field(pattern=r"^[a-f0-9]{40}$")]
Color = Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")]


class Create(Payload):
    title: Title
    blocks: list[Block] | None = None
    references: list[str] | None = None
    background: Color | None = None
    cover: str | None = None


class Expected(Payload):
    revision: Revision


class Export(Expected):
    include_history: bool = True


class Change(Expected):
    title: Title | None = None
    blocks: list[Block] | None = None
    references: list[str] | None = None
    message: str | None = Field(default=None, min_length=1, max_length=180)
    background: Color | Literal[""] | None = None
    cover: str | None = None
    replace_cover: bool = False


class Save(Expected):
    title: str
    paths: list[str]


class Copy(Expected):
    title: Title
    destination: str | None = None


class Optimize(Expected):
    names: list[str]


class Restore(Expected):
    version: Version


class Receipt(Payload):
    library: str
    project: str
    head: Version | None
    target: str
    kind: Literal["push", "pull", "sync"]
    version: int = Field(ge=0)
    state: Literal["running", "paused", "unknown", "done", "stopped"]
    event: dict
    body: dict
    common: dict | None = None
