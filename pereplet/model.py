"""Validate the interchange format and the stable IDs in local projects."""

from __future__ import annotations

import difflib
import json
import re
import uuid
from urllib.parse import urlsplit

from jsonschema import Draft202012Validator

from . import appearance, media
from .paths import (
    ATTRIBUTES,
    MIB,
    ROOT,
    Problem,
    as_json,
    asset_name,
    digest,
    from_json,
    image_name,
    require,
)

SCHEMA = json.loads((ROOT / "skills/pereplet/references/project.schema.json").read_text())
VARIANTS = SCHEMA["properties"]["blocks"]["items"]["oneOf"]
STYLES = {p["properties"]["type"]["const"]: p["x-hse-style"] for p in VARIANTS}
BLOCKS = {
    p["properties"]["type"]["const"]
    + (
        "_html"
        if "format" in p["properties"]
        else "_url"
        if p["properties"]["type"]["const"] == "audio" and "url" in p["properties"]
        else ""
    ): Draft202012Validator(p)
    for p in VARIANTS
}
SINGLE = {"model": "3D-модель", "socials": "Соцсети"}
FIELD_LIMITS = {"title": 150, "anchor": 60, "caption": 200}
TAG = re.compile(
    r"""(</?(?:h3|b|strong|em|i)>|<br>|</(?:a|span)>|<span style=" *(?:font-weight *: *[1-9]00|background(?:-color)? *: *#[a-fA-F0-9]{6}) *;? *">|<a href="https://[^\s\x00-\x1f\x7f<>"'\\]+?"(?: target="_blank" rel="(?:noopener noreferrer|noreferrer noopener)")?>)"""
)
HTML = {
    "type": "text",
    "format": "html",
    "limit_including_tags": 2400,
    "examples": [
        '<span style="font-weight: 800">Жирный текст</span>',
        "<em>Наклонный текст</em>",
        '<span style="background: #EADF00">Выделенный текст</span>',
        "<h3>Заголовок</h3>",
        '<a href="https://example.org" target="_blank" rel="noopener noreferrer">Ссылка</a>',
    ],
    "rules": (
        "Use literal Unicode and <br>. Close every nonempty pair. Keep h3 at the top level. "
        "Also supports b, strong and i. Use one style per span, either font-weight (100 to 900 in steps "
        "of 100) or background (#RRGGBB). Use absolute HTTPS links without credentials. "
        "The extension typesets visible text only. Keep URLs, markup and author files intact."
    ),
}
BLOCK_ID = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,89}")


def fresh_id():
    return uuid.uuid4().hex[:16]


