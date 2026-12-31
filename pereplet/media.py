"""Image transport limits are those of the upstream extension, not platform quotas."""

from __future__ import annotations

import hashlib
import io
import warnings
from collections import OrderedDict
from pathlib import Path
from threading import Lock

from PIL import Image, ImageOps, ImageSequence

from . import binary
from .paths import MIB, Problem, as_json, asset_name, digest, from_json, image_name, require

MAX_TRANSFER = 16 * MIB
MAX_DECODED_PIXELS = 120_000_000
ORIGINAL = "assets/originals/"
COPY = "assets/optimized/"
CATALOG = "assets/catalog.json"
TYPES = {".png": "PNG", ".jpg": "JPEG", ".jpeg": "JPEG", ".gif": "GIF"}

# Keep only small, successful inspection results, never files, paths or names.
# The key is computed from the actual bytes, not the catalogue or an mtime.
_inspections = OrderedDict()
_inspection_lock = Lock()


def _inspect_once(kind, data, inspect):
    key = (kind, digest(data))
    with _inspection_lock:
        if key in _inspections:
            _inspections.move_to_end(key)
            return _inspections[key].copy()
    result = inspect()
    with _inspection_lock:
        _inspections[key] = result.copy()
        if len(_inspections) > 1024:
            _inspections.popitem(last=False)
    return result


def is_image(name: str):
    return Path(name).suffix.lower() in TYPES


def transport_file(name: str):
    return (COPY if is_image(name) else ORIGINAL) + name


def inspect_asset(name: str, data: bytes, *, transport: bool = True):
    asset_name(name)
    if is_image(name):
        return inspect_image(name, data, transport=transport)
    return _inspect_once(Path(name).suffix.lower(), data, lambda: binary.inspect(name, data))


def inspect_image(name: str, data: bytes, *, transport: bool = True):
    filename = image_name(name)
    if transport:
        require(len(data) <= MAX_TRANSFER, f"{name} · копия больше 16 МиБ", "weight")
    fmt = TYPES[Path(filename).suffix.lower()]
    return _inspect_once(fmt, data, lambda: _decode_image(name, data, fmt))


def _decode_image(name: str, data: bytes, fmt: str):
    try:
        with warnings.catch_warnings(), Image.open(io.BytesIO(data), formats=[fmt]) as im:
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            width, height = im.size
            require(
                max(im.size) <= 5262 and min(im.size) <= 3720,
                f"{name} · уменьшите длинную сторону до 5262 пикселей, короткую до 3720",
                "dimensions",
            )
            require(
                width / height >= 0.6, f"{name} · ширина должна быть не меньше 60% высоты", "dimensions"
            )
            loop = im.info.get("loop")
            frames, duration, transparency = 0, 0, False
            signature = hashlib.sha256()
            while True:
                require(
                    (frames + 1) * width * height <= MAX_DECODED_PIXELS and frames < 1500,
                    f"{name} · слишком много кадров для безопасной проверки",
                )
                im.load()
                require(im.size == (width, height), f"{name} · размер кадра изменился")
                if fmt == "GIF":
                    rgba = im.convert("RGBA")
                    transparency |= rgba.getextrema()[3][0] < 255
                    delay = int(im.info.get("duration", 0))
                    duration += delay
                    signature.update(delay.to_bytes(8, "big"))
                    signature.update(rgba.tobytes())
                frames += 1
                try:
                    im.seek(frames)
                except EOFError:
                    break
            require(fmt == "GIF" or frames == 1, f"{name} · для анимации нужен GIF")
            if fmt == "GIF":
                require(data.rstrip(b"\x00\n\r \t").endswith(b";"), f"{name} · GIF обрывается")
            return dict(
                width=width,
                height=height,
                mime=Image.MIME[fmt],
                frames=frames,
                duration_ms=duration,
                loop=loop,
                transparency=transparency,
                frame_hash=signature.hexdigest() if fmt == "GIF" else None,
            )
    except Problem:
        raise
    except (
        OSError,
        ValueError,
        TypeError,
        SyntaxError,
        EOFError,
        IndexError,
        OverflowError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
    ):
        raise Problem(f"{name} · файл повреждён или формат не совпадает с расширением", "image") from None


