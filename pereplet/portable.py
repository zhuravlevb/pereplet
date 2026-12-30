"""Checked, independent Git ZIPs. Never run Git against an uploaded .git directory."""

from __future__ import annotations

import io
import re
import stat
import tempfile
import unicodedata
import zipfile
import zlib
from pathlib import Path

from . import media, model
from .history import MAIN, OID, History, check_files, no_secrets, object_id, validate_config
from .paths import (
    ATTRIBUTES,
    MAX_FILE,
    MIB,
    Problem,
    as_json,
    case_check,
    component,
    digest,
    from_json,
    project_dir,
    project_file,
    require,
    write_atomic,
)

MAX_ZIP = 512 * MIB
MAX_CONTENT = 768 * MIB
MAX_ENTRIES = 15000
MAX_COMMITS = 3000
LOOSE = re.compile(r"\.git/objects/([a-f0-9]{2})/([a-f0-9]{38})")
GIT_META = {".git/HEAD", ".git/config", ".git/refs/heads/main", ".git/index"}
PERSON = re.compile(rb"Pereplet <studio@pereplet\.local> \d{1,12} [+-]\d{4}")


def collect(hist: History):
    keys = hist.run("rev-list", "--objects", "--no-object-names", "HEAD")
    require(len(keys.splitlines()) <= MAX_ENTRIES, "Слишком много объектов для экспорта")
    info = hist.run("cat-file", "--batch-check", data=keys).splitlines()
    total = 0
    for line in info:
        fields = line.split()
        require(len(fields) == 3 and fields[1] in (b"commit", b"tree", b"blob"), "Недопустимый объект Git")
        size = int(fields[-1])
        total += size
        require(size <= MAX_FILE and total <= MAX_CONTENT, "История слишком велика для ZIP")
    reply = hist.run("cat-file", "--batch", data=keys)
    result, offset = {}, 0
    for line in info:
        oid, kind, size = line.decode().split()
        require(
            reply[offset : offset + len(line)] == line,
            "История изменилась, пока Pereplet читал файлы. Повторите экспорт.",
        )
        offset += len(line) + 1
        data = reply[offset : offset + int(size)]
        offset += int(size) + 1
        require(object_id(kind, data) == oid, "Git · неверная сумма объекта")
        result[oid] = (kind, data)
    return result


def verify(head, objects, files):
    seen, visited, commits = set(), set(), set()
    budget = 200000

    def get(key, expected):
        nonlocal budget
        budget -= 1
        require(
            budget >= 0 and key in objects and objects[key][0] == expected,
            "В истории не хватает объектов Git или она слишком велика для ZIP.",
        )
        seen.add(key)
        return objects[key][1]

    def tree(key, prefix, snapshot):
        data = get(key, "tree")
        pos, names = 0, set()
        while pos < len(data):
            end = data.index(b"\0", pos)
            kind, name = data[pos:end].decode().split(" ", 1)
            require(
                name and "/" not in name and name not in names and len(data) >= end + 21,
                "Повреждённое дерево Git",
            )
            names.add(name)
            oid = data[end + 1 : end + 21].hex()
            pos = end + 21
            path = prefix + name
            if kind == "40000":
                project_dir(path)
                tree(oid, path + "/", snapshot)
            else:
                require(
                    kind == "100644" and project_file(path) == path, "Небезопасный путь или режим в Git"
                )
                content = get(oid, "blob")
                if (path, oid) not in visited:
                    no_secrets(path, content)
                    visited.add((path, oid))
                snapshot[path] = content

    current = head
    while current:
        require(
            OID.fullmatch(current) and current not in commits and len(commits) < MAX_COMMITS,
            "Неверная или слишком длинная история",
        )
        commits.add(current)
        commit = get(current, "commit")
        header, message = commit.split(b"\n\n", 1)
        lines = header.splitlines()
        require(lines[0].startswith(b"tree ") and len(lines) in (3, 4), "Нужна линейная история Pereplet")
        require(
            lines[-2].startswith(b"author ")
            and lines[-1].startswith(b"committer ")
            and PERSON.fullmatch(lines[-2][7:])
            and PERSON.fullmatch(lines[-1][10:]),
            "Проверьте имя и почту в истории Git. Экспорт с историей поддерживает только локальную подпись Pereplet.",
        )
        require(len(message) <= 8192 and "\0" not in message.decode(), "Проверьте сообщение коммита")
        no_secrets("История", message)
        contents = {}
        tree(lines[0][5:].decode(), "", contents)
        check_files(contents)
        model.parse(contents)
        if current == head:
            require(
                contents == files, "Файлы расходятся с последним коммитом. Сохраните изменения.", "dirty"
            )
        if len(lines) == 4:
            require(
                lines[1].startswith(b"parent ") and OID.fullmatch(lines[1][7:].decode()),
                "Проверьте ссылку на предыдущий коммит.",
            )
            current = lines[1][7:].decode()
        else:
            current = None
    require(seen == set(objects), "В архиве есть недостижимые объекты Git")


