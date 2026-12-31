"""Git plumbing for a single presentation. No checkout, filters or user hooks."""

from __future__ import annotations

import hashlib
import json
import os
import re
import stat
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path

from .paths import (
    ATTRIBUTES,
    MAX_FILE,
    MAX_ITEMS,
    MAX_PROJECT,
    ORIGINAL_ATTRIBUTES,
    Problem,
    case_check,
    digest,
    file_stamp,
    inventory,
    linked,
    project_file,
    read_file,
    require,
    write_atomic,
)

OID = re.compile(r"[0-9a-f]{40}")
EMPTY = "0" * 40
LOCAL_CONFIG = b"""[core]
    repositoryformatversion = 0
    filemode = false
    bare = false
    logallrefupdates = true
    autocrlf = false
[user]
    name = Pereplet
    email = studio@pereplet.local
[gc]
    auto = 0
"""
MAIN = b"ref: refs/heads/main\n"
STALE = "Версия на диске изменилась. Обновите просмотр и сравните правки."
DIRTY = "Сначала сохраните правки из рабочей папки в отдельной версии."
SECRET = re.compile(
    rb"-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|"
    rb"(?:gh[pousr]_|github_pat_|sk-(?:proj-)?)[A-Za-z0-9_-]{18,}|AKIA[A-Z0-9]{16}|"
    rb"(?:https?://)[^\s/:]+:[^\s/]+@|"
    rb"(?:authorization[\"']?\s*[:=]\s*[\"']?bearer\s+|(?:api[_-]?key|token|password|secret|sessionid|cookie)"
    rb"[\"']?\s*[:=]\s*[\"']?)[^\s\"']{6,}",
    re.IGNORECASE,
)


def no_secrets(path: str, data: bytes):
    require(
        not re.search(
            r"(^|/)(?:credentials|passwords?|secrets?|tokens?|cookies?|session|id_rsa)(?:\.|$)",
            path,
            re.IGNORECASE,
        )
        and not SECRET.search(data),
        f"Возможный секрет в {path}. Проверьте материалы и историю.",
        "secret",
    )


def object_id(kind: str, data: bytes):
    header = f"{kind} {len(data)}\0".encode()
    return hashlib.sha1(header + data, usedforsecurity=False).hexdigest()


def validate_config(data: bytes):
    # A portable copy is generated with this config. Do not follow include.path,
    # load user filters, alternate stores or per-checkout configuration.
    require(
        data.replace(b"\r\n", b"\n") == LOCAL_CONFIG,
        "Настройки Git изменились. Проверьте .git/config.",
        "unsafe_git",
    )


def git_guard(root: Path):
    git_dir = root / ".git"
    files = {}
    require(
        git_dir.is_dir() and not linked(git_dir),
        "У презентации должен быть свой репозиторий Git.",
        "unsafe_git",
    )
    for folder in ("objects", "refs", "refs/heads", "objects/info", "logs", "logs/refs", "logs/refs/heads"):
        require(not linked(git_dir / folder), "Уберите символические ссылки из .git.", "unsafe_git")
    for file in (
        "HEAD",
        "refs/heads/main",
        "index",
        "config",
        "logs/HEAD",
        "logs/refs/heads/main",
        "packed-refs",
    ):
        p = git_dir / file
        require(
            not linked(p) and (not p.exists() or (p.is_file() and p.stat().st_nlink == 1)),
            "Уберите символические ссылки из .git.",
            "unsafe_git",
        )
        if file in ("index", "packed-refs", "config", "HEAD") and p.exists():
            files[file] = file_stamp(p.lstat())
    for file in (
        "commondir",
        "shallow",
        "config.worktree",
        "info/grafts",
        "info/attributes",
        "objects/info/alternates",
        "objects/info/http-alternates",
        "refs/replace",
        "rebase-apply",
        "rebase-merge",
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
    ):
        p = git_dir / file
        require(
            not p.exists() and not linked(p),
            "Завершите текущую операцию Git и проверьте состояние репозитория.",
            "unsafe_git",
        )
    validate_config(read_file(git_dir / "config", 4096))
    require(read_file(git_dir / "HEAD", 100) == MAIN, "Переключитесь на основную ветку main", "branch")
    # One no-follow stat per entry, including loose objects and packs. The
    # resulting stamp is used only by read endpoints, never to permit a write.
    pending = [git_dir / base for base in ("objects", "refs") if (git_dir / base).is_dir()]
    while pending:
        with os.scandir(pending.pop()) as entries:
            for entry in entries:
                st = entry.stat(follow_symlinks=False)
                require(
                    not stat.S_ISLNK(st.st_mode) and not (os.name == "nt" and linked(Path(entry.path))),
                    "В .git/objects есть символическая ссылка.",
                    "unsafe_git",
                )
                if stat.S_ISDIR(st.st_mode):
                    pending.append(entry.path)
                else:
                    require(
                        stat.S_ISREG(st.st_mode) and st.st_nlink == 1,
                        "Недопустимый объект Git",
                        "unsafe_git",
                    )
                    files[entry.path] = file_stamp(st)
    return digest(repr(sorted(files.items())).encode())


