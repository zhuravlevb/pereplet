"""Same application service for REST, the MCP tools and the demo."""

from __future__ import annotations

import json
import tempfile
from contextlib import contextmanager
from pathlib import Path
from typing import Callable

from filelock import FileLock, Timeout

from . import appearance, media, model
from .history import DIRTY, STALE, History, check_files, differences, no_secrets
from .journal import Journal
from .paths import (
    ID,
    PROJECT_DIRS,
    ROOT,
    Library,
    Problem,
    as_json,
    asset_name,
    check_root,
    digest,
    image_name,
    intersects,
    linked,
    require,
    write_atomic,
)


class Studio:
    def __init__(self, libraries: list[Library], data: Path, source: Path | None = None):
        require(bool(libraries), "Подключите библиотеку")
        excluded = [ROOT, data] + ([source] if source else [])
        self.libraries = {}
        for lib in libraries:
            require(ID.fullmatch(lib.id) and lib.id not in self.libraries, "ID библиотеки занят")
            check_root(lib.root, excluded)
            excluded.append(lib.root)
            self.libraries[lib.id] = lib
        require(
            not intersects(ROOT, data) and (not source or not intersects(source, data)),
            "Служебные файлы должны находиться вне репозитория",
        )
        self.data = data
        (data / "locks").mkdir(exist_ok=True, parents=True)
        self.journal = Journal(data / "state.sqlite3")

    def library(self, lid: str):
        require(lid in self.libraries, "Нет такой библиотеки", "missing", 404)
        return self.libraries[lid]

    def list_libraries(self):
        return [dict(id=lib.id, path=lib.host, available=lib.available) for lib in self.libraries.values()]

    @contextmanager
    def lock(self, lib: Library, pid: str):
        require(ID.fullmatch(pid), "Неверный ID проекта")
        key = digest(as_json([lib.id, pid]))
        try:
            with FileLock(self.data / "locks" / (key + ".lock"), timeout=10):
                yield
        except Timeout:
            raise Problem(
                "Pereplet ещё сохраняет работу. Повторите через несколько секунд.", "locked", 409
            ) from None

    @contextmanager
    def project(self, lid: str, pid: str, *, trashed=False):
        lib = self.library(lid)
        with self.lock(lib, pid):
            path = lib.folder(pid, trashed)
            require(path.is_dir(), "Проект не найден", "missing", 404)
            yield History(path)

    def projects(self, library_id: str | None = None, trash: bool = False):
        result = []
        libs = [self.library(library_id)] if library_id else self.libraries.values()
        for lib in libs:
            if not lib.available:
                continue
            parent = lib.root / ".trash" if trash else lib.root
            if not parent.is_dir() or linked(parent):
                continue
            try:
                folders = list(parent.iterdir())
            except OSError:
                continue
            for folder in folders:
                pid = folder.name
                if (
                    not ID.fullmatch(pid)
                    or not folder.is_dir()
                    or (
                        not linked(folder)
                        and not (folder / "project.json").exists()
                        and not (folder / "blocks.json").exists()
                        and not pid.startswith("pp-")
                    )
                ):
                    continue
                try:
                    with self.project(lib.id, pid, trashed=trash) as h:
                        snap = h.snapshot()
                        meta, blocks = model.parse(snap.files)
                        report = model.validate(snap.files)
                        thumb = meta.get("cover") or next(
                            (
                                name
                                for b in blocks
                                if isinstance(b.get("files"), list)
                                for name in b["files"]
                                if isinstance(name, str)
                                and media.is_image(name)
                                and media.ORIGINAL + name in snap.files
                            ),
                            None,
                        )
                        modified = max(
                            [
                                int((h.path / n).stat().st_mtime * 1000)
                                for n in snap.files
                                if (h.path / n).exists()
                            ],
                            default=0,
                        )
                        links = self.journal.links(lib.id, pid)
                        result.append(
                            dict(
                                library_id=lib.id,
                                project_id=pid,
                                title=meta["title"],
                                thumbnail=thumb,
                                date=modified,
                                count=len(blocks),
                                issues=len(report["issues"]),
                                linked=bool(links),
                                **snap.status(),
                            )
                        )
                except (Problem, OSError, UnicodeError, ValueError, TypeError) as err:
                    result.append(
                        dict(
                            library_id=lib.id,
                            project_id=pid,
                            title=pid,
                            date=0,
                            error=str(err) if isinstance(err, Problem) else "Проверьте файлы проекта",
                        )
                    )
        return sorted(result, key=lambda x: -x["date"])

    def _create(self, lid: str, prepare: Callable, pid: str | None = None):
        lib = self.library(lid)
        pid = pid or "pp-" + model.fresh_id()
        with self.lock(lib, pid):
            dest = lib.folder(pid)
            require(
                not dest.exists() and not lib.folder(pid, True).exists(),
                "ID проекта уже занят",
                "duplicate",
                409,
            )
            with tempfile.TemporaryDirectory(dir=lib.root, prefix=".create-") as tmp:
                folder = Path(tmp) / pid
                folder.mkdir()
                prepare(folder)
                for sub in PROJECT_DIRS:
                    (folder / sub).mkdir(exist_ok=True, parents=True)
                snap = History(folder).snapshot()
                require(snap.head and not snap.changed, "Не удалось проверить новую папку")
                model.enforce(snap.files, blank=True)
                require(not dest.exists(), "ID проекта уже занят", "duplicate", 409)
                folder.rename(dest)
            self.journal.checkpoint(lid, pid, snap)
            return self._result(lid, pid, snap, snap.files, None)

    def create_files(self, lid, files, message="Создана презентация", pid=None):
        check_files(files)
        model.enforce(files, blank=True)

        def prepare(folder):
            for name, data in files.items():
                no_secrets(name, data)
                write_atomic(folder / name, data)
            hist = History.init(folder)
            snap = hist.snapshot()
            hist.commit(snap, snap.changed, message)

        return self._create(lid, prepare, pid)

    def create(
        self,
        lid,
        title,
        *,
        blocks=None,
        references=None,
        assets=None,
        received=False,
        sources=None,
        pid=None,
        background=None,
        cover=None,
    ):
        files = model.materialize(
            title, blocks or [], references=references, background=background, cover=cover
        )
        if cover and assets and cover in assets:
            appearance.jpeg(cover, assets[cover], transport=False)
        if assets:
            for name, data in assets.items():
                files[media.ORIGINAL + asset_name(name)] = data
            media.register(files, list(assets), received=received)
        for name, data in (sources or {}).items():
            files["sources/" + name] = data
        return self.create_files(
            lid, files, "Сохранено из редактора" if received else "Создана презентация", pid
        )

    def demo(self, lid, pid=None):
        example = ROOT / "examples"
        plan = json.loads((example / "project.hse.json").read_text())
        assets = {x.name: x.read_bytes() for x in example.glob("*.png")}
        cover = "pole-cover.jpg"
        assets[cover] = (example / cover).read_bytes()
        return self.create(
            lid,
            plan["title"],
            cover=cover,
            blocks=plan["blocks"],
            assets=assets,
            pid=pid,
            sources={"project.hse.json": (example / "project.hse.json").read_bytes()},
        )

    def _result(self, lid, pid, snap, files, version):
        meta, blocks = model.parse(files)
        return dict(
            library_id=lid,
            project_id=pid,
            path=self.library(lid).host_path(pid),
            meta=meta,
            blocks=blocks,
            validation=model.validate(files, include_unused=True),
            version=version,
            **snap.status(),
        )

    @staticmethod
    def _version(hist, snap, version):
        return hist.read_version(version) if version else snap.files

    def get(self, lid, pid, version=None):
        with self.project(lid, pid) as h:
            snap = h.snapshot()
            return self._result(lid, pid, snap, self._version(h, snap, version), version)

    def status(self, lid, pid):
        with self.project(lid, pid) as h:
            snap = h.snapshot()
            self.journal.checkpoint(lid, pid, snap)
            return {**snap.status(), "path": self.library(lid).host_path(pid)}

    def file(self, lid, pid, name, version=None, *, optimized=True, revision=None):
        name = asset_name(name)
        with self.project(lid, pid) as h:
            if version:
                files = h.read_version(version)
            else:
                snap = h.snapshot()
                if revision:
                    snap.expect(revision)
                files = snap.files
            key = media.transport_file(name) if optimized else media.ORIGINAL + name
            require(key in files, f"Нет файла {name}", "missing_media", 404)
            if optimized:
                report = media.describe(files, [name])[0]
                require("error" not in report, report.get("error", ""), "stale_media", 409)
            else:
                report = media.inspect_asset(name, files[key], transport=False)
            return files[key], report["mime"]

    def update(
        self,
        lid,
        pid,
        revision,
        *,
        title=None,
        blocks=None,
        references=None,
        assets=None,
        optimize=None,
        added=None,
        message=None,
        received=False,
        baseline=None,
        background=None,
        cover=None,
        replace_cover=False,
    ):
        """Apply one edit. The UI saves it immediately. Agents group edits until save_version."""
        with self.project(lid, pid) as h:
            state = h.snapshot()
            state.expect(revision, clean=bool(message) and not optimize)
            files = state.files.copy()
            meta, _ = model.parse(files)
            original_cover = meta.get("cover")
            if any(item is not None for item in (title, references, background, cover)):
                if title is not None:
                    meta["title"] = title
                if references is not None:
                    meta["references"] = references
                if background is not None:
                    if background == "":
                        meta.pop("background", None)
                    else:
                        meta["background"] = appearance.color(background)
                if cover is not None:
                    require(
                        (replace_cover and (not received or bool(message)))
                        or (not meta.get("cover") or meta["cover"] == cover),
                        "У проекта уже есть обложка. Сначала согласуйте замену с автором.",
                        "existing_cover",
                        409,
                    )
                    if cover == "":
                        meta.pop("cover", None)
                    else:
                        meta["cover"] = image_name(cover)
                files["project.json"] = as_json(meta)
            if blocks is not None:
                files["blocks.json"] = as_json(model.with_ids(blocks))
            if assets:
                for name, data in assets.items():
                    name = asset_name(name)
                    original = media.ORIGINAL + name
                    if name == original_cover or name == meta.get("cover"):
                        require(
                            original not in files,
                            "Это имя уже занято. Переименуйте файл, чтобы сохранить оригинал обложки.",
                            "collision",
                            409,
                        )
                        appearance.jpeg(name, data, transport=False)
                    require(
                        not received or original not in files,
                        "Файл с таким именем уже есть. Переименуйте копию из редактора.",
                        "collision",
                        409,
                    )
                    files[original] = data
                media.register(files, list(assets), received=received)
            if cover and not assets:
                # Attaching an author's original can prepare the missing derivative
                # in the same edit, without asking the agent to read the bytes.
                name = image_name(cover)
                original = files.get(media.ORIGINAL + name)
                require(original, f"Скопируйте {name} в assets/originals.", "missing_cover")
                appearance.jpeg(name, original, transport=False)
                if "error" in media.describe(files, [name])[0]:
                    media.register(files, [name])
            if added:
                media.register(files, added, optimize=False)
            if optimize:
                media.register(files, optimize)
            model.enforce(files, blank=True, allow_unoptimized=not message)
            paths = differences(state.files, files)
            require(not set(paths) & set(state.indexed), "Файл уже в индексе", "staged", 409)
            # expected_revision catches races since the last read. A fresh read
            # alone must never authorise overwriting the author's pending edits.
            if not message:
                editable = set(paths) & {"blocks.json", "project.json"}
                if editable & set(state.changed):
                    require(baseline, DIRTY, "dirty", 409)
                    self.journal.check_paths(lid, pid, state.head, baseline, editable)
            if message and paths:
                require(not state.changed, DIRTY, "dirty", 409)
            for name in paths:
                no_secrets(name, files[name])
            snap = h.replace(state, files) if paths else state
            if message and paths:
                h.commit(snap, paths, message)
                snap = h.snapshot()
            return {**self._result(lid, pid, snap, files, None), "written": paths}

    def save(self, lid, pid, revision, paths, title, *, baseline=None, manual=False):
        with self.project(lid, pid) as h:
            snap = h.snapshot()
            snap.expect(revision)
            if not snap.changed:
                return {**snap.status(), "created": False}
            if not manual:
                self.journal.check_paths(lid, pid, snap.head, baseline, paths)
            model.enforce(snap.files, blank=manual)
            # Validate the selected commit on its own, without borrowing an unstaged asset.
            if set(paths) != set(snap.changed):
                subset = h.read_version(snap.head)
                for name in paths:
                    if name in snap.files:
                        subset[name] = snap.files[name]
                    else:
                        subset.pop(name, None)
                model.enforce(subset)
            sha = h.commit(snap, paths, title, manual=manual)
            after = h.snapshot()
            require(after.head == sha and not set(after.changed) & set(paths), STALE, "stale", 409)
            self.journal.checkpoint(lid, pid, after)
            return {**after.status(), "created": sha != snap.head}

    def versions(self, lid, pid):
        with self.project(lid, pid) as h:
            return h.versions()

    def compare(self, lid, pid, before: str, after: str | None = None):
        with self.project(lid, pid) as h:
            return model.compare(
                h.read_version(before), h.read_version(after) if after else h.snapshot().files
            )

    def restore(self, lid, pid, revision, version):
        with self.project(lid, pid) as h:
            snap = h.snapshot()
            snap.expect(revision, clean=True)
            files = h.read_version(version)
            model.enforce(files, blank=True)
            changed = h.replace(snap, files)
            if changed.changed:
                h.commit(changed, changed.changed, "Восстановлена версия " + version[:8])
            return self._result(lid, pid, h.snapshot(), files, None)

    def duplicate(self, lid, pid, revision, title, destination=None):
        with self.project(lid, pid) as h:
            snap = h.snapshot()
            snap.expect(revision, clean=True)
            files = snap.files.copy()
            meta, _ = model.parse(files)
            files["project.json"] = as_json({**meta, "title": title})
        return self.create_files(destination or lid, files, "Создана независимая копия")

    def trash(self, lid, pid, revision, restore=False):
        lib = self.library(lid)
        with self.project(lid, pid, trashed=restore) as h:
            h.snapshot().expect(revision)
            target = lib.folder(pid, not restore)
            require(not target.exists(), "Папка с таким именем уже есть.", "duplicate", 409)
            target.parent.mkdir(exist_ok=True)
            h.path.rename(target)
        return dict(project_id=pid, deleted=not restore)

    def export(self, lid, pid, revision, *, include_history=True):
        from .portable import pack, pack_current

        with self.project(lid, pid) as h:
            snap = h.snapshot()
            snap.expect(revision, clean=True)
            archive = pack(h, snap) if include_history else pack_current(snap.files)
            h.snapshot().expect(revision)
            return archive

    def load_archive(self, lid, data, *, preserve_history=True):
        from .portable import unpack

        def prepare(folder):
            nonlocal history
            history = unpack(data, folder, preserve_history=preserve_history)

        history = None
        result = self._create(lid, prepare)
        return {**result, "import_history": history}