def plain(text, limit, field: str, rich=False):
    require(isinstance(text, str) and text.strip(), f"{field} · заполните поле", "empty")
    require(len(text.encode("utf-16-le")) // 2 <= limit, f"{field} · до {limit} знаков", "length")
    require(
        not re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", text) and (rich or not re.search("[<>]", text)),
        f"{field} · недопустимые символы",
        "text",
    )
    return text


def safe_link(href: str):
    if not isinstance(href, str) or not re.match(r"https://[^/?#@\s]+(?:[/?#]|$)", href):
        return False
    if re.search(r"""[\s\x00-\x1f\x7f<>"'\\]|&(?:#|[A-Za-z][A-Za-z0-9]*;)""", href):
        return False
    try:
        url = urlsplit(href)
        if url.port is not None and not 0 < url.port <= 65535:
            return False
        return bool(url.hostname and not url.username and not url.password)
    except ValueError:
        return False


def markup(text: str):
    visible, stack = "", []
    message = "Проверьте парные теги HTML, стиль span и адрес HTTPS в ссылке"
    for i, part in enumerate(TAG.split(text)):
        if not i % 2:
            require(not re.search(r"[<>]|&(?:#|[A-Za-z][A-Za-z0-9]*;)", part), message)
            visible += part
        elif part == "<br>":
            visible += "\n"
        elif part.startswith("</"):
            require(stack, message)
            tag, start = stack.pop()
            require(tag == part[2:-1] and visible[start:].strip(), message)
            if tag == "h3":
                visible += "\n"
        else:
            tag = part[1:-1].split(" ", 1)[0]
            if tag == "a":
                require(safe_link(part.split('"')[1]), "Проверьте ссылку HTTPS")
            require((tag != "h3" or not stack) and tag not in [t for t, _ in stack], message)
            stack.append((tag, len(visible)))
    require(not stack and visible.strip(), message)


def check_fields(value, spec, field):
    """Schema measures code points. Browser inputs use UTF-16 code units."""
    if isinstance(value, str):
        if field == "url":
            require(safe_link(value), "Введите полный адрес HTTPS без логина и пароля", "url")
        if "maxLength" in spec:
            plain(value, spec["maxLength"], field, "description" in spec and field == "text")
    elif isinstance(value, dict):
        for key, item in value.items():
            check_fields(item, spec["properties"][key], key)
    elif isinstance(value, list):
        prefix = spec.get("prefixItems", [])
        for i, item in enumerate(value):
            check_fields(item, prefix[i] if i < len(prefix) else spec["items"], field)


def chart(block):
    count = len(block["columns"])
    require(all(len(row) == count for row in block["rows"]), "Заполните все ячейки таблицы", "chart")
    if block["chart_type"] in ("pie", "donut"):
        require(count == 2, "Для круговой диаграммы нужны подписи и один столбец значений", "chart")
        values = [float(row[1].replace(",", ".")) for row in block["rows"]]
        require(
            min(values) >= 0 and max(values) > 0,
            "Введите числа от нуля. Хотя бы одна доля должна быть больше нуля.",
            "chart",
        )


def validate_block(block: dict, anchors: set):
    kind = block.get("type")
    require(
        isinstance(kind, str) and kind in STYLES,
        "Неподдерживаемый тип блока",
        "unsupported",
    )
    rich = block.get("format") == "html"
    if kind in ("heading", "medium", "text", "quote"):
        plain(block.get("text"), 2400 if kind == "text" else 800, "Текст", rich)
        if rich:
            markup(block["text"])
    if "files" in block:
        files = block.get("files")
        require(isinstance(files, list) and all(isinstance(n, str) for n in files), "Укажите имена файлов")
        for name in files:
            require(name == asset_name(name), "Имя файла должно быть в NFC")
    for field in ("anchor", "caption"):
        if field in block:
            plain(block[field], FIELD_LIMITS[field], "Пункт меню" if field == "anchor" else "Подпись")
    variant = "_html" if rich else "_url" if kind == "audio" and "url" in block else ""
    validator = BLOCKS.get(kind + variant)
    require(validator, "Для этого блока разметка HTML недоступна", "schema")
    issue = next(validator.iter_errors(block), None)
    if issue is not None:
        key = ".".join(map(str, issue.path))
        if key == "url" and kind in ("audio", "video"):
            raise Problem("Укажите ссылку на поддерживаемый проигрыватель", "player")
        if not key:
            key = next((name for name in validator.schema["required"] if name not in block), kind)
        raise Problem(f"Проверьте поле «{key}» в блоке {kind}", "schema")
    check_fields(block, validator.schema, "")
    if kind == "infographic":
        chart(block)
    if kind == "projects":
        require(
            len(set(x.lower() for x in block["project_ids"])) == len(block["project_ids"]),
            "Уберите повторный ID проекта.",
            "schema",
        )
    if "anchor" in block:
        key = " ".join(block["anchor"].lower().split())
        require(key not in anchors, "Пункт меню повторяется", "anchor")
        anchors.add(key)


def with_ids(blocks: list):
    require(isinstance(blocks, list) and all(isinstance(b, dict) for b in blocks), "Нужен список блоков")
    return [{**b, "id": b["id"] if "id" in b else fresh_id()} for b in blocks]


def parse(files: dict[str, bytes]):
    require(
        "project.json" in files and "blocks.json" in files,
        "Нет project.json или blocks.json",
        "missing_json",
    )
    meta = from_json(files["project.json"], "project.json")
    blocks = from_json(files["blocks.json"], "blocks.json")
    require(
        isinstance(meta, dict)
        and meta.get("version") == 1
        and set(meta) <= {"version", "title", "cover", "background", "references"},
        "Проверьте поля project.json",
    )
    require(isinstance(meta.get("title"), str), "Нужно название")
    if "cover" in meta:
        require(image_name(meta["cover"]) == meta["cover"], "Проверьте имя обложки", "path")
    if "background" in meta:
        appearance.color(meta["background"])
    refs = meta.get("references", [])
    require(isinstance(refs, list) and len(refs) <= 100, "Перечислите источники в массиве references.")
    for ref in refs:
        require(isinstance(ref, str) and 0 < len(ref) < 2048, "Проверьте источник")
        try:
            u = urlsplit(ref)
            require(
                u.scheme in {"http", "https"} and u.hostname and not u.username and not u.password,
                "Укажите адрес HTTP или HTTPS без логина и пароля.",
            )
        except ValueError:
            raise Problem("Проверьте адрес источника") from None
    require(isinstance(blocks, list) and all(isinstance(b, dict) for b in blocks), "Проверьте blocks.json")
    seen = set()
    for block in blocks:
        bid = block.get("id")
        require(
            isinstance(bid, str) and BLOCK_ID.fullmatch(bid) and bid not in seen,
            "Каждому блоку нужен уникальный id",
        )
        seen.add(bid)
    return meta, blocks


def materialize(title: str, blocks: list, references=None, cover=None, background=None):
    meta = {"version": 1, "title": title}
    if references:
        meta["references"] = references
    if cover:
        meta["cover"] = image_name(cover)
    if background is not None:
        meta["background"] = appearance.color(background)
    return {
        "project.json": as_json(meta),
        "blocks.json": as_json(with_ids(blocks)),
        ".gitattributes": ATTRIBUTES,
    }


def legacy(files: dict[str, bytes]):
    meta, blocks = parse(files)
    return dict(
        title=meta["title"], version=1, blocks=[{k: v for k, v in b.items() if k != "id"} for b in blocks]
    )


def validate(files: dict[str, bytes], *, include_unused=False):
    meta, blocks = parse(files)
    issues, anchors, refs = [], set(), {}
    try:
        plain(meta["title"], 150, "Название")
        require(0 < len(blocks) <= 100, "Для переноса нужно от 1 до 100 блоков", "count")
        require(len(as_json(legacy(files))) <= MIB, "JSON проекта больше 1 МиБ")
    except Problem as ex:
        issues.append(dict(message=str(ex), code=ex.code))
    singles = set()
    for i, b in enumerate(blocks):
        try:
            validate_block({k: v for k, v in b.items() if k != "id"}, anchors)
            if b["type"] in SINGLE:
                require(
                    b["type"] not in singles,
                    f"Блок «{SINGLE[b['type']]}» можно добавить только один раз",
                    "single",
                )
                singles.add(b["type"])
            for name in b.get("files", []):
                refs.setdefault(name, []).append(i)
        except Problem as ex:
            issues.append(dict(block=i, message=str(ex), code=ex.code))
    names = list(refs)
    if "cover" in meta:
        names.append(meta["cover"])
    if include_unused:
        names += sorted(n[len(media.ORIGINAL) :] for n in files if n.startswith(media.ORIGINAL))
    assets = media.describe(files, names)
    cover = None
    total = source_total = 0
    for item in assets:
        positions = refs.get(item["name"], [])
        item["is_cover"] = item["name"] == meta.get("cover")
        item["uses"] = len(positions) + int(item["is_cover"])
        if item["is_cover"]:
            cover = appearance.inspect_cover(files, item["name"], item)
            if not cover["valid"]:
                issues.append(dict(field="cover", message=cover["error"], code=cover["code"]))
        if "error" in item:
            issues.extend(
                dict(block=i, message=item["error"], code=item["code"]) for i in sorted(set(positions))
            )
        elif item["bytes"] > 10 * MIB and media.is_image(item["name"]):
            issues.extend(
                dict(block=i, message="Превью 3D-модели должно весить до 10 МиБ", code="weight")
                for i in set(positions)
                if blocks[i]["type"] == "model"
            )
        total += item["bytes"] * len(positions)
        source_total += item["original_bytes"] * len(positions)
    return dict(
        valid=not issues,
        issues=issues,
        assets=assets,
        bytes=total,
        original_bytes=source_total,
        uploads=sum(map(len, refs.values())),
        cover=cover,
        background=meta.get("background"),
        blocks=len(blocks),
        visual_checked=False,
    )


def enforce(files: dict[str, bytes], *, blank=False, allow_unoptimized=False):
    result = validate(files)
    for issue in result["issues"]:
        if blank and not result["blocks"] and issue["code"] == "count":
            continue
        if allow_unoptimized and issue["code"] in ("missing_media", "stale_media"):
            continue
        prefix = f"Блок {issue['block'] + 1} · " if "block" in issue else ""
        raise Problem(prefix + issue["message"], issue["code"])
    return result


def compare(left: dict[str, bytes], right: dict[str, bytes]):
    a, ab = parse(left)
    b, bb = parse(right)
    old = {x["id"]: x for x in ab}
    new = {x["id"]: x for x in bb}
    before, after = list(old), list(new)
    matcher = difflib.SequenceMatcher(a=before, b=after, autojunk=False)
    stable = {before[i] for start, _, n in matcher.get_matching_blocks() for i in range(start, start + n)}

    def file_ids(files, block):
        return [
            (
                name,
                digest(files.get(media.ORIGINAL + name, b"")),
                digest(files.get(media.transport_file(name), b"")),
            )
            for name in block.get("files", [])
        ]

    changes = []
    for bid in after + [i for i in before if i not in new]:
        x, y = old.get(bid), new.get(bid)
        flags = []
        if not x:
            flags.append("added")
        elif not y:
            flags.append("removed")
        else:
            if x != y:
                flags.append("edited")
            if bid not in stable:
                flags.append("moved")
            if file_ids(left, x) != file_ids(right, y):
                flags.append("media")
        if flags:
            changes.append(
                dict(
                    id=bid,
                    flags=flags,
                    before=x,
                    after=y,
                    old_index=before.index(bid) if x else None,
                    new_index=after.index(bid) if y else None,
                )
            )
    old_style, new_style = appearance.snapshot(left, a), appearance.snapshot(right, b)
    return dict(
        appearance={"before": old_style, "after": new_style} if old_style != new_style else None,
        before=a["title"],
        after=b["title"],
        changes=changes,
        paths=sorted(k for k in left.keys() | right.keys() if left.get(k) != right.get(k)),
    )