@dataclass(frozen=True)
class Snapshot:
    head: str
    staged: dict[str, str]
    committed: dict[str, str]
    working: dict[str, str]
    files: dict[str, bytes]
    revision: str

    def expect(self, revision: str, clean=False):
        require(revision == self.revision, STALE, "stale", 409)
        if clean:
            require(not self.changed, DIRTY, "dirty", 409)

    @property
    def indexed(self):
        return differences(self.committed, self.staged)

    @property
    def changed(self):
        return sorted(set(self.indexed) | set(differences(self.staged, self.working)))

    def status(self):
        return dict(
            head=self.head,
            revision=self.revision,
            staged=self.indexed,
            changed=self.changed,
            unstaged=differences(self.staged, self.working),
            bytes=sum(map(len, self.files.values())),
        )


def differences(a: dict, b: dict):
    return sorted(k for k in a.keys() | b.keys() if a.get(k) != b.get(k))


def check_files(files: dict[str, bytes]):
    require(
        len(files) <= MAX_ITEMS and sum(map(len, files.values())) <= MAX_PROJECT,
        "В проекте может быть до 4096 файлов общим размером до 512 МиБ.",
    )
    require(
        files.get(".gitattributes") in (ATTRIBUTES, ORIGINAL_ATTRIBUTES),
        "Изменён служебный файл .gitattributes",
        "unsafe_git",
    )
    case_check(files)
    for name, data in files.items():
        require(len(data) <= MAX_FILE and project_file(name) == name, "Проверьте размер и имя файла")


