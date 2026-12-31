from __future__ import annotations

import json
import os
import stat
import subprocess
from types import SimpleNamespace

import pytest
import tomlkit

from pereplet.config import Settings, secret
from pereplet.paths import ROOT, Problem, write_atomic
from scripts.agents import apply, tree
from scripts.manage import configure, registry

KEY = "temporary-profile-credential-for-tests"


@pytest.mark.parametrize("client", ["codex", "claude"])
@pytest.mark.parametrize("existing", [False, True])
def test_add_and_remove_only_our_entries(tmp_path, client, existing):
    codex = client == "codex"
    initial = (
        (
            '# Keep this comment\nmodel = "local"\n[mcp_servers.other]\nurl = "http://localhost:9001"\n'
            if codex
            else '{"theme":"dark","mcpServers":{"other":{"command":"local"}}}'
        )
        if existing
        else ""
    )
    section = "mcp_servers" if codex else "mcpServers"
    path = tmp_path / ("config.toml" if codex else ".claude.json")
    target = tmp_path / "client/skills/pereplet"
    state = tmp_path / "state"
    if existing:
        path.write_text(initial)

    def read(raw):
        return json.loads(raw or "{}") if not codex else tomlkit.parse(raw).unwrap()

    assert apply(client, "install", path, target, state, KEY)
    backup = next((state / "backups").iterdir()) / path.name
    assert backup.read_text() == initial
    content = path.read_text()
    original = read(initial)
    doc = read(content)
    item = doc[section]["pereplet"]
    assert item["url"] == "http://127.0.0.1:8765/mcp"
    assert item["http_headers" if codex else "headers"]["Authorization"] == "Bearer " + KEY
    if existing and codex:
        assert "# Keep this comment" in content
    assert tree(target) == tree(ROOT / "skills/pereplet")
    assert KEY not in (state / "clients" / f"{client}.json").read_text()
    assert not apply(client, "install", path, target, state, KEY)
    assert path.read_text() == content
    assert len(list((state / "backups").iterdir())) == 1
    assert apply(client, "remove", path, target, state, KEY)
    assert not tree(target)
    assert read(path.read_text()) == original
    assert KEY not in path.read_text()
    assert not apply(client, "remove", path, target, state, KEY)


@pytest.mark.parametrize("change", ["skill", "settings", "new", "link"])
def test_profile_ownership_checks(tmp_path, change):
    path = tmp_path / "config.toml"
    folder = tmp_path / "skill"
    state = tmp_path / "state"
    path.write_text('name = "Аня"\n')
    outside = tmp_path / "owner.txt"
    outside.write_text("личный текст")
    if change == "new":
        path.write_text('[mcp_servers.pereplet]\nurl="http://localhost:1234"')
    else:
        apply("codex", "install", path, folder, state, KEY)
        if change == "skill":
            (folder / "SKILL.md").write_text("Edited after installation")
        if change == "settings":
            path.write_text(path.read_text().replace(KEY, "edited"))
        if change == "link":
            (folder / "extra").symlink_to(outside)
    before = path.read_bytes()
    with pytest.raises(Problem):
        apply("codex", "install" if change == "new" else "remove", path, folder, state, KEY)
    assert before == path.read_bytes()
    assert outside.read_text() == "личный текст"


def options(**kwargs):
    return SimpleNamespace(
        **(
            {
                "user": "1000:1000",
                "windows": False,
                "prebuilt": False,
                "home": "/users/student",
                "code": "/users/student/work/pereplet",
                "source": "/users/student/work/hsedesign-agents",
                "config": "/users/student/.config/pereplet",
                "main": "/users/student/Pereplet",
                "explicit": False,
                "offline": [],
                "add": None,
                "remove": None,
                "browser": None,
                "ca": None,
                "origin": [],
            }
            | kwargs
        )
    )


