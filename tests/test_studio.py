import json
import stat
import subprocess
import zipfile
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path

import pytest

from pereplet.history import History
from pereplet.paths import ROOT, Problem, default_library, intersects
from pereplet.projects import Studio


def test_branchless_restore(studio, created):
    lib = ("one", created["project_id"])
    path = Path(created["path"])
    first = created["head"]
    snap = studio.update(*lib, created["revision"], title="Другое", message="Изменено")
    assert len(studio.versions(*lib)) == 2
    assert studio.get(*lib, first)["meta"]["title"] == "Тест"
    assert "Другое" in (path / "project.json").read_text()
    assert studio.compare(*lib, first, snap["head"])["paths"] == ["project.json"]
    restored = studio.restore(*lib, snap["revision"], first)
    assert restored["meta"]["title"] == "Тест" and not restored["changed"]
    assert restored["head"] not in (first, snap["head"])
    assert len(studio.versions(*lib)) == 3
    assert History(path).run("status", "--porcelain") == b""


def test_two_writers(studio, created):
    lib = ("one", created["project_id"])

    def rename(title):
        try:
            return studio.update(*lib, created["revision"], title=title, message=title)["meta"]["title"]
        except Problem as ex:
            return ex.code

    with ThreadPoolExecutor(2) as pool:
        result = list(pool.map(rename, ["Первый", "Второй"]))
    assert result.count("stale") == 1
    assert len(studio.versions(*lib)) == 2


def test_media_changed_behind_view(studio):
    demo = studio.demo("one")
    lib = ("one", demo["project_id"])
    folder = Path(demo["path"])
    old = studio.file(*lib, "field.png", demo["head"], optimized=False)[0]
    (folder / "assets/originals/field.png").write_bytes((ROOT / "examples/print.png").read_bytes())
    for op in [
        lambda: studio.update(*lib, demo["revision"], title="Другое"),
        lambda: studio.trash(*lib, demo["revision"]),
        lambda: studio.export(*lib, demo["revision"]),
    ]:
        with pytest.raises(Problem) as ex:
            op()
        assert ex.value.code == "stale"
    dirty = studio.get(*lib)
    assert dirty["validation"]["issues"][0]["code"] == "stale_media"
    with pytest.raises(Problem) as ex:
        studio.restore(*lib, dirty["revision"], demo["head"])
    assert ex.value.code == "dirty"
    updated = studio.update(*lib, dirty["revision"], optimize=["field.png"])
    stored = studio.save(*lib, updated["revision"], updated["changed"], "Макет заменён", manual=True)
    assert studio.file(*lib, "field.png", demo["head"], optimized=False)[0] == old
    assert "media" in studio.compare(*lib, demo["head"], stored["head"])["changes"][0]["flags"]


def test_agent_commits_own_paths_only(studio, created):
    lib = ("one", created["project_id"])
    folder = Path(created["path"])
    h = History(folder)
    (folder / "sources/note.md").write_text("Чужая правка")
    h.run("add", "sources/note.md")
    (folder / "sources/new.txt").write_text("Ещё одна")
    initial = studio.status(*lib)
    blocks = created["blocks"]
    blocks[0]["text"] = "Исправлено"
    changed = studio.update(*lib, initial["revision"], blocks=blocks)
    assert changed["written"] == ["blocks.json"]
    with pytest.raises(Problem):
        studio.save(*lib, changed["revision"], changed["changed"], "Все", baseline=initial["revision"])
    saved = studio.save(
        *lib, changed["revision"], ["blocks.json"], "Исправлен текст", baseline=initial["revision"]
    )
    assert saved["created"] and saved["staged"] == ["sources/note.md"]
    assert h.run("status", "--porcelain") == b"A  sources/note.md\n?? sources/new.txt\n"
    assert not any(n.startswith("sources/") for n in h.read_version(saved["head"]))
    assert len(studio.versions(*lib)) == 2