def rebuild(folder, head, objects, files):
    # All bytes have been checked. Generate config and index here. Ignore uploaded
    # index and reflogs even when opening a local folder.
    h = History.init(folder)
    for name, data in files.items():
        write_atomic(folder / name, data)
    for key, (kind, data) in objects.items():
        raw = f"{kind} {len(data)}\0".encode() + data
        write_atomic(h.dot / "objects" / key[:2] / key[2:], zlib.compress(raw))
    write_atomic(h.dot / "refs/heads/main", (head + "\n").encode())
    h.run("fsck", "--strict", "--full", "--no-reflogs")
    h.run("read-tree", "HEAD")
    require(not h.snapshot().changed, "Не удалось восстановить историю")
    return h


def pack_current(files):
    """Share current working files only. Do not query or copy old Git objects."""
    check_files(files)
    model.enforce(files, blank=True)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as out:
        for path, content in sorted(files.items()):
            if path == ".gitattributes":
                continue
            no_secrets(path, content)
            method = zipfile.ZIP_STORED if len(content) >= 2 * MIB else zipfile.ZIP_DEFLATED
            out.writestr(zipfile.ZipInfo(path), content, compress_type=method)
        list(entries(out))
    require(buf.tell() <= MAX_ZIP, "Размер ZIP не должен превышать 512 МиБ.")
    return buf.getvalue()


def pack(hist, snap):
    objects = collect(hist)
    require(
        sum(len(value) for value in snap.files.values())
        + sum(len(item[1]) for item in objects.values())
        + 64 * len(objects)
        <= MAX_CONTENT,
        "После распаковки файлы и история займут больше 768 МиБ.",
    )
    verify(snap.head, objects, snap.files)
    buf = io.BytesIO()
    with tempfile.TemporaryDirectory() as temp:
        folder = Path(temp)
        rebuilt = rebuild(folder, snap.head, objects, snap.files)
        require(rebuilt.versions() == hist.versions(), "Версии в ZIP отличаются от исходных.")
        with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as out:
            for path in sorted(folder.rglob("*")):
                if path.is_file():
                    name = path.relative_to(folder).as_posix()
                    require(
                        name in GIT_META or LOOSE.fullmatch(name) or name in snap.files,
                        "Лишний файл в экспорте",
                    )
                    # Preserve round trips even for very compressible notes:
                    # a legitimately repetitive file can exceed the anti-bomb ratio.
                    method = (
                        zipfile.ZIP_STORED
                        if LOOSE.fullmatch(name) or path.stat().st_size >= 2 * MIB
                        else zipfile.ZIP_DEFLATED
                    )
                    out.write(path, name, compress_type=method)
            # Apply the same structure and size limits as the receiving machine.
            list(entries(out))
    require(buf.tell() <= MAX_ZIP, "Размер ZIP не должен превышать 512 МиБ.")
    return buf.getvalue()