@pytest.fixture
def settings(tmp_path, monkeypatch):
    state = tmp_path / "host"
    out = tmp_path / "dist"
    state.mkdir()
    ui = tmp_path / "app"
    (ui / "dist/extension").mkdir(parents=True)
    (ui / "dist/extension/manifest.json").write_text("{}")
    monkeypatch.setattr("scripts.manage.ROOT", ui)

    def run(**kwargs):
        configure(options(**kwargs), state, out)
        return json.loads((state / "mounts.json").read_text())

    return run, state, out


def test_private_mount_list_and_profile_switch(settings):
    run, state, out = settings
    sessions = []
    for _ in range(2):
        config = run()
        names = sorted((state / "keys").glob("*.key"))
        assert len(names) == 3
        sessions.append([p.read_bytes() for p in names])
        assert all(key.strip() not in (state / "mounts.json").read_bytes() for key in sessions[-1])
        assert config["services"]["app"]["environment"]["PEREPLET_BROWSER"] == "local"
        assert (state / "profile").read_text().strip() == "local"
        assert json.loads((state / "browser.json").read_bytes()) == {
            "enabled": True,
            "mode": "local",
            "origins": [],
        }
    assert sessions[0] == sessions[1] and len(set(sessions[0])) == 3
    assert (out / "extension/manifest.json").read_text() == "{}"
    second = "/mnt/Art/Дизайн и код"
    config = run(add=second, browser="on", origin=["http://host.docker.internal:4173"])
    ids = registry(state)
    assert len(ids) == 2
    extra = next(k for k in ids if k != "main")
    app = config["services"]["app"]
    worker = config["services"]["browser"]
    assert worker["environment"]["PEREPLET_BROWSER_ORIGINS"] == "http://host.docker.internal:4173"
    assert len(worker["volumes"]) == 1
    assert worker["volumes"][0]["target"] == "/config/browser.key" and worker["volumes"][0]["read_only"]
    assert set(v["target"] for v in app["volumes"]) == {
        "/data",
        "/config",
        "/libraries/main",
        "/libraries/" + extra,
    }
    offline = run(offline=[extra])
    assert (state / "profile").read_text().strip() == "browser"
    assert len(offline["services"]["app"]["volumes"]) == 3
    assert any(
        row["host"] == second
        for row in json.loads(offline["services"]["app"]["environment"]["PEREPLET_LIBRARIES"])
    )
    run(remove=extra, browser="off")
    assert (state / "profile").read_text().strip() == "base"
    assert not run()["services"]["app"]["environment"]["PEREPLET_BROWSER"]
    assert list(registry(state)) == ["main"]
    with pytest.raises(Problem):
        run(remove="main")


def test_migrate_only_the_old_browser_default(settings):
    run, state, _ = settings
    config = state / "browser.json"
    config.write_text('{"origins":[],"enabled":false}')
    assert run()["services"]["app"]["environment"]["PEREPLET_BROWSER"] == "local"
    assert json.loads(config.read_text())["origins"] == []
    for saved, mode in [
        ({"enabled": False, "mode": "container", "origins": []}, ""),
        ({"enabled": False, "origins": ["https://example.org"]}, ""),
        ({"enabled": True, "origins": []}, "container"),
        ({"enabled": True, "mode": "local", "origins": ["https://example.org"]}, "local"),
    ]:
        config.write_text(json.dumps(saved))
        assert run()["services"]["app"]["environment"]["PEREPLET_BROWSER"] == mode
        assert json.loads(config.read_text()) == saved