def test_caption_and_noop(studio):
    doc = studio.demo("one")
    lib = ("one", doc["project_id"])
    start = studio.status(*lib)
    doc["blocks"][0]["caption"] = "Печать в третьем павильоне"
    change = studio.update(*lib, start["revision"], blocks=doc["blocks"])
    assert change["validation"]["valid"]
    result = studio.save(
        *lib, change["revision"], change["written"], "Заменена подпись", baseline=start["revision"]
    )
    assert studio.versions(*lib)[0]["sha"] == result["head"]
    assert result["changed"] == []
    second = studio.save(*lib, result["revision"], ["blocks.json"], "Ещё раз", baseline=start["revision"])
    assert not second["created"] and len(studio.versions(*lib)) == 2


def test_paths_links_and_hooks(studio, created, tmp_path):
    lib = ("one", created["project_id"])
    assert intersects(tmp_path / "Pereplet", tmp_path / "pereplet/docs")
    assert default_library(tmp_path, [tmp_path / "pereplet"]).name == "Pereplet Projects"
    with pytest.raises(Problem):
        default_library(tmp_path, [tmp_path / "pereplet"], str(tmp_path / "Pereplet"))
    with pytest.raises(Problem):
        Studio(list(studio.libraries.values()), studio.data, source=tmp_path)
    for project in ("../two", "C:\\file", "../../etc", "/tmp"):
        with pytest.raises(Problem):
            studio.status("one", project)
    folder = Path(created["path"])
    hook = folder / ".git/hooks/pre-commit"
    hook.parent.mkdir()
    marker = tmp_path / "hook-ran"
    hook.write_text(f"#!/bin/sh\ntouch '{marker}'\n")
    hook.chmod(0o755)
    studio.update(*lib, created["revision"], title="Новое", message="Изменено")
    assert not marker.exists()
    link = folder / "sources/foreign.txt"
    link.symlink_to(folder / "project.json")
    with pytest.raises(Problem):
        studio.get(*lib)
    link.unlink()
    with (folder / ".git/config").open("a") as f:
        f.write("[include]\npath=/tmp/x\n")
    with pytest.raises(Problem) as ex:
        studio.status(*lib)
    assert ex.value.code == "unsafe_git"


def test_recycle_and_bad_neighbour(studio, created):
    lib = ("one", created["project_id"])
    other = studio.duplicate(*lib, created["revision"], "Новая")
    assert not studio.journal.links("one", other["project_id"])
    (Path(other["path"]) / "blocks.json").write_text("{")
    assert len(studio.projects()) == 2 and sum("error" in x for x in studio.projects()) == 1
    studio.trash(*lib, created["revision"])
    assert len(studio.projects(trash=True)) == 1 and not Path(created["path"]).exists()
    with pytest.raises(Problem):
        studio.create("one", "Не потерять", pid=lib[1])
    studio.trash(*lib, created["revision"], restore=True)
    assert studio.get(*lib)["head"] == created["head"]


def test_portable_history(studio, tmp_path):
    doc = studio.demo("one")
    lib = ("one", doc["project_id"])
    folder = Path(doc["path"])
    original = folder / "assets/originals/field.png"
    data = original.read_bytes()
    # Remove an old original in a later commit.
    (folder / "blocks.json").write_text(json.dumps(doc["blocks"][1:]))
    original.unlink()
    dirty = studio.status(*lib)
    snap = studio.save(*lib, dirty["revision"], dirty["changed"], "Убран первый экран", manual=True)
    versions = studio.versions(*lib)
    result = studio.export(*lib, snap["revision"])
    folder.parent.rename(tmp_path / "disconnected")
    assert not studio.list_libraries()[0]["available"]
    with zipfile.ZipFile(BytesIO(result)) as z:
        assert not any("hooks" in n or "alternates" in n for n in z.namelist())
        assert str(tmp_path).encode() not in z.read(".git/config")
        z.extractall(tmp_path / "raw")
    assert not subprocess.check_output(["git", "-C", str(tmp_path / "raw"), "status", "--porcelain"])
    loaded = studio.load_archive("two", result)
    other = ("two", loaded["project_id"])
    assert studio.versions(*other) == versions
    assert studio.file(*other, "field.png", doc["head"], optimized=False)[0] == data
    assert studio.journal.links(*other) == []
    assert loaded["head"] == snap["head"]
    assert studio.load_archive("two", result)["project_id"] != other[1]


