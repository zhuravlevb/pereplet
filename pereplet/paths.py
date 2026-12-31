"""Portable project paths. Files in a library are inputs, never configuration."""

from __future__ import annotations

import hashlib
import json
import os
import re
import stat
import tempfile
import unicodedata
from dataclasses import dataclass
from pathlib import Path, PureWindowsPath
from typing import Any

MIB = 1024 * 1024
MAX_FILE = 128 * MIB
MAX_PROJECT = 512 * MIB
MAX_ITEMS = 4096
MAX_NAME = 175
ROOT = Path(__file__).resolve().parents[1]
ID = re.compile(r"[a-z0-9][a-z0-9_-]{0,62}")
MEDIA = {".png", ".jpg", ".jpeg", ".gif"}
AUDIO = {".mp3", ".wav"}
MESHES = {".glb", ".fbx"}
ASSETS = MEDIA | AUDIO | MESHES
SOURCE_TYPES = ASSETS | {
    ".md",
    ".txt",
    ".json",
    ".mp4",
    ".mov",
    ".webm",
    ".webp",
    ".svg",
    ".avif",
    ".csv",
    ".yaml",
    ".yml",
}
ORIGINAL_ATTRIBUTES = b"""* -text
*.json text eol=lf
*.txt text eol=lf
*.md text eol=lf
*.yaml text eol=lf
*.yml text eol=lf
*.csv text eol=lf
*.png binary
*.gif binary
*.jpg binary
*.jpeg binary
*.mp4 binary
*.mov binary
*.webm binary
"""
ATTRIBUTES = (
    ORIGINAL_ATTRIBUTES
    + b"""*.mp3 binary
*.wav binary
*.glb binary
*.fbx binary
"""
)
PROJECT_FILES = {"project.json", "blocks.json", "assets/catalog.json", ".gitattributes"}
PROJECT_DIRS = {"assets", "assets/originals", "assets/optimized", "sources"}


class Problem(Exception):
    def __init__(self, message: str, code: str = "invalid", status: int = 400):
        self.code, self.status = code, status
        super().__init__(message)


def require(ok, message: str, code: str = "invalid", status: int = 400):
    if not ok:
        raise Problem(message, code, status)