def test_windows_case_and_spaces(settings):
    run, state, _ = settings
    opts = dict(
        windows=True,
        home=r"C:\Users\Аня",
        code=r"C:\Users\Аня\pereplet",
        source=r"C:\work\hsedesign-agents",
        config=r"C:\Users\Аня\.config\pereplet",
        main=r"C:\Users\Аня\Pereplet Projects",
    )
    cfg = run(**opts, add=r"D:\Мои работы")
    assert cfg["services"]["app"]["environment"]["PEREPLET_BROWSER"] == "local"
    assert cfg["services"]["app"]["volumes"][-1]["source"] == r"D:\Мои работы"
    saved = registry(state)
    for conflict in [
        r"C:\users\АНЯ\Pereplet",
        r"C:\work",
        r"C:\Users",
        r"C:\Users\Аня\.config",
        r"D:\мои работы\Дочерняя",
        r"\\server\share",
    ]:
        with pytest.raises(Problem):
            run(**{**opts, "main": conflict}, explicit=True)
    assert registry(state) == saved


@pytest.mark.parametrize(
    "bad",
    [
        "/",
        "/users",
        "/users/student",
        "/users/student/work",
        "/users/student/WORK/Pereplet",
        "/users/student/Pereplet/assets",
        "/mnt/../etc",
        "relative",
        "/tmp/,name",
        "/tmp/tab\tname",
    ],
)
def test_profile_rejects_bad_mounts(bad, settings):
    run, state, _ = settings
    run()
    before = (state / "mounts.json").read_bytes()
    with pytest.raises(Problem):
        run(add=bad)
    assert (state / "mounts.json").read_bytes() == before


def test_private_key_generation_and_symlink(tmp_path, monkeypatch):
    cfg = tmp_path / "cfg"
    monkeypatch.setenv("PEREPLET_CONFIG", str(cfg))
    monkeypatch.setenv("PEREPLET_HOME", str(tmp_path / "works"))
    for name in ("PEREPLET_DATA", "PEREPLET_LIBRARIES", "PEREPLET_BROWSER", "HSEDESIGN_AGENTS_DIR"):
        monkeypatch.delenv(name, raising=False)
    first, second = Settings.load(), Settings.load()
    assert first.api_key == second.api_key and first.mcp_key == second.mcp_key
    assert first.api_key != first.mcp_key
    if os.name != "nt":
        assert stat.S_IMODE((cfg / "extension.key").stat().st_mode) == 0o600
    (cfg / "bad.key").symlink_to(cfg / "extension.key")
    with pytest.raises(Problem):
        secret(cfg, "bad.key")
    linked = tmp_path / "link"
    linked.symlink_to(cfg, target_is_directory=True)
    with pytest.raises(Problem):
        write_atomic(linked / "not-created/subpath", b"1234")
    assert not (cfg / "not-created").exists()


@pytest.mark.skipif(os.name == "nt", reason="Bash launcher")
def test_launcher_rejects_overlap_before_writes(tmp_path):
    source = tmp_path / "source"
    source.mkdir()
    link = tmp_path / "source-ref"
    link.symlink_to(source, target_is_directory=True)
    env = {
        **os.environ,
        "HOME": str(tmp_path),
        "PEREPLET_HOME": str(link / "private"),
        "HSEDESIGN_AGENTS_DIR": str(source),
        "PEREPLET_CONFIG": str(tmp_path / "config"),
    }
    result = subprocess.run([ROOT / "start.sh"], capture_output=True, env=env, cwd=tmp_path)
    assert result.returncode and "пересекается" in result.stderr.decode()
    assert not any(source.iterdir()) and not (tmp_path / "config").exists()


def test_skill_references_are_installed():
    root = ROOT / "skills/pereplet"
    text = (root / "SKILL.md").read_text()
    assert text.startswith("---\nname: pereplet\n")
    assert all(
        value in text
        for value in ("upload_cover", "preview_cover", "set_background", "JPEG", "1140 × 1600")
    )
    ref = (root / "references/blocks.md").read_text()
    schema = json.loads((root / "references/project.schema.json").read_text())
    for item in schema["properties"]["blocks"]["items"]["oneOf"]:
        assert "`" + item["properties"]["type"]["const"] + "`" in ref
    for marks in ("type1", "type2", "type3"):
        assert marks in ref and marks in text
    for name in ("permissions", "editing", "blocks", "examples", "appearance"):
        assert f"(references/{name}.md)" in text and (root / "references" / (name + ".md")).is_file()
    assert all(
        step in text
        for step in ("get_status", "validate_project", "save_version", "list_versions", "base_revision")
    )


