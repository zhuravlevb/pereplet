from pathlib import Path

import pytest

from pereplet.paths import Library
from pereplet.projects import Studio


@pytest.fixture
def studio(tmp_path: Path):
    libs = []
    for key in ["one", "two"]:
        path = tmp_path / ("Папка № " + key)
        path.mkdir()
        libs.append(Library(key, path, str(path)))
    return Studio(libs, tmp_path / "data")


@pytest.fixture
def created(studio):
    return studio.create("one", "Тест", blocks=[{"type": "text", "text": "Проверка"}])
