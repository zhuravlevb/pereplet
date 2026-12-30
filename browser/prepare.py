"""Build-time only. Fetch exactly the selected packages without running npm scripts.

The local (host) option needs no Node image. Reuse an existing Node when
available, otherwise extract only the private runtime for the selected OS.
"""

import base64
import hashlib
import io
import json
import re
import ssl
import sys
import tarfile
import urllib.request
from pathlib import Path, PurePosixPath

CLIENT = Path("/client")
CA = Path("/run/secrets/proxy_ca")
LIMIT = 80 * 1024 * 1024


def unpack(item, target, binary=None):
    url = item["resolved"]
    if not re.fullmatch(r"https://registry\.npmjs\.org/[a-z0-9.-]+/-/[a-z0-9._-]+\.tgz", url):
        raise ValueError("Invalid locked package")
    context = ssl.create_default_context(cafile=str(CA) if CA.exists() else None)
    with urllib.request.urlopen(url, context=context, timeout=100) as response:
        payload = response.read(LIMIT + 1)
    if (
        len(payload) > LIMIT
        or "sha512-" + base64.b64encode(hashlib.sha512(payload).digest()).decode() != item["integrity"]
    ):
        raise ValueError("Package checksum mismatch")
    print(url.rsplit("/", 1)[1], len(payload), "bytes")
    with tarfile.open(fileobj=io.BytesIO(payload), mode="r:gz") as archive:
        for info in archive:
            if not info.isfile():
                continue
            path = PurePosixPath(info.name).relative_to("package")
            if ".." in path.parts or "\\" in str(path) or ":" in str(path):
                raise ValueError("Unsafe path")
            if binary and str(path) not in (binary, "LICENSE", "LICENSE.md"):
                continue
            if not binary and path.parts[:1] == ("types",):
                continue
            dest = target / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            with archive.extractfile(info) as source, dest.open("xb") as out:
                while piece := source.read(1024 * 1024):
                    out.write(piece)
            dest.chmod(0o755 if binary == str(path) else 0o644)
    if binary and not (target / binary).is_file():
        raise ValueError("Private Node executable missing")


def main():
    platform = sys.argv[1]
    if platform == "installed":
        return
    if platform == "libraries":
        packages = json.loads(Path("package-lock.json").read_text())["packages"]
        for name in ("playwright-core", "ipaddr.js"):
            module = "node_modules/" + name
            unpack(packages[module], CLIENT / module)
    else:
        packages = json.loads(Path("runtime/package-lock.json").read_text())["packages"]
        pkg = packages["node_modules/node-" + ("bin-" if platform == "darwin-arm64" else "") + platform]
        unpack(pkg, CLIENT / "runtime", pkg["bin"]["node"])


if __name__ == "__main__":
    main()