def test_local_browser_prebuilt_and_explicit_origins(settings):
    run, state, _ = settings
    site = "https://example.org"
    cfg = run(prebuilt=True, browser="local", origin=[site + ":443/", "http://host.docker.internal:3000"])
    services = cfg["services"]
    assert (state / "profile").read_text().strip() == "local"
    assert services["app"]["environment"]["PEREPLET_BROWSER"] == "local"
    assert services["app"]["build"]["args"]["UI_SOURCE"] == "prebuilt"
    before = (state / "browser.json").read_bytes()
    assert json.loads(before)["origins"] == [site, "http://host.docker.internal:3000"]
    assert run()["services"]["app"]["environment"]["PEREPLET_BROWSER"] == "local"
    for blocked in ("https://hsedesign.ru", "https://example.org/a", "http://127.0.0.1:8765"):
        with pytest.raises((ValueError, Problem)):
            run(browser="local", origin=[blocked])
        assert (state / "browser.json").read_bytes() == before
    assert not run(browser="off")["services"]["app"]["environment"]["PEREPLET_BROWSER"]


@pytest.mark.skipif(os.name == "nt", reason="Bash launcher")
@pytest.mark.parametrize("answer", ["n", "y"])
def test_profile_cancel_and_failure_do_not_leave_temporary_secrets(tmp_path, answer):
    profile = tmp_path / ".codex/config.toml"
    profile.parent.mkdir()
    original = b'# private test data\nmodel="local"\n'
    profile.write_bytes(original)
    # The helper only ever sees a temporary slot. Simulate a failing installer.
    harness = """
        set -eu
        home=$HOME
        config="$HOME/state"
        agent_action=install
        agent_client=codex
        isolated=(false)
        canonical_folder(){ echo "$1"; }
        guard(){ true; }
        fail(){ exit 2; }
        source "$1"
    """
    result = subprocess.run(
        ["bash", "-c", harness, "test", str(ROOT / "scripts/agents.sh")],
        env={"PATH": os.environ["PATH"], "HOME": str(tmp_path)},
        cwd=tmp_path,
        input=(answer + "\n").encode(),
        capture_output=True,
        timeout=10,
    )
    assert (result.returncode == 0) == (answer == "n")
    assert profile.read_bytes() == original
    assert b"private test data" not in result.stdout + result.stderr
    assert not list((tmp_path / "state/staging").glob("*"))
    if answer == "n":
        assert not (tmp_path / "state").exists() and not (tmp_path / ".agents").exists()


