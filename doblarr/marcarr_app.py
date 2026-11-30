"""Tell Marcarr that Doblarr uses it, and which analysis modules it reads.

With `marcarr.url` and a key set, the server registers as the app "doblarr"
from a background thread (`marcarr.client.register_app`, Marcarr's
docs/APPS.md) and keeps the registration alive with Marcarr's own heartbeat
thread. Nothing here may stop Doblarr: Marcarr down, a wrong URL or a key
without the "apps:register" scope end as a warning in the log and an `error`
in `status()`.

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
  grouped when a file has no subtitles (Marcarr then calls scenes "degraded");
  and Doblarr holds Marcarr's boundaries to its own lines without reading
  Marcarr's.
- `register_app` retries the first call itself, until it works: after 5 s,
  doubling up to every 5 minutes, while Marcarr is down, busy or failing. A
  refused key (401, 403) or a taken name (409) is retried too: both are fixed
  on Marcarr's side, without touching Doblarr. Any other refusal ends the
  thread with the error kept; saving the Marcarr settings registers again.
- `register_app` is given the registrar's stop event and a hook for failed
  tries: each failed try's error shows in `status()` while it keeps trying (once
  registered, the error is the handle's `last_error`: the last failed
  heartbeat, gone when one works again), and
  `stop()` ends the wait between tries at once; no call is made after it (one
  already on the wire ends within its timeout and its answer is dropped). The
  heartbeat waits on the same event.
- Marcarr is told to call back at `/hooks/marcarr` on the address the
  registration came from (`base_url="auto"` with Doblarr's port), so a module
  turned on or off there shows here at once and not at the next heartbeat. The
  call is signed with the secret each register reply carries; the secret is
  kept in memory only. If Marcarr refuses that manifest (HTTP 400 or 422: an
  address it will not call), `register_app` registers without the callback and
  `status()` says so (`fallback`, `dropped`).
"""

from __future__ import annotations

import json
import logging
import threading
from typing import Any

from marcarr import client as upstream

from . import __version__

log = logging.getLogger("doblarr.marcarr")

NAME = "doblarr"
VISION_NEEDS = ("shots", "scenes")
FIRST_RETRY = 5.0
MAX_RETRY = 300.0
TIMEOUT = 10.0                      # seconds, each register call and heartbeat
RETRY_STATUSES = frozenset({401, 403, 409})
WEBHOOK_PATH = "/hooks/marcarr"
MODULE_FIELDS = ("status", "enabled", "state", "detail", "install",
                 "effective", "reason", "blocked_by", "degraded_by")


def register_key(config) -> str:
    conn = config.get("marcarr", {}) or {}
    return str(conn.get("register_key") or conn.get("api_key") or "")


def needs(config) -> list[str]:
    """The Marcarr modules Doblarr reads with this config."""
    conn = config.get("marcarr", {}) or {}
    vision_on = (config.get("vision", {}) or {}).get("backend", "auto") != "off"
    reads = conn.get("use_for_vision") and conn.get("url") and conn.get("api_key") and vision_on
    return list(VISION_NEEDS) if reads else []


def _view(module: Any) -> dict:
    return {**{f: getattr(module, f) for f in MODULE_FIELDS}, "enabled": bool(module.enabled)}


def _blocked(m: dict) -> str:
    """Why Marcarr does not run this module; empty when it does."""
    return "" if m["enabled"] else (m["reason"] or m["detail"] or m["state"] or m["status"])


def _degraded(m: dict) -> str:
    """What a running module does without (subtitles, cast); empty when nothing."""
    if not m["enabled"] or not (m["degraded_by"] or m["effective"] == "degraded"):
        return ""
    return m["reason"] or "runs without " + ", ".join(m["degraded_by"])