def loose(name, raw, budget):
    inflater = zlib.decompressobj()
    decoded = inflater.decompress(raw, min(MAX_FILE + 64, budget) + 1)
    require(
        inflater.eof
        and not inflater.unused_data
        and not inflater.unconsumed_tail
        and len(decoded) <= budget,
        "Небезопасный объект Git",
    )
    header, data = decoded.split(b"\0", 1)
    kind, length = header.decode().split(" ")
    require(
        kind in ("blob", "tree", "commit") and str(len(data)) == length and object_id(kind, data) == name,
        "Контрольная сумма объекта Git не совпала. Проверьте архив.",
    )
    return kind, data


def desktop_metadata(entry):
    """Finder ZIPs can put resource forks next to the single outer folder."""
    filename = entry.rsplit("/", 1)[-1]
    return filename in (".DS_Store", "Thumbs.db") or (
        entry.startswith("__MACOSX/") and filename.startswith("._")
    )


def entries(archive):
    infos = archive.infolist()
    require(
        0 < len(infos) <= MAX_ENTRIES and sum(i.file_size for i in infos) <= MAX_CONTENT,
        "Проверьте размер ZIP",
    )
    names = [i.filename for i in infos if not i.is_dir() and not desktop_metadata(i.filename)]
    require(bool(names), "Пустой архив")
    first = names[0].split("/")[0]
    wrap = first + "/" if all(n.startswith(first + "/") for n in names) and first != ".git" else ""
    if wrap:
        component(first)
    seen = set()
    for info in infos:
        entry = info.filename
        require(
            entry == info.orig_filename
            and not entry.startswith("/")
            and "\\" not in entry
            and not set(entry.removesuffix("/").split("/")) & {"", ".", ".."}
            and len(entry) <= 1024
            and not (info.flag_bits & 1)
            and info.file_size <= MAX_FILE + MIB
            and info.compress_type in (zipfile.ZIP_DEFLATED, zipfile.ZIP_STORED)
            and stat.S_IFMT(info.external_attr >> 16) in (0, stat.S_IFREG, stat.S_IFDIR),
            "Небезопасная запись в ZIP",
            "unsafe_zip",
        )
        name = entry.removeprefix(wrap)
        if desktop_metadata(entry):
            continue
        require(name not in seen, "Повторяется путь в ZIP")
        seen.add(name)
        if info.is_dir():
            for piece in name.strip("/").split("/"):
                if piece not in ("", ".git"):
                    component(piece)
            continue
        require(
            info.file_size < 2 * MIB or info.file_size <= max(1, info.compress_size) * 500,
            "Файлы в ZIP сжаты слишком сильно. Создайте архив без сжатия.",
        )
        # A filesystem can return decomposed names for an unchanged Git tree.
        # Keep the raw names in "seen" so distinct aliases are still rejected.
        yield unicodedata.normalize("NFC", name), info
    case_check(seen)


def canonical_assets(blocks):
    """Canonicalize file references, never author text, captions or Git objects."""
    for block in blocks:
        if isinstance(block.get("files"), list):
            block["files"] = [media.asset_name(n) for n in block["files"]]
    return blocks


def complete_snapshot(files):
    """Supply Pereplet's generated files only for a new independent history."""
    files.setdefault(".gitattributes", ATTRIBUTES)
    if "blocks.json" in files:
        blocks = from_json(files["blocks.json"], "blocks.json")
        # Preserve author JSON byte for byte when all IDs are already present.
        with_ids = canonical_assets(model.with_ids(blocks))
        if with_ids != blocks:
            files["blocks.json"] = as_json(with_ids)
    check_files(files)
    meta = from_json(files["project.json"], "project.json")
    if isinstance(meta, dict) and "cover" in meta:
        name = media.image_name(meta["cover"])
        if name != meta["cover"]:
            files["project.json"] = as_json({**meta, "cover": name})
    model.parse(files)
    missing = []
    supplied = media.catalogue(files)
    case_check(supplied)
    catalog = {media.asset_name(key): value for key, value in supplied.items()}
    for path in files:
        if not path.startswith(media.ORIGINAL):
            continue
        name = path.removeprefix(media.ORIGINAL)
        if media.transport_file(name) not in files or (not media.is_image(name) and name not in catalog):
            missing.append(name)
        elif name not in catalog:
            # Never attest an arbitrary, unverified derivative as a verified copy.
            copy = files[media.COPY + name]
            require(
                copy == files[path] or copy == media.compressed(name, files[path])[0],
                f"{name} · без каталога нельзя проверить копию. Оставьте в ZIP оригинал.",
                "stale_media",
            )
            media.inspect_image(name, copy)
            catalog[name] = dict(source=digest(files[path]), copy=digest(copy))
    if catalog and catalog != supplied:
        files[media.CATALOG] = as_json(catalog)
    if missing:
        media.register(files, missing)


