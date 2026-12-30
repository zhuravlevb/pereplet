"""Create local release artifacts from checked-in files and the known UI outputs.

No network publication, no Docker registry push, no user folders. An optional
platform includes the compressed core so first launch can run offline.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
import os
import shutil
import stat
import subprocess
import tempfile
import zipfile
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "dist"
DEV = "pereplet-extension.zip"
STORE = "pereplet-chrome-web-store.zip"
VERSION = json.loads((ROOT / "package.json").read_bytes())["version"]


def read(*cmd):
    return subprocess.check_output(cmd, cwd=ROOT)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def write_zip(path, contents):
    """Use a stable root, timestamps and permissions, including executable start.sh."""
    with zipfile.ZipFile(path, "w", allowZip64=True) as archive:
        for name, data in sorted(contents.items()):
            item = zipfile.ZipInfo(name)
            item.create_system = 3
            mode = 0o755 if name.endswith("/start.sh") else 0o644
            item.external_attr = (stat.S_IFREG | mode) << 16
            method = zipfile.ZIP_STORED if name.endswith((".tar.gz", ".zip")) else zipfile.ZIP_DEFLATED
            archive.writestr(item, data, compress_type=method, compresslevel=8)
    with zipfile.ZipFile(path) as check:
        if check.testzip():
            raise ValueError(f"Damaged ZIP: {path.name}")
    return path


def sources():
    if read("git", "status", "--porcelain", "--untracked-files=no"):
        raise ValueError("Commit or set aside local edits before packaging")
    blob = read("git", "archive", "--format=zip", "HEAD")
    result = {}
    with zipfile.ZipFile(io.BytesIO(blob)) as archive:
        for item in archive.infolist():
            if item.is_dir():
                continue
            path = PurePosixPath(item.filename)
            if (
                stat.S_ISLNK(item.external_attr >> 16)
                or path.is_absolute()
                or set(path.parts)
                & {"..", ".git", "node_modules", ".venv", "test-results", ".env", "design"}
                or path.name.endswith((".key", ".pem"))
                or path.name == "PEREPLET_CODEX.md"
            ):
                raise ValueError(f"Unexpected release content: {path}")
            result[item.filename] = archive.read(item)
    return result


def distribution():
    """Only take the manifest's release bundle. Ignore experimental builds in dist."""
    result = {name: (OUT / name).read_bytes() for name in (DEV, STORE, "renderer/preview.js")}
    with zipfile.ZipFile(OUT / DEV) as local, zipfile.ZipFile(OUT / STORE) as store:
        manifest = json.loads(local.read("manifest.json"))
        for name in local.namelist():
            data = local.read(name)
            if data != (OUT / "extension" / name).read_bytes():
                raise ValueError(f"Unpacked extension differs: {name}")
            result["extension/" + name] = data
            if name != "manifest.json" and data != store.read(name):
                raise ValueError("Store and dev archive differ")
        if (
            manifest["manifest_version"] != 3
            or manifest["version"] != VERSION
            or set(local.namelist()) != set(store.namelist())
            or not manifest.pop("key", None)
            or manifest != json.loads(store.read("manifest.json"))
        ):
            raise ValueError("Invalid extension packages")
    return {"prebuilt/" + key: value for key, value in result.items()}


def build_id(files, arch):
    # Documentation edits should not force users to reload the application.
    relevant = {
        name: sha(content)
        for name, content in files.items()
        if name in ("Dockerfile", ".dockerignore", "requirements.txt")
        or name.startswith(("prebuilt/", "pereplet/", "examples/", "scripts/", "skills/", "third_party/"))
    }
    return sha(json.dumps([VERSION, arch, relevant], sort_keys=True).encode())


def runtime(files, arch, *, cache_only=False):
    key = build_id(files, arch)
    tag = f"pereplet-local:{VERSION}-{arch}"
    name = f"images/app-linux-{arch}"
    with tempfile.TemporaryDirectory() as temp:
        base = Path(temp)
        tree = base / "source"
        if not cache_only:
            for filename, content in files.items():
                target = tree / filename
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(content)
            cmd = [
                "docker",
                "buildx",
                "build",
                "--load",
                "--platform",
                f"linux/{arch}",
                "--target",
                "app",
                "--build-arg",
                "UI_SOURCE=prebuilt",
                "--build-arg",
                "PEREPLET_BUILD_ID=" + key,
                "-t",
                tag,
            ]
            if ca := os.getenv("PEREPLET_BUILD_CA"):
                cmd.extend(["--secret", "id=proxy_ca,src=" + ca])
            subprocess.run([*cmd, str(tree)], cwd=ROOT, check=True)
        meta = json.loads(read("docker", "image", "inspect", tag))[0]
        if (
            meta["Os"] != "linux"
            or meta["Architecture"] != arch
            or meta["Config"]["Labels"].get("pereplet_build") != key
        ):
            raise ValueError(f"Build a fresh {arch} image before packaging")
        image = base / "app.tar.gz"
        with (
            image.open("wb") as target,
            gzip.GzipFile(filename="", mode="wb", fileobj=target, compresslevel=6, mtime=0) as stream,
        ):
            with subprocess.Popen(["docker", "image", "save", tag], stdout=subprocess.PIPE) as proc:
                shutil.copyfileobj(proc.stdout, stream, 1024 * 1024)
                if proc.wait():
                    raise RuntimeError("Unable to save Docker image")
        data = image.read_bytes()
        print(tag, meta["Size"], "bytes, gzip", len(data), flush=True)
        return {name + ".tar.gz": data, name + ".sha256": f"{sha(data)} {key}\n".encode()}


def root(files):
    return {"Pereplet/" + name: data for name, data in files.items()}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--platform", choices=("amd64", "arm64"), action="append", default=[])
    cli.add_argument("--cache-only", action="store_true", help="Re-use images after documentation edits")
    opts = cli.parse_args()
    files = sources()
    subprocess.run(["node", "scripts/build.mjs"], cwd=ROOT, check=True)
    skill = {
        key.removeprefix("skills/"): data
        for key, data in files.items()
        if key.startswith("skills/pereplet/")
    }
    if "pereplet/SKILL.md" not in skill:
        raise ValueError("Missing skill")
    archives = [
        OUT / DEV,
        OUT / STORE,
        write_zip(OUT / "pereplet-source.zip", root(files)),
        write_zip(OUT / "pereplet-skill.zip", skill),
    ]
    ready = files | distribution()
    archives.append(write_zip(OUT / f"Pereplet-{VERSION}.zip", root(ready)))
    for arch in dict.fromkeys(opts.platform):
        bundled = runtime(ready, arch, cache_only=opts.cache_only)
        archives.append(write_zip(OUT / f"Pereplet-{VERSION}-{arch}.zip", root(ready | bundled)))
    for name in ("pereplet-example.zip", "pereplet-example-git.zip"):
        if (OUT / name).is_file():
            archives.append(OUT / name)
    lines = []
    for path in sorted(archives):
        print(path.name, path.stat().st_size, "bytes")
        lines.append(f"{sha(path.read_bytes())}  {path.name}\n")
    (OUT / "SHA256SUMS").write_bytes("".join(lines).encode("ascii"))


if __name__ == "__main__":
    main()
