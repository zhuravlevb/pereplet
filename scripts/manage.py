"""Generate the Compose bind list from host-validated paths, without Docker access."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import unicodedata
from pathlib import Path, PurePosixPath, PureWindowsPath
from urllib.parse import urlsplit

from pereplet.config import secret
from pereplet.paths import ID, ROOT, Problem, as_json, linked, require, write_atomic


def folded(path):
    return unicodedata.normalize("NFC", path.as_posix().rstrip("/")).casefold() + "/"


def overlaps(x, y):
    a, b = folded(x), folded(y)
    return a.startswith(b) or b.startswith(a)


def valid_host(path, home, excluded):
    require(
        path.is_absolute()
        and path.parent != path
        and ".." not in path.parts
        and not folded(home).startswith(folded(path))
        and not re.search(r"[,\x00-\x1f]", str(path)),
        "Укажите полный путь к отдельной папке. Уберите запятые и управляющие символы.",
    )
    require(
        not any(overlaps(path, item) for item in excluded),
        f"Папка {path} пересекается с проектом, данными или другой библиотекой",
    )


def bind(host, target, readonly=False):
    return dict(
        type="bind", source=str(host), target=target, read_only=readonly, bind={"create_host_path": False}
    )


def registry(state):
    if not (state / "libraries.tsv").exists():
        return {}
    rows = [line.split("\t") for line in (state / "libraries.tsv").read_text().splitlines()]
    require(
        all(len(r) == 2 and ID.fullmatch(r[0]) for r in rows) and len({r[0] for r in rows}) == len(rows),
        "Проверьте локальный список библиотек",
    )
    return dict(rows)


def configure(args, state: Path, output: Path):
    path_type = PureWindowsPath if args.windows else PurePosixPath
    home, code, config, source = map(path_type, [args.home, args.code, args.config, args.source])
    valid_host(config, home, [source, code])
    excluded = [source, code, config]
    libs = registry(state)
    if not libs or args.explicit:
        libs["main"] = args.main
    if args.add:
        key = "lib-" + hashlib.sha256(folded(path_type(args.add)).encode()).hexdigest()[:10]
        libs[key] = args.add
    if args.remove:
        require(args.remove in libs and len(libs) > 1, "Оставьте хотя бы одну библиотеку. Проверьте ID.")
        del libs[args.remove]
    volumes = [bind(config / "data", "/data"), bind(config / "keys", "/config", True)]
    metadata = []
    for lid, host in libs.items():
        path = path_type(host)
        valid_host(path, home, excluded)
        excluded.append(path)
        root = "/libraries/" + lid
        online = lid not in args.offline or (lid == "main" and args.explicit) or args.add == host
        if online:
            volumes.append(bind(path, root))
        print(f"  {lid}    {host}" + ("" if online else "    (диск недоступен)"))
        metadata.append(dict(id=lid, host=host, root=root))
    browser_path = state / "browser.json"
    # Earlier releases wrote exactly this placeholder on first run. An
    # explicit "browser off" also recorded a mode, so it remains off.
    legacy_default = {"enabled": False, "origins": []}
    browser = json.loads(browser_path.read_text()) if browser_path.exists() else legacy_default
    require(isinstance(browser, dict), "Проверьте настройки браузера")
    if browser == legacy_default:
        browser = {"enabled": True, "mode": "local", "origins": []}
    if args.browser:
        browser["enabled"] = args.browser != "off"
        browser["mode"] = "local" if args.browser == "local" else "container"
        if browser["enabled"]:
            from pereplet.origins import canonical as check_origin

            browser["origins"] = []
            for origin in args.origin:
                u = urlsplit(origin)
                require(
                    not u.query and not u.fragment and u.path in ("", "/"),
                    "Укажите протокол, домен и порт сайта без пути к странице.",
                )
                browser["origins"].append(check_origin(origin))
    require(re.fullmatch(r"\d+:\d+", args.user), "Недопустимый UID или GID")
    for folder in ("data", "keys"):
        (state / folder).mkdir(exist_ok=True, mode=0o700)
    for name in ("extension.key", "mcp.key", "browser.key"):
        secret(state / "keys", name)
    mode = browser.get("mode", "container") if browser["enabled"] else ""
    require(mode in ("local", "container", ""), "Неизвестный режим браузера")
    app_env = {
        "PEREPLET_LIBRARIES": json.dumps(metadata, ensure_ascii=False),
        "PEREPLET_BROWSER": mode,
    }
    extra = {
        "services": {
            "app": {"volumes": volumes, "user": args.user, "environment": app_env},
            "browser": {
                "volumes": [bind(config / "keys" / "browser.key", "/config/browser.key", True)],
                "user": args.user,
                "environment": {"PEREPLET_BROWSER_ORIGINS": " ".join(browser["origins"])},
            },
        }
    }
    if args.ca:
        extra["secrets"] = {"proxy_ca": {"file": args.ca}}
        for value in extra["services"].values():
            value["build"] = {"secrets": ["proxy_ca"]}
    if args.prebuilt:
        for value in extra["services"].values():
            value.setdefault("build", {})["args"] = {"UI_SOURCE": "prebuilt"}
    for file in (ROOT / "dist").rglob("*"):
        if file.is_file():
            dst = output / file.relative_to(ROOT / "dist")
            require(not linked(dst) and not any(linked(p) for p in dst.parents), "Проверьте папку dist")
            write_atomic(dst, file.read_bytes())
    write_atomic(state / "libraries.tsv", "".join(k + "\t" + v + "\n" for k, v in libs.items()).encode())
    write_atomic(browser_path, as_json(browser))
    profile = {"container": "browser", "local": "local", "": "base"}[mode]
    write_atomic(state / "profile", (profile + "\n").encode())
    write_atomic(state / "mounts.json", as_json(extra).replace(b"$", b"$$"))


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    for field in ("home", "code", "config", "source", "main", "user"):
        cli.add_argument("--" + field, required=True)
    for field in ("add", "remove", "ca"):
        cli.add_argument("--" + field)
    cli.add_argument("--explicit", action="store_true")
    cli.add_argument("--prebuilt", action="store_true")
    cli.add_argument("--windows", action="store_true")
    cli.add_argument("--browser", choices=("on", "local", "off"))
    cli.add_argument("--offline", action="append", default=[])
    cli.add_argument("--origin", action="append", default=[])
    try:
        configure(cli.parse_args(), Path("/state"), Path("/output"))
    except (Problem, ValueError, OSError) as exc:
        cli.error(str(exc))
