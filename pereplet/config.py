from __future__ import annotations

import json
import os
import secrets
from dataclasses import dataclass
from pathlib import Path

from .paths import ROOT, Library, check_root, default_library, intersects, linked, require

EXTENSION_ORIGIN = "chrome-extension://necaefojobgkegmblkpimhdlhddfapbi"


def secret(folder: Path, name: str):
    file = folder / name
    require(not linked(file), "Нельзя читать секрет через ссылку")
    if not file.exists():
        folder.mkdir(parents=True, mode=0o700, exist_ok=True)
        with open(file, "x", encoding="ascii", opener=lambda path, flags: os.open(path, flags, 0o600)) as f:
            f.write(secrets.token_urlsafe(32) + "\n")
    key = file.read_text(encoding="ascii").strip()
    require(len(key) >= 32 and key.isprintable(), "Проверьте локальный ключ")
    return key


@dataclass(frozen=True)
class Settings:
    data: Path
    libraries: list[Library]
    api_key: str
    mcp_key: str
    source: Path | None = None
    port: int = 8765
    worker: str | None = None
    browser_key: str | None = None
    seed: bool = True

    @property
    def hosts(self):
        return [f"{host}:{self.port}" for host in ("127.0.0.1", "localhost", "[::1]")]

    @classmethod
    def load(cls):
        home = Path.home()
        config = Path(os.getenv("PEREPLET_CONFIG", home / ".config/pereplet")).expanduser().absolute()
        data = Path(os.getenv("PEREPLET_DATA", config / "data")).expanduser().absolute()
        source = os.getenv("HSEDESIGN_AGENTS_DIR")
        source = Path(source).expanduser().resolve() if source else ROOT.with_name("hsedesign-agents")
        require(
            not intersects(config, ROOT)
            and not intersects(config, source)
            and not intersects(data, ROOT)
            and not intersects(data, source),
            "Проверьте пути настроек и данных",
        )
        exclude = [ROOT, source, config, data]
        libs = []
        if value := os.getenv("PEREPLET_LIBRARIES"):
            for row in json.loads(value):
                root = check_root(Path(row["root"]), exclude)
                exclude.append(root)
                libs.append(Library(row["id"], root, row.get("host", str(root))))
        else:
            main = default_library(home, exclude, os.getenv("PEREPLET_HOME"))
            main.mkdir(parents=True, exist_ok=True)
            libs.append(Library("main", main, str(main)))
        worker = os.getenv("PEREPLET_BROWSER") or None
        return cls(
            data=data,
            libraries=libs,
            source=source,
            api_key=secret(config, "extension.key"),
            mcp_key=secret(config, "mcp.key"),
            browser_key=secret(config, "browser.key") if worker else None,
            worker=worker,
            port=int(os.getenv("PEREPLET_PORT", "8765")),
            seed=os.getenv("PEREPLET_DEMO", "1") == "1",
        )
