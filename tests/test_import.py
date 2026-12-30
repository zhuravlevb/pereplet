"""History is optional for both folder and ZIP import. The default never silently loses it."""

import json
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

import pytest
from artwork import picture
from test_http import client, serve

from pereplet import portable
from pereplet.history import History
from pereplet.paths import ATTRIBUTES, ROOT, Problem


def pack(entries, wrapper=""):
    buffer = BytesIO()
    with ZipFile(buffer, "w") as archive:
        for name, content in entries.items():
            archive.writestr(wrapper + name, content)
        if wrapper:
            archive.writestr("__MACOSX/" + wrapper + "._project.json", b"Finder metadata")
            archive.writestr(".DS_Store", b"Folders")
    return buffer.getvalue()


def snapshot():
    return {
        "project.json": json.dumps({"version": 1, "title": "Проверка", "cover": "Обложка.jpg"}).encode(),
        "blocks.json": json.dumps(
            [
                {"id": "keep-9", "type": "heading", "text": "Афиша"},
                {"type": "image", "files": ["Экран.png"], "caption": "Сохранить дословно."},
            ]
        ).encode(),
        "sources/Заметки.txt": "Первые наброски".encode(),
        "assets/originals/Обложка.jpg": picture(),
        "assets/originals/Экран.png": (ROOT / "examples/field.png").read_bytes(),
    }


@pytest.mark.parametrize("wrapper", ["", "Моя работа/"])
@pytest.mark.parametrize("preserve", [True, False])
def test_plain_snapshot_generates_only_missing_files(studio, wrapper, preserve):
    before = snapshot()
    doc = studio.load_archive("one", pack(before, wrapper), preserve_history=preserve)
    assert doc["import_history"] == "created"
    assert doc["validation"]["valid"] and not doc["changed"]
    lib = ("one", doc["project_id"])
    path = Path(doc["path"])
    h = History(path)
    assert h.run("status", "--porcelain") == b""
    assert h.run("remote") == b""
    assert h.run("rev-list", "--count", "HEAD") == b"1\n"
    assert h.head() == doc["head"]
    assert doc["blocks"][0]["id"] == "keep-9" and doc["blocks"][1]["id"]
    assert doc["blocks"][1]["caption"] == "Сохранить дословно."
    for name, value in before.items():
        if name != "blocks.json":
            assert (path / name).read_bytes() == value
    assert (path / ".gitattributes").read_bytes() == ATTRIBUTES
    assert (path / "assets/catalog.json").is_file()
    assert (path / "assets/optimized/Экран.png").stat().st_size > 0
    assert studio.journal.links(*lib) == []
    archive = studio.export(*lib, doc["revision"])
    moved = studio.load_archive("two", archive)
    assert moved["import_history"] == "preserved" and moved["head"] == doc["head"]


def test_history_choice_cannot_mutate_the_source(studio):
    doc = studio.demo("one")
    lib = ("one", doc["project_id"])
    result = studio.update(*lib, doc["revision"], message="Новое название", title="Финал")
    archive = studio.export(*lib, result["revision"])
    with ZipFile(BytesIO(archive)) as full:
        stripped = pack({k: full.read(k) for k in full.namelist() if not k.startswith(".git/")})
    first = studio.load_archive("two", archive)
    fresh = studio.load_archive("two", archive, preserve_history=False)
    simple = studio.load_archive("two", stripped)
    assert [x["import_history"] for x in (first, fresh, simple)] == ["preserved", "restarted", "created"]
    assert studio.versions("two", first["project_id"]) == studio.versions(*lib)
    assert len(studio.versions(*lib)) == 2
    for new in [fresh, simple]:
        assert len(studio.versions("two", new["project_id"])) == 1
        assert new["head"] != result["head"]
        assert new["blocks"] == result["blocks"] and new["meta"] == result["meta"]
        assert new["validation"]["assets"] == result["validation"]["assets"]


@pytest.mark.parametrize("filename", ["project.json", "design.hse.json"])
def test_hse_json_without_git(filename, studio):
    before = (ROOT / "examples/first.hse.json").read_bytes()
    doc = studio.load_archive("one", pack({filename: before}))
    assert doc["meta"]["title"] == json.loads(before)["title"]
    assert doc["blocks"][0]["text"] == json.loads(before)["blocks"][0]["text"]
    assert (Path(doc["path"]) / "sources" / filename).read_bytes() == before


@pytest.mark.parametrize("extra", [".git/HEAD", ".git/", " .git/HEAD", ".git/logs/HEAD"])
def test_incomplete_history_is_not_lost_by_default(studio, extra):
    data = pack({**snapshot(), extra: b"invalid"})
    with pytest.raises(Problem):
        studio.load_archive("one", data)
    assert studio.projects("one") == []
    if not extra.startswith(" "):
        assert studio.load_archive("one", data, preserve_history=False)["import_history"] == "restarted"