class History:
    def __init__(self, path: Path):
        self.path = path
        self.dot = path / ".git"
        self.git_stamp = git_guard(path)

    @staticmethod
    def env(index: Path | None = None):
        result = {
            k: os.environ[k]
            for k in ("PATH", "SystemRoot", "WINDIR", "TMPDIR", "TEMP", "TMP")
            if k in os.environ
        }
        result.update(
            GIT_CONFIG_NOSYSTEM="1",
            GIT_CONFIG_GLOBAL=os.devnull,
            GIT_TERMINAL_PROMPT="0",
            GIT_NO_REPLACE_OBJECTS="1",
            GIT_OPTIONAL_LOCKS="0",
            LC_ALL="C.UTF-8",
            GIT_LITERAL_PATHSPECS="1",
            GIT_ATTR_NOSYSTEM="1",
        )
        if index:
            result["GIT_INDEX_FILE"] = str(index)
        return result

    @classmethod
    def init(cls, path: Path):
        require(not (path / ".git").exists() and not linked(path / ".git"), "В папке уже есть Git")
        subprocess.run(
            [
                "git",
                "init",
                "-q",
                "--initial-branch=main",
                "--template=",
                "--object-format=sha1",
                str(path),
            ],
            cwd=path,
            env=cls.env(),
            check=True,
            timeout=15,
            capture_output=True,
        )
        write_atomic(path / ".git/config", LOCAL_CONFIG)
        return cls(path)

    def run(self, *args, data: bytes | None = None, index: Path | None = None, ok=(0,)):
        cmd = [
            "git",
            "--no-pager",
            "--no-optional-locks",
            "-c",
            f"core.hooksPath={os.devnull}",
            "-c",
            "core.fsmonitor=false",
            "-c",
            "commit.gpgSign=false",
            "-c",
            "gc.auto=0",
            f"--git-dir={self.dot}",
            f"--work-tree={self.path}",
            *args,
        ]
        try:
            p = subprocess.run(
                cmd, input=data, capture_output=True, timeout=45, cwd=self.path, env=self.env(index)
            )
        except (OSError, subprocess.TimeoutExpired):
            raise Problem("Git недоступен или не ответил вовремя", "git", 503) from None
        require(p.returncode in ok, f"Ошибка Git ({args[0]}). Проверьте состояние папки.", "git", 409)
        return p.stdout

    def head(self):
        return self.run("rev-parse", "--verify", "--quiet", "HEAD", ok=(0, 1)).decode().strip()

    def versions(self):
        if not self.head():
            return []
        rows = (
            self.run("log", "--first-parent", "--format=%H%x00%ct%x00%s%x00%P", "-z", "HEAD")
            .decode("utf-8")
            .split("\0")
        )
        versions = []
        for sha, epoch, title, parents in zip(*[iter(rows[:-1])] * 4):
            require(
                " " not in parents, "В истории есть развилки. Для Pereplet нужна одна цепочка коммитов."
            )
            versions.append(dict(sha=sha, date=int(epoch) * 1000, title=title))
        return versions

    def version(self, sha: str):
        require(
            OID.fullmatch(sha)
            and sha in self.run("rev-list", "--first-parent", "HEAD").decode().splitlines(),
            "Версия не найдена",
            "missing",
            404,
        )
        return sha

    def entries(self, sha: str | None):
        if sha == "":
            return {}
        raw = self.run("ls-files", "-sz") if sha is None else self.run("ls-tree", "-rzl", sha)
        entries, size = {}, 0
        for line in raw.split(b"\0"):
            if not line:
                continue
            info, raw_name = line.split(b"\t", 1)
            parts = info.split()
            require(parts[0] == b"100644", "Ссылки, подмодули и исполняемые файлы запрещены")
            if sha is None:
                require(parts[2] == b"0", "В индексе остались конфликты Git")
                oid = parts[1].decode()
            else:
                require(parts[1] == b"blob" and int(parts[3]) <= MAX_FILE, "Недопустимый объект в версии")
                size += int(parts[3])
                oid = parts[2].decode()
            name = project_file(raw_name.decode())
            require(
                name not in entries and len(entries) < MAX_ITEMS and size <= MAX_PROJECT,
                "Превышен лимит или совпали имена файлов в версии",
            )
            entries[name] = oid
        case_check(entries)
        return entries

    def read_version(self, sha: str, *, only=None):
        ids = self.entries(self.version(sha))
        if only is not None:
            ids = {name: oid for name, oid in ids.items() if name == ".gitattributes" or name in only}
        unique = list(dict.fromkeys(ids.values()))
        reply = self.run("cat-file", "--batch", data="".join(k + "\n" for k in unique).encode())
        offset, objects = 0, {}
        for oid in unique:
            line = reply.index(b"\n", offset)
            key, kind, n = reply[offset:line].split()
            require(key.decode() == oid and kind == b"blob", "Неизвестный объект Git")
            offset = line + 1
            objects[oid] = reply[offset : offset + int(n)]
            require(object_id("blob", objects[oid]) == oid, "Повреждён объект Git")
            offset += int(n) + 1
        files = {path: objects[oid] for path, oid in ids.items()}
        check_files(files)
        return files

    def snapshot(self, *, paths=None):
        head = self.head()
        index = self.entries(None)
        paths = inventory(self.path) if paths is None else paths
        files = {name: read_file(p) for name, p in paths.items()}
        check_files(files)
        working = {k: object_id("blob", v) for k, v in files.items()}
        revision = digest(json.dumps([head, index, working], sort_keys=True).encode())
        return Snapshot(head, index, self.entries(head), working, files, revision)

    def commit(self, state: Snapshot, paths: list[str], title: str, *, manual=False):
        require(
            title.strip() and len(title) <= 180 and not re.search(r"[\x00-\x1f]", title),
            "Укажите название версии в одну строку",
        )
        no_secrets("Название версии", title.encode())
        require(len(set(paths)) == len(paths), "Повторяются пути")
        if not state.changed:
            return state.head
        require(
            set(paths) <= set(state.changed) and paths,
            "Список правок изменился. Обновите просмотр.",
            "stale",
            409,
        )
        if manual:
            require(set(paths) == set(state.changed), "Подтвердите полный список изменений")
            require(
                not set(state.indexed) & set(differences(state.working, state.staged)),
                "В индексе и в файлах разные правки одного материала",
                "staged",
                409,
            )
        else:
            require(
                not set(paths) & set(state.indexed), "Файл уже подготовлен в индексе Git", "staged", 409
            )
        for name in paths:
            no_secrets(name, state.files.get(name, b""))
        if not set(paths) & set(differences(state.working, state.committed)):
            return state.head
        lock = self.dot / "index.lock"
        try:
            lock.touch(exist_ok=False)
        except FileExistsError:
            raise Problem("Индекс Git занят. Дождитесь окончания записи.", "locked", 409) from None
        try:
            # One private index creates the commit. The other preserves all unrelated staging.
            with tempfile.TemporaryDirectory(dir=self.dot) as tmp:
                clean, actual = Path(tmp) / "tree-index", Path(tmp) / "updated-index"
                self.run("read-tree", state.head or "--empty", index=clean)
                if (self.dot / "index").exists():
                    actual.write_bytes(read_file(self.dot / "index", 16 * 1024**2))
                else:
                    self.run("read-tree", "--empty", index=actual)
                entries = bytearray()
                for name in paths:
                    mode, oid = "0", EMPTY
                    if name in state.files:
                        mode = "100644"
                        oid = (
                            self.run("hash-object", "-w", "--stdin", data=state.files[name])
                            .decode()
                            .strip()
                        )
                    entries.extend(f"{mode} {oid}\t{name}\0".encode())
                for idx in (clean, actual):
                    self.run("update-index", "-z", "--index-info", data=bytes(entries), index=idx)
                tree = self.run("write-tree", index=clean).decode().strip()
                parent = ["-p", state.head] if state.head else []
                commit = self.run("commit-tree", tree, *parent, "-m", title.strip()).decode().strip()
                self.snapshot().expect(state.revision)
                os.replace(actual, lock)
                self.run("update-ref", "refs/heads/main", commit, state.head or EMPTY)
                os.replace(lock, self.dot / "index")
                return commit
        finally:
            lock.unlink(missing_ok=True)

    def replace(self, state: Snapshot, files: dict[str, bytes]):
        check_files(files)
        changed = differences(state.files, files)
        self.snapshot().expect(state.revision)
        locations = inventory(self.path)
        for name in changed:
            dest = locations.get(name, self.path / name)
            if name in state.files:
                require(read_file(dest) == state.files[name], STALE, "stale", 409)
            else:
                require(not dest.exists() and not linked(dest), STALE, "stale", 409)
            if name in files:
                write_atomic(dest, files[name])
            else:
                dest.unlink()
        result = self.snapshot()
        require(
            result.files == files and result.head == state.head and result.staged == state.staged,
            STALE,
            "stale",
            409,
        )
        return result
