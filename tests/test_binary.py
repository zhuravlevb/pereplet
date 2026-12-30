import json
from pathlib import Path

import pytest
from asset_samples import fbx, mp3, silence, tetrahedron
from test_import import pack

from pereplet import media
from pereplet.paths import ORIGINAL_ATTRIBUTES, Problem, project_file


@pytest.mark.parametrize(
    ("name", "stream", "mime", "key", "value"),
    [
        ("Речь.WAV", silence(), "audio/wav", "duration_ms", 600),
        ("Запись.mp3", mp3(), "audio/mpeg", "sample_rate", 44100),
        ("Грани.glb", tetrahedron(), "model/gltf-binary", "meshes", 1),
        ("Сгиб.FBX", fbx(), "model/fbx", "model_version", "7400"),
    ],
)
def test_in_place_media(studio, name, stream, mime, key, value):
    meta = media.inspect_asset(name, stream)
    assert meta["mime"] == mime and meta[key] == value
    doc = studio.create(
        "one", "Звук и форма", blocks=[{"type": "text", "text": "Этюд"}], assets={name: stream}
    )
    lib = ("one", doc["project_id"])
    path = Path(doc["path"])
    assert (path / media.ORIGINAL / name).read_bytes() == stream
    assert not (path / media.COPY / name).exists()
    assert studio.file(*lib, name, optimized=False) == (stream, mime)
    assert studio.file(*lib, name) == (stream, mime)
    archive = studio.export(*lib, doc["revision"])
    moved = studio.load_archive("two", archive)
    assert moved["head"] == doc["head"]
    assert studio.file("two", moved["project_id"], name) == (stream, mime)
    with pytest.raises(Problem):
        project_file(media.COPY + name)
    (path / media.ORIGINAL / name).write_bytes(stream + b"extra")
    with pytest.raises(Problem) as issue:
        studio.file(*lib, name)
    assert issue.value.code == "stale_media"


def test_original_attributes_and_missing_catalog(studio):
    data = tetrahedron()
    archive = pack(
        {
            ".gitattributes": ORIGINAL_ATTRIBUTES,
            "project.json": json.dumps({"version": 1, "title": "Проекция"}),
            "blocks.json": "[]",
            media.ORIGINAL + "test.glb": data,
        }
    )
    doc = studio.load_archive("one", archive)
    assert (Path(doc["path"]) / ".gitattributes").read_bytes() == ORIGINAL_ATTRIBUTES
    assert studio.file("one", doc["project_id"], "test.glb")[0] == data


@pytest.mark.parametrize(
    ("name", "data"),
    [
        ("sound.mp3", silence()),
        ("sound.wav", mp3()),
        ("sound.mp3", mp3()[:-4]),
        ("sound.wav", silence()[:-1]),
        ("sound.mp3", b"ID3\x04\x00\x00\xff\x00\x00\x00" + mp3()),
        ("broken.fbx", b"FBXHeaderExtension:\n"),
        ("cube.glb", tetrahedron()[:-4]),
        ("mesh.glb", tetrahedron(images=[{"uri": "https://example.org/secret.jpg"}])),
        ("mesh.glb", tetrahedron(buffers=[{"uri": "../private", "byteLength": 144}])),
        ("mesh.glb", tetrahedron(meshes=[])),
        ("mesh.glb", tetrahedron(buffers=[None])),
        ("mesh.glb", tetrahedron(asset="not gltf")),
        ("../a.wav", silence()),
        ("bad.glb", fbx()),
        ("bad.fbx", tetrahedron()),
    ],
)
def test_bad_streams_and_external_dependencies(name, data):
    with pytest.raises(Problem):
        media.inspect_asset(name, data)
