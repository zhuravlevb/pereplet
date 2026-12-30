"""Origins for the optional browser, independently checked again by the worker."""

import re
from urllib.parse import urlsplit


def canonical(url):
    u = urlsplit(url)
    host = u.hostname or ""
    local = host == "host.docker.internal"
    if (
        u.scheme not in ("http", "https")
        or not re.match(r"^https?://[a-zA-Z0-9.-]+(?::[0-9]+)?(?:[/?#]|$)", url, flags=re.I | re.ASCII)
        or not re.fullmatch(r"[a-z0-9][a-z0-9.-]*[a-z0-9]", host)
        or ".." in host
        or "@" in u.netloc
        or re.search(r"[\\\x00-\x20]", url)
        or (
            not local
            and any(
                host == suffix or host.endswith("." + suffix)
                for suffix in ("mediiia.ru", "hsedesign.ru", "localhost", "local", "internal")
            )
        )
        or u.port in {0, 22, 8765, 8790, 9222, 2375, 2376}
        or (not local and re.search(r"(?:^|\.)(?:\d+|0x[a-f0-9]+)$", host))
    ):
        raise ValueError("This origin is not available")
    if local and (u.port is None or u.port < 1024):
        raise ValueError("Select an explicit local website port")
    default = 80 if u.scheme == "http" else 443
    port = "" if u.port in (None, default) else f":{u.port}"
    return f"{u.scheme}://{host}{port}"