@pytest.mark.skipif(os.name == "nt", reason="Bash launcher")
@pytest.mark.parametrize(
    ("args", "profile", "fail", "launch", "ok"),
    [
        ([], "local", "", True, True),
        (["start"], "local", "", True, True),
        (["start"], "base", "", False, True),
        (["browser", "off"], "base", "", False, True),
        (["browser", "on"], "browser", "", False, True),
        (["browser", "local"], "local", "", True, True),
        (["start"], "local", "build", False, True),
        (["start"], "local", "node", True, True),
        (["browser", "local"], "local", "node", True, False),
        (["library", "add", "/tmp/export"], "local", "", False, True),
    ],
)
def test_launcher_starts_local_worker_after_server(tmp_path, args, profile, fail, launch, ok):
    import shutil

    app = tmp_path / "Приложение с пробелами"
    app.mkdir()
    shutil.copy2(ROOT / "start.sh", app / "start.sh")
    docker = tmp_path / "docker"
    docker.write_text("""#!/bin/bash
echo "docker $*" >> "$HOME/calls"
case "$*" in
  run*) echo "$PROFILE" > "$HOME/config/profile" ;;
  "build --target native-worker"*) [[ "$FAIL" != build ]] || exit 7 ;;
esac
""")
    node = tmp_path / "node"
    node.write_text("""#!/bin/bash
[[ "$1" != -e ]] || exit 0
echo "node $*" >> "$HOME/calls"
[[ "$#" = 3 && "$2" = --start-local && "$3" = "$HOME/config" && "$FAIL" != node ]]
""")
    for binary in (docker, node):
        binary.chmod(0o755)
    if args[:2] == ["library", "add"]:
        args = [*args[:2], str(tmp_path / "extra")]
    result = subprocess.run(
        [str(app / "start.sh"), *args],
        cwd=tmp_path,
        env=dict(
            HOME=str(tmp_path),
            PEREPLET_CONFIG=str(tmp_path / "config"),
            PATH=str(tmp_path) + os.pathsep + os.environ["PATH"],
            PROFILE=profile,
            FAIL=fail,
        ),
        stdin=subprocess.DEVNULL,
        capture_output=True,
        timeout=10,
    )
    assert (result.returncode == 0) == ok, result.stderr
    calls = (tmp_path / "calls").read_text()
    assert ("node " in calls) == launch
    if launch:
        assert calls.index(" up -d ") < calls.index("--target native-worker") < calls.index("--start-local")
    if fail and ok:
        assert "запущен без проверки" in result.stderr.decode()


@pytest.mark.skipif(os.name == "nt", reason="Bash launcher")
@pytest.mark.parametrize("scenario", ["cold", "cached", "broken", "other_platform"])
def test_offline_installer_needs_no_builder(tmp_path, scenario):
    import shutil
    from hashlib import sha256

    app = tmp_path / "Поставка"
    (app / "prebuilt/extension").mkdir(parents=True)
    (app / "prebuilt/extension/manifest.json").write_text("{}")
    image = app / "images"
    image.mkdir()
    digest = sha256(b"image").hexdigest()
    marker = "a" * 64
    (image / "app-linux-amd64.tar.gz").write_bytes(b"image" if scenario != "broken" else b"incomplete")
    (image / "app-linux-amd64.sha256").write_text(f"{digest} {marker}\n")
    shutil.copy2(ROOT / "start.sh", app / "start.sh")
    fake = tmp_path / "docker"
    fake.write_text("""#!/bin/bash
echo "$*" >> "$HOME/calls"
case "$*" in
  "info --format {{.Architecture}}") echo "$ARCH" ;;
  "image inspect"*) [[ -e "$HOME/loaded" ]] || exit 1; echo "$MARKER" ;;
  "image load"*) touch "$HOME/loaded" ;;
  run*) echo base > "$HOME/config/profile" ;;
  build*) exit 7 ;;
esac
""")
    fake.chmod(0o755)
    if scenario == "cached":
        (tmp_path / "loaded").touch()
    run = subprocess.run(
        [str(app / "start.sh"), "start"],
        cwd=tmp_path,
        env={
            "HOME": str(tmp_path),
            "PEREPLET_CONFIG": str(tmp_path / "config"),
            "PATH": str(tmp_path) + os.pathsep + os.environ["PATH"],
            "MARKER": marker,
            "ARCH": "arm64" if scenario == "other_platform" else "x86_64",
        },
        timeout=10,
        capture_output=True,
    )
    calls = (tmp_path / "calls").read_text().splitlines()
    assert not any(line.startswith("build") for line in calls)
    assert sum(line.startswith("image load") for line in calls) == int(scenario == "cold")
    if scenario in ("broken", "other_platform"):
        assert run.returncode and not any(line.startswith("run") for line in calls)
    else:
        assert run.returncode == 0, run.stderr
        assert any(line.startswith("image tag") for line in calls)
        assert any(line.startswith("run") and "--prebuilt" in line for line in calls)