@pytest.mark.parametrize(
    "bad",
    [
        "../working",
        "from/.git/hooks/pre-commit",
        "sources/../../bad.md",
        ".git/../escape",
        ".git/config/../bad",
    ],
)
def test_new_history_keeps_path_guards(studio, bad):
    with pytest.raises(Problem):
        studio.load_archive("one", pack({**snapshot(), bad: b"no"}), preserve_history=False)
    assert studio.projects("one") == []


def test_limits_apply_on_export_too(studio, monkeypatch):
    example = studio.demo("one")
    monkeypatch.setattr(portable, "MAX_CONTENT", example["bytes"] + 200)
    with pytest.raises(Problem):
        studio.export("one", example["project_id"], example["revision"])


def test_rest_all_three_paths(tmp_path):
    with serve(tmp_path) as (url, _), client(url) as api:
        prefix = "/api/libraries/test"

        def load(data, fields=None):
            reply = api.post(
                prefix + "/archive",
                files={"archive": ("example.zip", data, "application/zip")},
                data=fields or {},
            )
            assert reply.status_code == 200, reply.text[:250]
            return reply.json()

        initial = load(pack(snapshot()))
        assert initial["import_history"] == "created"
        project = prefix + "/projects/" + initial["project_id"]
        saved = (
            api.post(project + "/export", json={"revision": initial["revision"]}).raise_for_status().content
        )
        assert load(saved)["import_history"] == "preserved"
        assert load(saved, {"preserve_history": "false"})["import_history"] == "restarted"
        current = (
            api.post(project + "/export", json={"revision": initial["revision"], "include_history": False})
            .raise_for_status()
            .content
        )
        with ZipFile(BytesIO(current)) as archive:
            assert not any(n.startswith(".git") for n in archive.namelist())
            assert set(snapshot()) <= set(archive.namelist())
        assert load(current)["import_history"] == "created"
        assert len(api.get("/api/projects").json()) == 4
        assert (
            api.post(
                project + "/export", json={"revision": initial["revision"], "include_history": "false"}
            ).status_code
            == 422
        )


def test_current_export_has_no_deleted_content_and_cannot_bypass_dirty_check(studio):
    doc = studio.create("one", "Предварительное название", blocks=[{"type": "text", "text": "Афиша"}])
    lib = ("one", doc["project_id"])
    edited = studio.update(*lib, doc["revision"], message="Новое название", title="Готовая работа")
    data = studio.export(*lib, edited["revision"], include_history=False)
    with ZipFile(BytesIO(data)) as archive:
        assert not any("Предварительное".encode() in archive.read(n) for n in archive.namelist())
    new = studio.load_archive("two", data)
    assert new["meta"]["title"] == "Готовая работа" and new["blocks"] == edited["blocks"]
    assert len(studio.versions(*lib)) == 2
    (Path(doc["path"]) / "blocks.json").write_text("[]")
    with pytest.raises(Problem):
        studio.export(*lib, studio.status(*lib)["revision"], include_history=False)


def test_macos_names_keep_text_and_originals_in_zip_and_folder(studio):
    import unicodedata

    name = "Мой разворот..jpg"
    decomposed = unicodedata.normalize("NFD", name)
    assert name != decomposed
    author_caption = "Мои\u0306 макет  "
    raw = picture()
    meta = {"version": 1, "title": "Разворот", "cover": decomposed}
    blocks = [{"type": "image", "files": [decomposed], "caption": author_caption}]
    files = {
        "project.json": json.dumps(meta).encode(),
        "blocks.json": json.dumps(blocks).encode(),
        "assets/originals/" + decomposed: raw,
    }
    doc = studio.load_archive("one", pack(files, "Моя папка/"))
    assert doc["blocks"][0]["files"] == [name] and doc["meta"]["cover"] == name
    assert doc["blocks"][0]["caption"] == author_caption
    assert (Path(doc["path"]) / "assets/originals" / name).read_bytes() == raw
    # APFS can present decomposed working filenames even if the Git trees use NFC.
    with ZipFile(BytesIO(studio.export("one", doc["project_id"], doc["revision"]))) as full:
        paths = {unicodedata.normalize("NFD", k): full.read(k) for k in full.namelist()}
    restored = studio.load_archive("two", pack(paths))
    assert restored["import_history"] == "preserved" and restored["head"] == doc["head"]
    assert restored["blocks"] == doc["blocks"]
    legacy = {"version": 1, "title": "Разворот", "blocks": blocks}
    original = json.dumps(legacy).encode()
    pasted = studio.load_archive("two", pack({"test.hse.json": original, decomposed: raw}))
    assert pasted["blocks"][0]["files"] == [name]
    assert (Path(pasted["path"]) / "sources/test.hse.json").read_bytes() == original
    with pytest.raises(Problem):
        studio.load_archive("one", pack({**files, "assets/originals/" + name: raw}))
    assert len(studio.projects("one")) == 1
