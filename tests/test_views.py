"""Regression tests for the preview cache and its boundary with writes."""

import os
from pathlib import Path

import pytest

from pereplet import media
from pereplet.history import History
from pereplet.paths import ROOT, Problem
from pereplet.views import ReadCache


def test_cache_returns_independent_json_and_enforces_budget():
    cache = ReadCache(budget=12)
    obj = {"a": [1]}
    cache.put("x", obj)
    obj["a"].append(2)
    copy = cache.get("x")
    copy["a"].clear()
    assert cache.get("x") == {"a": [1]}
    cache.put("y", [1234])
    assert cache.get("x") is None
    cache.put("y", [1])
    cache.put("z", [2])
    cache.put("large", "a" * 20)
    assert cache.get("large") is None
    assert cache.size == 6 and cache.get("y") == [1]


def test_external_edits_and_git_index_invalidate_views(studio, created):
    ref = ("one", created["project_id"])
    path = Path(created["path"])
    first = studio.get(*ref)
    first["blocks"].clear()
    assert studio.get(*ref)["blocks"] == created["blocks"]
    assert studio.projects("one")[0]["title"] == "Тест"
    assert studio.compare(*ref, created["head"])["paths"] == []
    meta = path / "project.json"
    old = meta.stat()
    meta.write_text(meta.read_text().replace("Тест", "План"))
    os.utime(meta, ns=(old.st_atime_ns, old.st_mtime_ns))
    assert meta.stat().st_size == old.st_size
    edited = studio.get(*ref)
    assert edited["meta"]["title"] == "План"
    assert studio.projects("one")[0]["title"] == "План"
    assert studio.compare(*ref, created["head"])["paths"] == ["project.json"]
    assert not edited["staged"] and edited["unstaged"] == ["project.json"]
    History(path).run("add", "project.json")
    assert studio.get(*ref)["staged"] == ["project.json"]
    with pytest.raises(Problem) as ex:
        studio.update(*ref, created["revision"], title="Чужая правка", message="Изменить")
    assert ex.value.code == "stale"
    assert "План" in meta.read_text()


def test_history_change_and_unsafe_paths_are_not_hidden(studio, created):
    ref = ("one", created["project_id"])
    path = Path(created["path"])
    assert len(studio.versions(*ref)) == 1
    updated = studio.update(*ref, created["revision"], title="Другое", message="Правка")
    assert studio.versions(*ref)[0]["sha"] == updated["head"]
    assert studio.get(*ref)["meta"]["title"] == "Другое"
    hist = History(path)
    hist.run("update-ref", "refs/heads/main", created["head"], updated["head"])
    assert studio.versions(*ref)[0]["sha"] == created["head"]
    assert studio.get(*ref)["head"] == created["head"]
    marker = path / ".git" / "MERGE_HEAD"
    marker.write_text(created["head"])
    with pytest.raises(Problem) as ex:
        studio.get(*ref)
    assert ex.value.code == "unsafe_git"
    marker.unlink()
    assert studio.get(*ref)["blocks"]
    link = path / "sources" / "forbidden.txt"
    link.symlink_to(path / "blocks.json")
    with pytest.raises(Problem) as ex:
        studio.get(*ref)
    assert ex.value.code == "path"
    assert studio.projects("one")[0].get("error")
    link.unlink()
    (path / ".git" / "objects" / "bad").symlink_to(path / "blocks.json")
    with pytest.raises(Problem) as ex:
        studio.versions(*ref)
    assert ex.value.code == "unsafe_git"


def test_media_reads_check_actual_bytes_and_revision(studio, monkeypatch):
    doc = studio.demo("one")
    ref = ("one", doc["project_id"])
    folder = Path(doc["path"])
    name = "field.png"
    rev = studio.get(*ref)["revision"]
    saved = studio.file(*ref, name, revision=rev)
    assert studio.file(*ref, name, doc["head"]) == saved
    # Even on a cache hit a mismatched file must not cross the API boundary.
    with monkeypatch.context() as m:
        m.setattr("pereplet.views.read_file", lambda path: b"wrong bytes")
        with pytest.raises(Problem) as ex:
            studio.file(*ref, name, revision=rev)
        assert ex.value.code == "stale"
    (folder / media.ORIGINAL / name).write_bytes((ROOT / "examples/print.png").read_bytes())
    with pytest.raises(Problem) as ex:
        studio.file(*ref, name, revision=rev)
    assert ex.value.code == "stale"
    with pytest.raises(Problem) as ex:
        studio.file(*ref, name)
    assert ex.value.code == "stale_media"
    assert studio.file(*ref, name, doc["head"]) == saved


def test_inspections_reuse_only_successes_and_still_check_limits(monkeypatch):
    data = (ROOT / "examples/field.png").read_bytes()
    decode = media._decode_image
    calls = []

    def count(*args):
        calls.append(args[0])
        return decode(*args)

    monkeypatch.setattr(media, "_decode_image", count)
    monkeypatch.setattr(media, "_inspections", type(media._inspections)())
    info = media.inspect_image("first.png", data, transport=False)
    info["width"] = 0
    assert media.inspect_image("second.png", data)["width"] > 0
    assert calls == ["first.png"]
    for bad in ["a.jpg", "b.jpg"]:
        with pytest.raises(Problem, match=bad):
            media.inspect_image(bad, data)
    assert calls == ["first.png", "a.jpg", "b.jpg"]
    monkeypatch.setattr(media, "MAX_TRANSFER", len(data) - 1)
    with pytest.raises(Problem) as ex:
        media.inspect_image("third.png", data)
    assert ex.value.code == "weight"
