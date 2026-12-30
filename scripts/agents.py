"""Edit only the Pereplet entries in an explicitly approved local client profile."""

from __future__ import annotations

import json
import re
import shutil
import sys
import time
from pathlib import Path

import tomlkit

from pereplet.paths import ROOT, Problem, as_json, digest, linked, require, write_atomic

MCP = "http://127.0.0.1:8765/mcp"


def tree(folder):
    result = {}
    if folder.exists():
        require(folder.is_dir() and not linked(folder), "Проверьте папку скилла")
        for p in folder.rglob("*"):
            require(not linked(p), "В папке скилла есть ссылка")
            if p.is_file():
                result[p.relative_to(folder).as_posix()] = digest(p.read_bytes())
    return result


def checksum(value):
    return digest(json.dumps(value, ensure_ascii=False, sort_keys=True).encode())


def apply(client, action, config, folder, state, key):
    """The host copies just the selected config into a staging directory. The
    skill mount is limited to the exact target. No home or credential directory."""
    require(client in ("codex", "claude") and action in ("install", "remove"), "Проверьте команду")
    original = config.read_bytes() if config.exists() else b""
    text = original.decode("utf-8-sig")
    codex = client == "codex"
    config_name = "config.toml" if codex else ".claude.json"
    document = tomlkit.parse(text) if codex else json.loads(text or "{}")
    section = "mcp_servers" if codex else "mcpServers"
    require(
        isinstance(document, dict) and isinstance(document.get(section, {}), dict),
        "Проверьте настройки MCP",
    )
    servers = document.get(section, {})
    old = servers.get("pereplet")
    receipt = state / "clients" / (client + ".json")
    ownership = json.loads(receipt.read_text()) if receipt.exists() else {}
    saved = tree(folder)
    source = ROOT / "skills/pereplet"
    incoming = tree(source)
    require("SKILL.md" in incoming, "В комплекте нет SKILL.md")
    if not ownership:
        if action == "remove":
            return False
        require(
            not saved and old is None,
            "В этом профиле уже есть настройки Pereplet. Они остались без изменений.",
        )
    else:
        require(
            saved == ownership["files"] and old is not None and checksum(old) == ownership["record"],
            "Настройки или скилл изменились после установки. Сохраните локальные правки отдельно.",
        )
    auth = {"Authorization": "Bearer " + key}
    desired = {"url": MCP, "http_headers": auth} if codex else {"type": "http", "url": MCP, "headers": auth}
    if action == "install" and old == desired and incoming == saved:
        return False

    backup = state / "backups" / f"{client}-{time.time_ns()}"
    backup.mkdir(mode=0o700, parents=True, exist_ok=False)
    write_atomic(backup / config_name, original)
    if saved:
        shutil.copytree(folder, backup / "skill")
    if action == "remove":
        del document[section]["pereplet"]
        if not document[section] and ownership.get("new_section"):
            del document[section]
        new_receipt = None
    else:
        new = section not in document
        if new:
            document[section] = tomlkit.table() if codex else {}
        document[section]["pereplet"] = desired
        new_receipt = {
            "files": incoming,
            "record": checksum(desired),
            "new_section": ownership.get("new_section", new),
        }
    updated = (
        tomlkit.dumps(document) if codex else json.dumps(document, ensure_ascii=False, indent=2) + "\n"
    ).encode()
    if original.startswith(b"\xef\xbb\xbf"):
        updated = b"\xef\xbb\xbf" + updated
    require(
        (config.read_bytes() if config.exists() else b"") == original and tree(folder) == saved,
        "Профиль изменился. Pereplet ничего не записал.",
    )
    try:
        if new_receipt:
            for name in incoming:
                write_atomic(folder / name, (source / name).read_bytes())
        for name in saved:
            if not new_receipt or name not in incoming:
                (folder / name).unlink()
        write_atomic(config, updated)
        if new_receipt:
            write_atomic(receipt, as_json(new_receipt))
        else:
            receipt.unlink()
    except Exception:
        for name in incoming:
            if name not in saved:
                (folder / name).unlink(missing_ok=True)
        for name in saved:
            write_atomic(folder / name, (backup / "skill" / name).read_bytes())
        write_atomic(config, original)
        raise
    return True


if __name__ == "__main__":
    client, action, slot = sys.argv[1:]
    if not re.fullmatch(r"client\.[A-Za-z0-9]{8,32}", slot):
        sys.exit("Проверьте временную папку")
    state = Path("/state")
    try:
        changed = apply(
            client,
            action,
            state / "staging" / slot / client,
            Path("/skill"),
            state,
            (state / "keys/mcp.key").read_text().strip(),
        )
        print("Pereplet · " + ("настройки подготовлены" if changed else "изменений нет"))
    except (ValueError, OSError, Problem, RuntimeError) as ex:
        # Never print a parser exception containing an input line from a profile.
        sys.exit(str(ex) if isinstance(ex, Problem) else "Не удалось безопасно прочитать профиль")
