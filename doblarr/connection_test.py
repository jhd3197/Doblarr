"""Try a service address from Settings before it is saved.

One cheap status call through the service's own client, with a short timeout
and no retries. The answer is `{ok, message}`; it never carries the secret or
the service's response body.
"""

from __future__ import annotations

from typing import Any
from urllib.parse import urlsplit

from .clients.marcarr import MarcarrClient
from .clients.plex import PlexClient
from .clients.radarr import RadarrClient
from .clients.sonarr import SonarrClient
from .clients.voicebox import VoiceboxClient
from .clients.voicestudio import VoiceStudioClient
from .config import Config, is_mask
from .errors import ArrClientError, ConfigError, InvalidSettings, NotFoundError

TIMEOUT = 5.0   # seconds; one attempt

# service -> (display name, config section, URL key, secret key or None)
SERVICES: dict[str, tuple[str, str, str, str | None]] = {
    "radarr": ("Radarr", "connect", "radarr_url", "radarr_api_key"),
    "sonarr": ("Sonarr", "connect", "sonarr_url", "sonarr_api_key"),
    "plex": ("Plex", "connect", "plex_url", "plex_token"),
    "voicebox": ("voicebox", "voicebox", "base_url", None),
    "voicestudio": ("VoiceStudio", "voicestudio", "base_url", "api_key"),
    "marcarr": ("Marcarr", "marcarr", "url", "api_key"),
}


def _same_address(a: str, b: str) -> bool:
    return a.strip().rstrip("/").lower() == b.strip().rstrip("/").lower()


def _secret(config: Config, service: str, url: str, sent: Any) -> tuple[str, bool]:
    """The secret to test with, and whether a stored one was held back.

    A typed secret is used as it is and "" means it was cleared. A missing or
    masked one stands for the stored secret, which is only sent to the address
    it was saved for: a save to another address drops it in the same way.
    """
    _, section, url_key, secret_key = SERVICES[service]
    if secret_key is None:
        return "", False
    if sent is not None and not is_mask(sent):
        return str(sent), False
    stored = config.get(section, {}) or {}
    if _same_address(url, str(stored.get(url_key) or "")):
        return str(stored.get(secret_key) or ""), False
    return "", bool(stored.get(secret_key))


def _probe(service: str, url: str, secret: str) -> str:
    """Call the service once; returns what it said about itself."""
    if service in ("radarr", "sonarr"):
        arr = (RadarrClient if service == "radarr" else SonarrClient)(url, secret, timeout=TIMEOUT)
        arr.max_retries = 0
        return str(arr.system_status().get("version") or "")
    if service == "plex":
        plex = PlexClient(url, secret, timeout=TIMEOUT)
        plex.max_retries = 0
        return str(plex.identity().get("version") or "")
    if service == "marcarr":
        marcarr = MarcarrClient(url, secret, timeout=int(TIMEOUT))
        marcarr.client.max_retries = 0
        return str(marcarr.status().get("version") or "")
    speech = (VoiceboxClient(url, timeout=TIMEOUT) if service == "voicebox"
              else VoiceStudioClient(url, timeout=TIMEOUT, api_key=secret or None))
    speech.max_retries = 0
    speech.health(timeout=TIMEOUT)
    return ""


def check(config: Config, service: str, body: dict[str, Any]) -> dict[str, Any]:
    if service not in SERVICES:
        raise NotFoundError(f"no connection test for {service}")
    name = SERVICES[service][0]
    url = str(body.get("url") or "").strip()
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise InvalidSettings(f"{name}: enter an http:// or https:// address")
    sent = body["api_key"] if "api_key" in body else body.get("token")
    secret, held_back = _secret(config, service, url, sent)
    try:
        version = _probe(service, url, secret)
        return {"ok": True, "message": f"Connected to {name} {version}".rstrip()}
    except ConfigError as exc:      # Marcarr is never called without a key
        message = str(exc)
    except ArrClientError as exc:
        if exc.status in (401, 403):
            message = f"{name} refused the key ({exc.status})"
        elif exc.status:
            message = f"{name} answered {exc.status}"   # its body stays out of the answer
        else:
            message = str(exc)[:300]
    except Exception as exc:  # noqa: BLE001 - an answer that is not the service's (wrong address)
        message = f"{name} did not answer as expected ({type(exc).__name__})"
    if held_back:
        message += ". The saved key is not sent to a new address; enter it again"
    if secret:
        message = message.replace(secret, "***")
    return {"ok": False, "message": message}