class Registrar:
    """The registration thread and the latest answer from Marcarr."""

    def __init__(self, config, port: int | None = None):
        self.config = config
        self.port = port                    # the port the server listens on; None: web.port
        self._lock = threading.Lock()
        self._wanted: tuple | None = None   # (url, key, needs) of the running registration
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._handle: upstream.AppHandle | None = None
        self._reply: upstream.Registration | None = None   # the latest, webhook included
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

    def _failed(self, stop: threading.Event, exc: BaseException) -> None:
        with self._lock:
            if not stop.is_set():
                self._error = str(exc) or type(exc).__name__

    def _run(self, url: str, key: str, wanted: tuple[str, ...], stop: threading.Event) -> None:
        port = self.port or int((self.config.get("web", {}) or {}).get("port") or 6363)
        try:
            handle = upstream.register_app(
                NAME, list(wanted), client=upstream.MarcarrClient(url, key, timeout=TIMEOUT),
                version=__version__, base_url="auto", port=port, webhook_url=WEBHOOK_PATH,
                heartbeat=True, retries=None, backoff=FIRST_RETRY, max_backoff=MAX_RETRY,
                timeout=TIMEOUT, retry_statuses=RETRY_STATUSES, stop=stop,
                on_attempt_failed=lambda attempt, exc, delay: self._failed(stop, exc),
                on_reply=lambda reply, handle: self._on_reply(reply, stop, handle))
        except upstream.RegistrationStopped:
            return
        except Exception as exc:  # noqa: BLE001 - whatever it is, Doblarr keeps running
            self._failed(stop, exc)
            log.warning("Marcarr: not registered: %s", exc)
            return
        if not stop.is_set():
            log.info("Marcarr: registered as %s, needs %s%s", NAME,
                     ", ".join(wanted) or "nothing",
                     ", without the callback" if handle.fallback else "")

    def _on_reply(self, reply: upstream.Registration, stop: threading.Event,
                  handle: upstream.AppHandle | None = None) -> None:
        """Keep Marcarr's latest answer, and say in the log what changed for a module.
        `handle` comes with a register reply (the first and each heartbeat), not
        with a callback."""
        with self._lock:
            if stop.is_set():
                return
            before, self._reply = self._reply, reply
            if handle is not None:
                self._handle, self._error = handle, ""
        old = before.modules if before is not None else {}
        for name, module in reply.modules.items():
            if name in old and _view(old[name]) == _view(module):
                continue
            now = _view(module)
            if _blocked(now):
                log.warning("Marcarr: %s is not running there: %s", name, _blocked(now))
            elif _degraded(now):
                log.warning("Marcarr: %s runs there, with less to go on: %s",
                            name, _degraded(now))
            elif name in old:
                log.info("Marcarr: %s is running there again", name)

    def webhook(self, body: bytes, headers: Any) -> bool:
        """A call to /hooks/marcarr: False unless Marcarr signed it, a moment ago,
        with the secret of the current registration. "modules.changed" replaces
        the module status with the one it carries."""
        with self._lock:
            reply, stop = self._reply, self._stop
        if reply is None or not upstream.verify_webhook(body, reply.webhook_secret, headers):
            return False
        try:
            payload = json.loads(body)
            if payload.get("event") != "modules.changed" or payload.get("app") != NAME:
                return True
            modules = {str(name): upstream.ModuleStatus.model_validate(m)
                       for name, m in (payload.get("modules") or {}).items()}
        except (ValueError, AttributeError) as exc:    # signed, but not a shape we read
            log.warning("Marcarr: ignored a callback: %s", exc)
            return True
        self._on_reply(reply.model_copy(update={"modules": modules}), stop)
        return True

    def stop(self) -> None:
        """Stop the first-registration retries and the heartbeat: both wait on the
        event, so this returns at once and neither calls Marcarr again."""
        global _active
        with self._lock:
            self._stop.set()
            self._handle, self._wanted, self._error, self._reply = None, None, "", None
        if _active is self:
            _active = None
        self._thread = None

    def status(self) -> dict:
        """For GET /api/marcarr/status: registered or not, the last error (a failed
        try or heartbeat; the last reply still stands), when Marcarr last
        answered, why it registered without the callback (`fallback`, with what
        was left out in `dropped`), and what it said about each needed module."""
        with self._lock:
            handle, reply, error, wanted = self._handle, self._reply, self._error, self._wanted
        if handle is not None:      # registered: the handle knows the last failed heartbeat
            failed = handle.last_error
            error = (str(failed) or type(failed).__name__) if failed is not None else ""
        return {"configured": wanted is not None, "registered": reply is not None,
                "error": error, "needs": list(wanted[2]) if wanted else [],
                "last_heartbeat": handle.last_heartbeat.isoformat(timespec="seconds")
                if handle is not None else None,
                "fallback": handle.fallback if handle is not None else "",
                "dropped": list(handle.dropped) if handle is not None else [],
                "modules": {name: _view(m) for name, m in reply.modules.items()}
                if reply is not None else {}}

    def notes(self, about) -> dict[str, str]:
        """module -> note, for each needed module `about` has something to say on."""
        found = {name: about(m) for name, m in self.status()["modules"].items()}
        return {name: note for name, note in found.items() if note}


# The server's registrar, for code that only has a job's config (the visual pass).
_active: Registrar | None = None


def _note(about, modules: tuple[str, ...]) -> str:
    found = _active.notes(about) if _active is not None else {}
    return "; ".join(f"{m}: {found[m]}" for m in modules if m in found)


def module_note(*modules: str) -> str:
    """Why Marcarr does not run these modules, by its latest answer; empty when
    it runs them (degraded or not) or nothing is registered (the CLI, Marcarr down)."""
    return _note(_blocked, modules)


def degraded_note(*modules: str) -> str:
    """What these modules run without in Marcarr (scenes without subtitles); empty
    when they have every input, do not run or nothing is registered."""
    return _note(_degraded, modules)