def compressed(name: str, data: bytes):
    before = inspect_image(name, data, transport=False)
    buffer = io.BytesIO()
    with Image.open(io.BytesIO(data)) as im:
        if im.format == "JPEG":
            frame = ImageOps.exif_transpose(im)
            frame.save(
                buffer,
                format="JPEG",
                quality=88,
                optimize=True,
                progressive=True,
                icc_profile=im.info.get("icc_profile"),
            )
        elif im.format == "PNG":
            ImageOps.exif_transpose(im).save(buffer, format="PNG", optimize=True)
        else:
            # Frame coalescing or a changed palette must never silently break an animation.
            disposal = [getattr(f, "disposal_method", 0) for f in ImageSequence.Iterator(im)]
            im.seek(0)
            im.save(
                buffer,
                format="GIF",
                save_all=True,
                optimize=True,
                disposal=disposal if len(disposal) > 1 else disposal[0],
            )
    copy = buffer.getvalue()
    after = inspect_image(name, copy)
    if before["mime"] == "image/gif":
        require(
            before == after, f"{name} · оптимизация изменила кадры, цикл, прозрачность или задержки", "gif"
        )
    return copy, after


def catalogue(files: dict[str, bytes]):
    raw = from_json(files.get(CATALOG, b"{}"), CATALOG)
    require(isinstance(raw, dict), "Не удалось прочитать каталог файлов")
    for name, row in raw.items():
        asset_name(name)
        require(
            isinstance(row, dict)
            and set(row) <= {"source", "copy", "received"}
            and isinstance(row.get("received", False), bool),
            "Не удалось прочитать каталог файлов",
        )
    return raw


def register(files: dict[str, bytes], names: list[str], optimize=True, received=False):
    catalog = catalogue(files)
    require(names and len(set(names)) == len(names), "Выберите разные файлы")
    for name in names:
        name = asset_name(name)
        data = files.get(ORIGINAL + name)
        require(data is not None, f"Скопируйте {name} в assets/originals", "missing_media")
        item = {"source": digest(data)}
        if received or catalog.get(name, {}).get("received"):
            item["received"] = True
        if not is_image(name):
            inspect_asset(name, data)
            item["copy"] = item["source"]
        elif optimize:
            copy, _ = compressed(name, data)
            files[COPY + name] = copy
            item["copy"] = digest(copy)
        else:
            inspect_image(name, data, transport=False)
            if catalog.get(name, {}).get("source") == item["source"] and "copy" in catalog[name]:
                item["copy"] = catalog[name]["copy"]
        catalog[name] = item
    files[CATALOG] = as_json(catalog)


def describe(files: dict[str, bytes], names: list[str]):
    catalog = catalogue(files)
    rows = []
    for name in dict.fromkeys(names):
        asset_name(name)
        data = files.get(ORIGINAL + name)
        copy = files.get(transport_file(name))
        saved = catalog.get(name, {})
        row = dict(
            name=name,
            original_bytes=len(data or b""),
            bytes=len(copy or b""),
            received=saved.get("received", False),
            source=digest(data) if data else None,
            copy=digest(copy) if copy else None,
        )
        try:
            require(data, f"{name} · нет файла в assets/originals", "missing_media")
            require(
                copy and row["source"] == saved.get("source") and row["copy"] == saved.get("copy"),
                f"{name} · подготовьте копию для переноса",
                "stale_media",
            )
            info = inspect_asset(name, copy)
            if info["mime"] == "image/gif":
                require(
                    info == inspect_image(name, data, transport=False),
                    f"{name} · анимация отличается",
                    "gif",
                )
            row.update(info)
        except Problem as ex:
            row.update(error=str(ex), code=ex.code)
        rows.append(row)
    return rows
