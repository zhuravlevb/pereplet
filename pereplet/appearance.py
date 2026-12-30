"""Project-level appearance, separate from the HSE v1 block interchange format."""

from __future__ import annotations

import io
import re
from pathlib import Path

from PIL import Image, ImageOps

from . import media
from .paths import Problem, digest, image_name, require

SIZE = (1140, 1600)
COVER = {
    "width": SIZE[0],
    "height": SIZE[1],
    "format": "JPEG",
    "mime": "image/jpeg",
    "folder": media.ORIGINAL,
    "extensions": [".jpg", ".jpeg"],
    "on_create": "Use the author's cover. Otherwise design a cover for this project and attach it before saving.",
    "assignment": "upload_cover",
    "creator": "author_or_agent",
    "max_inline_bytes": media.MAX_TRANSFER,
    "preview": "preview_cover",
}
BACKGROUND = {
    "format": "#RRGGBB",
    "default": "#ffffff",
    "scope": "presentation",
    "tool": "set_background",
    "phone": {"display": "#ffffff", "preserve_saved_color": True, "max_width": 743},
}
COVER_ERROR = "Для обложки нужен JPEG шириной 1140 и высотой 1600 пикселей."


def color(value: str):
    require(
        isinstance(value, str) and re.fullmatch(r"#[a-fA-F0-9]{6}", value),
        "Укажите цвет в формате #RRGGBB, например #172239.",
        "background",
    )
    return value.lower()


def jpeg(name: str, data: bytes, *, transport: bool):
    require(Path(image_name(name)).suffix.lower() in COVER["extensions"], COVER_ERROR, "cover_format")
    require(data.startswith(b"\xff\xd8\xff"), COVER_ERROR, "cover_format")
    try:
        # EXIF may rotate a file with the right raw dimensions onto its side.
        with Image.open(io.BytesIO(data), formats=["JPEG"]) as im:
            require(im.size == SIZE and im.getexif().get(274, 1) in (1, 2, 3, 4), COVER_ERROR, "cover_size")
        media.inspect_image(name, data, transport=transport)
    except Problem:
        raise
    except (OSError, ValueError, TypeError, SyntaxError, Image.DecompressionBombError):
        raise Problem("Не удалось открыть JPEG обложки. Проверьте файл.", "cover_format") from None


def inspect_cover(files: dict[str, bytes], name: str, asset: dict):
    item = dict(
        name=name,
        original_bytes=asset["original_bytes"],
        bytes=asset["bytes"],
        source=asset["source"],
        copy=asset["copy"],
    )
    try:
        source = files.get(media.ORIGINAL + name)
        require(source, f"В папке оригиналов нет обложки {name}.", "missing_cover")
        jpeg(name, source, transport=False)
        require(not asset.get("error"), asset.get("error"), asset.get("code", "stale_media"))
        jpeg(name, files[media.COPY + name], transport=True)
        item.update(width=SIZE[0], height=SIZE[1], mime="image/jpeg", valid=True)
    except Problem as ex:
        item.update(valid=False, error=str(ex), code=ex.code)
    return item


def snapshot(files, meta):
    cover = meta.get("cover")
    return {
        "background": meta.get("background"),
        "cover": cover,
        "cover_source": digest(files.get(media.ORIGINAL + cover, b"")) if cover else None,
        "cover_copy": digest(files.get(media.COPY + cover, b"")) if cover else None,
    }


def thumbnail(data: bytes):
    with Image.open(io.BytesIO(data), formats=["JPEG"]) as im:
        preview = ImageOps.exif_transpose(im).convert("RGB")
        preview.thumbnail((456, 640), Image.Resampling.LANCZOS)
        out = io.BytesIO()
        preview.save(out, format="JPEG", quality=90)
        return out.getvalue()