def load(archive, folder, *, preserve_history=True):
    files, meta, objects = {}, {}, {}
    has_git = any(".git" in i.filename.split("/") for i in archive.infolist())
    total = 0
    for name, info in entries(archive):
        if not preserve_history and name.startswith(".git/"):
            # Deliberate working-copy import. Never extract, read or run this Git.
            continue
        match = LOOSE.fullmatch(name)
        if match:
            oid = "".join(match.groups())
            objects[oid] = loose(oid, archive.read(info), MAX_CONTENT - total)
            total += len(objects[oid][1])
        elif name in GIT_META:
            require(
                info.file_size < (16 * MIB if name.endswith("/index") else 4096), "Повреждены данные Git"
            )
            meta[name] = archive.read(info)
        elif name in (".git/logs/HEAD", ".git/logs/refs/heads/main", ".git/COMMIT_EDITMSG"):
            continue
        else:
            require(
                not name.startswith(".git/"),
                "ZIP содержит посторонние настройки или файлы Git",
                "unsafe_git",
            )
            if "/" not in name and name not in ("project.json", "blocks.json", ".gitattributes"):
                component(name)
            else:
                require(project_file(name) == name, "Проверьте имена файлов в ZIP")
            total += info.file_size
            files[name] = archive.read(info)
        require(total <= MAX_CONTENT, "Слишком много данных для распаковки")
    if has_git and preserve_history:
        require(
            meta.get(".git/HEAD") == MAIN and ".git/refs/heads/main" in meta and ".git/config" in meta,
            "История неполная. Выберите полный ZIP или начните новую историю.",
            "incomplete_history",
        )
        validate_config(meta[".git/config"])
        head = meta[".git/refs/heads/main"].decode().strip()
        require(OID.fullmatch(head), "Неверная ссылка Git")
        verify(head, objects, files)
        rebuild(folder, head, objects, files)
        return "preserved"
    if "project.json" not in files or "blocks.json" not in files:
        docs = [k for k in files if k.endswith(".hse.json") or k == "project.json"]
        require(len(docs) == 1, "Нужна папка Pereplet или один файл .hse.json с материалами")
        source = files.pop(docs[0])
        doc = from_json(source, docs[0])
        require(
            isinstance(doc, dict)
            and set(doc) == {"title", "version", "blocks"}
            and doc["version"] == 1
            and isinstance(doc["blocks"], list)
            and all(isinstance(b, dict) and "id" not in b for b in doc["blocks"]),
            "Проверьте формат HSE v1",
        )
        work = model.materialize(doc["title"], canonical_assets(doc["blocks"]))
        work["sources/" + docs[0]] = source
        for key, contents in files.items():
            work[media.ORIGINAL + media.asset_name(key)] = contents
        if files:
            media.register(work, list(files))
        files = work
    else:
        complete_snapshot(files)
    check_files(files)
    model.enforce(files, blank=True)
    for path, contents in files.items():
        no_secrets(path, contents)
        write_atomic(folder / path, contents)
    h = History.init(folder)
    snap = h.snapshot()
    h.commit(snap, snap.changed, "Импорт презентации")
    return "restarted" if has_git else "created"


def unpack(data: bytes, folder: Path, *, preserve_history=True):
    require(len(data) <= MAX_ZIP, "Слишком большой архив")
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            return load(archive, folder, preserve_history=preserve_history)
    except (
        ValueError,
        KeyError,
        IndexError,
        UnicodeError,
        zipfile.BadZipFile,
        zlib.error,
        NotImplementedError,
        EOFError,
    ):
        raise Problem("Не удалось проверить содержимое ZIP", "unsafe_zip") from None