def as_json(obj: Any) -> bytes:
    return (json.dumps(obj, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode()


def from_json(data: bytes, name: str):
    def pairs(items):
        result = dict(items)
        require(len(items) == len(result), f"{name} · ключ JSON повторяется")
        return result

    try:
        require(len(data) <= MIB, f"{name} · больше 1 МиБ")
        value = json.loads(data.decode("utf-8-sig"), object_pairs_hook=pairs)
        as_json(value)
        return value
    except (ValueError, UnicodeError, RecursionError):
        raise Problem(f"{name} · проверьте JSON и кодировку UTF-8", "json") from None


def sort_key(text: str):
    return unicodedata.normalize("NFC", text).casefold()


def intersects(a: Path, b: Path):
    left, right = [sort_key(x.resolve().as_posix().rstrip("/")) + "/" for x in (a, b)]
    return left.startswith(right) or right.startswith(left)


def linked(path: Path):
    return path.is_symlink() or (hasattr(path, "is_junction") and path.is_junction())


def check_root(root: Path, others: list[Path]):
    require(root.is_absolute() and root != Path(root.anchor), "Выберите отдельную папку библиотеки")
    require(not any(linked(p) for p in (root, *root.parents)), "В пути библиотеки есть ссылка")
    for other in others:
        require(not intersects(root, other), f"Папка {root} пересекается с {other}", "overlap")
    require(not (root / ".git").exists(), "Выберите для библиотеки папку без .git.")
    return root


def default_library(home: Path, excluded: list[Path], explicit: str | None = None):
    if explicit:
        return check_root(Path(explicit).expanduser().absolute(), excluded)
    candidate = home / "Pereplet"
    if any(intersects(candidate, p) for p in excluded) or (candidate / ".git").exists():
        candidate = home / "Pereplet Projects"
    return check_root(candidate, excluded)


@dataclass(frozen=True)
class Library:
    id: str
    root: Path
    host: str

    def host_path(self, project_id: str):
        if PureWindowsPath(self.host).drive:
            return str(PureWindowsPath(self.host) / project_id)
        return str(Path(self.host) / project_id)

    @property
    def available(self):
        return self.root.is_dir() and not any(linked(p) for p in (self.root, *self.root.parents))

    def folder(self, project_id: str, trashed: bool = False):
        require(bool(ID.fullmatch(project_id)), "Недопустимый ID")
        require(self.available, "Диск библиотеки недоступен", "offline", 409)
        parent = self.root / ".trash" if trashed else self.root
        path = parent / project_id
        require(
            not linked(parent) and not linked(path) and self.root.resolve() in path.resolve().parents,
            "Ссылка за пределы библиотеки",
        )
        return path


def component(name: str) -> str:
    require(
        isinstance(name, str)
        and name
        and name == name.strip()
        and not name.startswith(".")
        and not name.endswith(".")
        and not re.search(r'[\\/:"*?<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]', name)
        and not re.fullmatch(
            r"(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³]|CONIN\$|CONOUT\$) *(?:\..*)?", name, re.IGNORECASE
        )
        and len(name.encode("utf-8")) <= 240
        and len(name.encode("utf-16-le")) <= MAX_NAME * 2,
        "Переименуйте файл. Нужен безопасный вариант для Windows, macOS и Linux.",
        "path",
    )
    return unicodedata.normalize("NFC", name)


def image_name(name: str):
    name = component(name)
    require(Path(name).suffix.lower() in MEDIA, f"{name} · нужен PNG, JPG или GIF")
    return name


def asset_name(name: str):
    name = component(name)
    require(Path(name).suffix.lower() in ASSETS, f"{name} · нужен PNG, JPG, GIF, MP3, WAV, GLB или FBX")
    return name


def project_file(path: str) -> str:
    if path in PROJECT_FILES:
        return path
    parts = path.split("/")
    require(1 < len(parts) <= 9, "Недопустимый путь", "path")
    parts = [component(c) for c in parts]
    if parts[0] == "sources":
        require(
            Path(parts[-1]).suffix.lower() in SOURCE_TYPES
            and not any(c.casefold() in {"node_modules", "vendor", "__pycache__", "venv"} for c in parts),
            "В sources разрешены только материалы презентации",
            "path",
        )
    else:
        require(
            len(parts) == 3 and parts[0] == "assets" and parts[1] in ("originals", "optimized"),
            "Путь не входит в презентацию",
            "path",
        )
        # Audio and 3D models transfer as the original stream, without a second file.
        (image_name if parts[1] == "optimized" else asset_name)(parts[2])
    return "/".join(parts)


def project_dir(path: str):
    if path in PROJECT_DIRS:
        return
    require(path.startswith("sources/"), "Недопустимая папка проекта", "path")
    project_file(path + "/check.txt")


def read_file(path: Path, cap=MAX_FILE):
    st = path.lstat()
    require(
        stat.S_ISREG(st.st_mode) and st.st_nlink == 1 and not linked(path),
        "Нужен обычный файл без ссылок",
        "path",
    )
    require(st.st_size <= cap, f"{path.name} · проверьте размер файла")
    with path.open("rb") as file:
        now = os.fstat(file.fileno())
        require(os.path.samestat(st, now), "Файл изменился", "stale", 409)
        data = file.read(st.st_size + 1)
    require(len(data) == st.st_size, "Файл изменился при чтении", "stale", 409)
    return data


def file_stamp(st: os.stat_result):
    return (st.st_dev, st.st_ino, st.st_mode, st.st_size, st.st_mtime_ns, st.st_ctime_ns)


def inventory(root: Path, *, stamps=None) -> dict[str, Path]:
    """Build a bounded, collision-free file list before reading any contents."""
    files, seen = {}, set()
    total = 0

    def walk(directory: Path, prefix: str = ""):
        nonlocal total
        for path in directory.iterdir():
            if not prefix and path.name == ".git":
                continue
            if path.name in (".DS_Store", "Thumbs.db"):
                continue
            key = prefix + path.name
            require(not linked(path), "Ссылки в презентации запрещены", "path")
            require(
                sort_key(key) not in seen,
                "Два пути совпадают после приведения регистра и символов Unicode. Измените одно из имён.",
                "collision",
            )
            seen.add(sort_key(key))
            require(len(seen) <= MAX_ITEMS, "Слишком много файлов")
            if path.is_dir():
                project_dir(key)
                walk(path, key + "/")
            else:
                rel = project_file(key)
                st = path.lstat()
                total += st.st_size
                require(stat.S_ISREG(st.st_mode) and st.st_nlink == 1, "Небезопасный файл")
                require(
                    total <= MAX_PROJECT and st.st_size <= MAX_FILE,
                    "Один файл может весить до 128 МиБ, вся работа — до 512 МиБ.",
                )
                files[rel] = path
                if stamps is not None:
                    stamps[rel] = file_stamp(st)

    require(root.is_dir() and not linked(root), "Проект не найден", "missing", 404)
    walk(root)
    return files


def write_atomic(path: Path, data: bytes):
    require(not any(linked(p) for p in (path, *path.parents)), "Нельзя записывать через ссылки")
    path.parent.mkdir(parents=True, exist_ok=True)
    require(not any(linked(p) for p in (path, *path.parents)), "Нельзя записывать через ссылки")
    fd, name = tempfile.mkstemp(dir=path.parent, prefix=".pereplet-")
    try:
        with os.fdopen(fd, "wb") as file:
            file.write(data)
            file.flush()
            os.fsync(file.fileno())
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def digest(data: bytes):
    return hashlib.sha256(data).hexdigest()


def case_check(paths):
    seen = {}
    for path in paths:
        for i in range(len(path.split("/"))):
            piece = "/".join(path.split("/")[: i + 1])
            require(
                seen.setdefault(sort_key(piece), piece) == piece,
                "Имена различаются только регистром. Переименуйте один из файлов.",
                "collision",
            )
