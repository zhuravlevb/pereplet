import json
from io import BytesIO

import pytest
from PIL import Image

from pereplet import media, model
from pereplet.paths import ROOT, Problem, component, project_file


def test_upstream_roundtrip():
    doc = json.loads((ROOT / "examples/project.hse.json").read_text())
    fs = model.materialize(doc["title"], doc["blocks"])
    assets = list((ROOT / "examples").glob("*.png"))
    for path in assets:
        fs[media.ORIGINAL + path.name] = path.read_bytes()
    media.register(fs, [f.name for f in assets])
    assert model.legacy(fs) == doc
    report = model.enforce(fs)
    assert report["valid"] and report["uploads"] == report["blocks"] == 6
    assert len(report["assets"]) == 4
    for path in assets:
        assert fs[media.ORIGINAL + path.name] == path.read_bytes()
    fs[media.ORIGINAL + "field.png"] = (ROOT / "examples/books.png").read_bytes()
    assert model.validate(fs)["issues"][0]["code"] == "stale_media"


def test_animated():
    frames = [Image.new("RGBA", (90, 60), (0, 0, 0, 0)) for _ in range(3)]
    for i, frame in enumerate(frames):
        frame.paste("red", (10 + i * 10, 0, 20 + i * 10, 50))
    b = BytesIO()
    frames[0].save(
        b,
        format="GIF",
        append_images=frames[1:],
        loop=3,
        duration=[100, 200, 300],
        disposal=2,
        save_all=True,
        optimize=False,
    )
    copy, report = media.compressed("файл.gif", b.getvalue())
    assert report == media.inspect_image("файл.gif", b.getvalue())
    assert report["frames"] == 3 and report["duration_ms"] == 600
    assert report["loop"] == 3 and report["transparency"]
    assert len(copy) < len(b.getvalue())
    with pytest.raises(Problem):
        media.compressed("broken.gif", copy[:-2])


@pytest.mark.parametrize(
    "name", ["..", ".git", "a\\b.jpg", "aux.jpg", "CON", "C:x.png", "x ", "LPT2.png", "ab.", "a/b"]
)
def test_name(name):
    with pytest.raises(Problem):
        component(name)


@pytest.mark.parametrize(
    "name",
    [
        "../foo",
        "a/b.exe",
        "C:/file.png",
        "sources/.git/config",
        "assets/originals/../x.png",
        "sources/.env",
    ],
)
def test_rel(name):
    with pytest.raises(Problem):
        project_file(name)


@pytest.mark.parametrize(
    "bad",
    [
        {"type": "heading", "text": "🙂" * 401},
        {"type": "unknown"},
        {"type": "image", "files": ["../x.jpg"]},
        {"type": "text", "text": "<img>"},
        {"type": "text", "format": "html", "text": "<b onclick='bad'>a</b>"},
        {"type": "text", "format": "html", "text": "<b>x</em>"},
        {"type": "slider", "files": ["x.jpg"]},
        {"type": "text", "format": "html", "text": "&#70;"},
        {"type": "text", "text": "yes", "action": "send"},
    ],
)
def test_bad_block(bad):
    assert not model.validate(model.materialize("A", [bad]))["valid"]


def test_text():
    text = "  <h3>Раздел</h3>Пример <strong>такого</strong> текста.<br>\n"
    fs = model.materialize("Текст", [{"type": "text", "format": "html", "text": text}])
    assert model.validate(fs)["valid"]
    assert model.legacy(fs)["blocks"][0]["text"] == text


def test_markup_schema_and_adapter_share_one_corpus():
    samples = json.loads((ROOT / "tests/markup.json").read_text())
    assert model.TAG.pattern[1:-1] in model.BLOCKS["text_html"].schema["properties"]["text"]["pattern"]
    for valid, cases in ((True, samples["valid"] + model.HTML["examples"]), (False, samples["invalid"])):
        for text in cases:
            fs = model.materialize("Шрифт", [{"type": "text", "format": "html", "text": text}])
            assert model.validate(fs)["valid"] is valid, text
            if valid:
                assert model.legacy(fs)["blocks"][0]["text"] == text
