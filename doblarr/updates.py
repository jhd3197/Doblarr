"""Whether a newer Doblarr release exists, asked of GitHub only when Settings asks.

The answer is cached for an hour and anything that goes wrong (offline, rate
limit, no release yet, a tag that is not a version) is "unknown", never an error.
"""

from __future__ import annotations

import re
from typing import Any

import requests

from . import __version__
from .cache import TTLCache

LATEST_URL = "https://api.github.com/repos/jhd3197/Doblarr/releases/latest"
RELEASES_URL = "https://github.com/jhd3197/Doblarr/releases"
TIMEOUT = 4.0
_cache = TTLCache(ttl=3600, max_size=1)


def _numbers(version: str) -> tuple[int, ...] | None:
    match = re.match(r"v?(\d+)\.(\d+)\.(\d+)", version.strip())
    return tuple(int(n) for n in match.groups()) if match else None


def _latest() -> str:
    """The latest release's tag; "" when GitHub cannot say."""
    try:
        resp = requests.get(LATEST_URL, timeout=TIMEOUT,
                            headers={"Accept": "application/vnd.github+json"})
        return str(resp.json().get("tag_name") or "") if resp.status_code == 200 else ""
    except (requests.RequestException, ValueError, AttributeError):
        return ""


def update_status() -> dict[str, Any]:
    """{current, latest, status: "current" | "available" | "unknown", url}."""
    latest = _cache.get("latest")
    if latest is None:
        latest = _latest()
        _cache.set("latest", latest)    # a failure is cached too: no retry storm
    mine, theirs = _numbers(__version__), _numbers(latest)
    status = "unknown" if mine is None or theirs is None else (
        "available" if theirs > mine else "current")
    return {"current": __version__, "latest": latest.removeprefix("v") if theirs else "",
            "status": status, "url": RELEASES_URL}
