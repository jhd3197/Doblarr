"""Tell Marcarr that Doblarr uses it, and which analysis modules it reads.

With `marcarr.url` and a key set, the server registers as the app "doblarr"
from a background thread (`marcarr.client.register_app`, Marcarr's
docs/APPS.md) and keeps the registration alive with Marcarr's own heartbeat
thread. Nothing here may stop Doblarr: Marcarr down, a wrong URL, a key
without the "apps:register" scope or a missing `doblarr[marcarr]` install end
as a warning in the log and an `error` in `status()`.

- The key is `marcarr.register_key`, or `marcarr.api_key` when that is empty.
- Needs are what Doblarr reads, and only while it reads them: "shots" and
  "scenes" when `marcarr.use_for_vision` is on (doblarr/vision/marcarr.py takes
  both from the analysis document) and the visual pass can run. A need turns
  the module on in Marcarr and queues an analysis of the whole library there,
  so nothing is asked for that would not be read. With the flag off Doblarr
  still registers, with no needs: that costs Marcarr nothing, shows Doblarr
  under its connected apps and proves the URL and key.
- "subtitles" is not a need. Marcarr's scenes read its subtitles step, and its
  catch-up queues that step along with scenes on its own; scenes are still
  grouped when a file has no subtitles; and Doblarr holds Marcarr's boundaries
  to its own lines without reading Marcarr's.
- `register_app` retries heartbeats but raises on the first call, so the first
  registration is retried here: after 5 s, doubling up to every 5 minutes (the
  pace of Marcarr's own heartbeat retries). A refused key is retried too: its
  scope is fixed on Marcarr's side, without touching Doblarr. Only a missing
  install is not retried, since it cannot change while the process runs.
"""

from __future__ import annotations

import logging
import threading
from typing import Any

from . import __version__
from .clients.marcarr import _marcarr
from .errors import ConfigError

log = logging.getLogger("doblarr.marcarr")

NAME = "doblarr"
VISION_NEEDS = ("shots", "scenes")
FIRST_RETRY = 5.0
MAX_RETRY = 300.0
JOIN_TIMEOUT = 2.0  # a first call still on the wire is left to its daemon thread


def register_key(config) -> str:
    conn = config.get("marcarr", {}) or {}
    return str(conn.get("register_key") or conn.get("api_key") or "")


def needs(config) -> list[str]:
    """The Marcarr modules Doblarr reads with this config."""
    conn = config.get("marcarr", {}) or {}
    vision_on = (config.get("vision", {}) or {}).get("backend", "auto") != "off"
    reads = conn.get("use_for_vision") and conn.get("url") and conn.get("api_key") and vision_on
    return list(VISION_NEEDS) if reads else []


class Registrar:
    """The registration thread and the latest answer from Marcarr."""

    def __init__(self, config):
        self.config = config
        self._lock = threading.Lock()
        self._wanted: tuple | None = None   # (url, key, needs) of the running registration
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._handle: Any = None            # marcarr.client.AppHandle once registered
        self._error = ""

    def start(self) -> None:
        """Register with the current config. Called again after a settings save:
        nothing happens unless the URL, key or needs changed."""
        global _active
        conn = self.config.get("marcarr", {}) or {}
        url, key = str(conn.get("url") or ""), register_key(self.config)
        wanted = (url, key, tuple(needs(self.config))) if url and key else None
        if wanted == self._wanted:
            return
        self.stop()
        self._wanted = wanted
        if wanted is None:
            return
        _active = self
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, args=(*wanted, self._stop),
                                        daemon=True, name="marcarr-register")
        self._thread.start()

    def _run(self, url: str, key: str, wanted: tuple[str, ...], stop: threading.Event) -> None:
        wait = FIRST_RETRY
        while not stop.is_set():
            try:
                handle = _marcarr().register_app(
                    name=NAME, needs=list(wanted), url=url, api_key=key,
                    version=__version__, heartbeat=True)
            except Exception as exc:  # noqa: BLE001 - whatever it is, Doblarr keeps running
                with self._lock:
                    if not stop.is_set():
                        self._error = str(exc) or type(exc).__name__
                if isinstance(exc, ConfigError):    # the extra is not installed
                    log.warning("Marcarr: not registered: %s", exc)
                    return
                log.warning("Marcarr: not registered (trying again in %.0fs): %s", wait, exc)
                stop.wait(wait)
                wait = min(wait * 2, MAX_RETRY)
                continue
            with self._lock:
                stopped = stop.is_set()
                if not stopped:
                    self._handle, self._error = handle, ""
            if stopped:     # stopped while the call was on the wire
                handle.stop()
                return
            log.info("Marcarr: registered as %s, needs %s", NAME, ", ".join(wanted) or "nothing")
            for module, detail in self.not_enabled().items():
                log.warning("Marcarr: %s is not running there: %s", module, detail)
            return

    def stop(self) -> None:
        """Stop the first-registration retries and the heartbeat."""
        global _active
        with self._lock:
            self._stop.set()
            handle, self._handle = self._handle, None
            self._wanted, self._error = None, ""
        if _active is self:
            _active = None
        if handle is not None:
            handle.stop()
        if self._thread is not None and self._thread is not threading.current_thread():
            self._thread.join(timeout=JOIN_TIMEOUT)
        self._thread = None

    def status(self) -> dict:
        """For GET /api/marcarr/status: registered or not, the last error, and
        what Marcarr said about each module Doblarr needs."""
        with self._lock:
            handle, error, wanted = self._handle, self._error, self._wanted
        out: dict = {"configured": wanted is not None, "registered": handle is not None,
                     "error": error, "needs": list(wanted[2]) if wanted else [], "modules": {}}
        if handle is None:
            return out
        if handle.last_error is not None:   # a failed heartbeat; the last reply still stands
            out["error"] = str(handle.last_error)
        for name, m in handle.reply.modules.items():
            out["modules"][name] = {"status": m.status, "enabled": bool(m.enabled),
                                    "state": m.state, "detail": m.detail, "install": m.install}
        return out

    def not_enabled(self) -> dict[str, str]:
        """module -> why, for each needed module Marcarr says it does not run."""
        return {name: m["detail"] or m["state"] or m["status"]
                for name, m in self.status()["modules"].items() if not m["enabled"]}


# The server's registrar, for code that only has a job's config (the visual pass).
_active: Registrar | None = None


def module_note(*modules: str) -> str:
    """Why Marcarr does not run these modules, by its last register reply; empty
    when it runs them or nothing is registered (the CLI, Marcarr down)."""
    found = _active.not_enabled() if _active is not None else {}
    return "; ".join(f"{m}: {found[m]}" for m in modules if m in found)