def make_zip(entries):
    data = BytesIO()
    with zipfile.ZipFile(data, "w") as archive:
        for name, val in entries:
            archive.writestr(name, val)
    return data.getvalue()


def test_legacy_and_hostile_zip(studio):
    demo = ROOT / "examples"
    archive = make_zip(
        [
            ("Копия/" + f.name, f.read_bytes())
            for f in demo.iterdir()
            if f.is_file() and f.name != "first.hse.json"
        ]
    )
    assert studio.load_archive("two", archive)["validation"]["blocks"] == 6
    link = zipfile.ZipInfo("sources/bad.txt")
    link.external_attr = (stat.S_IFLNK | 0o777) << 16
    for contents in [
        [("../bad", "")],
        [("/abs", "")],
        [("abc/../../x", "")],
        [("A.png", ""), ("a.png", "")],
        [("C:/x", "")],
        [(link, "/dst")],
        [(".git/hooks/pre-commit", "echo")],
    ]:
        with pytest.raises(Problem):
            studio.load_archive("one", make_zip(contents))
    assert not studio.projects("one")


def test_old_secret_blocks_export(studio, created):
    lib = ("one", created["project_id"])
    path = Path(created["path"])
    h = History(path)
    token = path / "sources/note.md"
    token.write_text("token = not_a_real_credential")
    h.run("add", "sources/note.md")
    h.run("commit", "-m", "old")
    token.unlink()
    h.run("commit", "-am", "now clean")
    snap = studio.status(*lib)
    with pytest.raises(Problem) as ex:
        studio.export(*lib, snap["revision"])
    assert ex.value.code == "secret"


def test_latest_read_cannot_authorize_overwriting_existing_edit(studio, created):
    lib = ("one", created["project_id"])
    path = Path(created["path"]) / "blocks.json"
    initial = studio.status(*lib)
    path.write_text(path.read_text().replace("Проверка", "Чужая правка"))
    latest = studio.status(*lib)
    revised = [{**created["blocks"][0], "text": "Первая правка агента"}]
    for base in [None, latest["revision"]]:
        with pytest.raises(Problem) as ex:
            studio.update(*lib, latest["revision"], blocks=revised, baseline=base)
        assert ex.value.code == "dirty"
        assert "Чужая правка" in path.read_text()
    with pytest.raises(Problem) as ex:
        studio.update(*lib, initial["revision"], blocks=revised, baseline=initial["revision"])
    assert ex.value.code == "stale"


def test_repeated_edits_share_the_task_baseline(studio, created):
    lib = ("one", created["project_id"])
    initial = studio.status(*lib)
    changed = initial
    for value in ("Черновик", "Проверенный текст"):
        revised = [{**created["blocks"][0], "text": value}]
        changed = studio.update(*lib, changed["revision"], blocks=revised, baseline=initial["revision"])
    saved = studio.save(
        *lib, changed["revision"], changed["written"], "Отредактирован текст", baseline=initial["revision"]
    )
    assert len(studio.versions(*lib)) == 2 and not saved["changed"]
    assert studio.get(*lib)["blocks"][0]["text"] == "Проверенный текст"


def test_repetitive_notes_are_portable(studio, created):
    lib = ("one", created["project_id"])
    note = Path(created["path"]) / "sources/note.txt"
    note.write_text("A" * (2 * 1024**2))
    state = studio.status(*lib)
    saved = studio.save(*lib, state["revision"], state["changed"], "Заметки", manual=True)
    data = studio.export(*lib, saved["revision"])
    opened = studio.load_archive("two", data)
    assert (Path(opened["path"]) / "sources/note.txt").read_bytes() == note.read_bytes()


def test_editor_copy_cannot_replace_an_original(studio):
    demo = studio.demo("one")
    lib = ("one", demo["project_id"])
    path = Path(demo["path"]) / "assets/originals"
    before = (path / "field.png").read_bytes()
    with pytest.raises(Problem) as failure:
        studio.update(
            *lib,
            demo["revision"],
            message="Сверка",
            assets={"field.png": (path / "print.png").read_bytes()},
            received=True,
        )
    assert failure.value.code == "collision"
    assert (path / "field.png").read_bytes() == before
    assert studio.get(*lib)["revision"] == demo["revision"]
