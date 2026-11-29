"""Logging setup: console + rotating file, env level override, uvicorn logs.

`DOBLARR_LOG_LEVEL` (or `LOG_LEVEL`) overrides the configured/verbose level.
Server logs go to `<general.log_file>` (default `<work_dir>/logs/doblarr.log`)
via a RotatingFileHandler, and uvicorn's loggers are folded into the same
format and handlers (`uvicorn.run(..., log_config=None)` leaves them to us).

The handlers, the rotation and the uvicorn folding are Marcarr's shared
`logs.setup`, with Doblarr's line format. Three things stay Doblarr's own,
around that call: the root handlers are replaced on every setup (Marcarr's
keeps handlers it did not add), the level name is read Doblarr's way ("WARN"
counts, an unknown name means INFO), and a key in a URL is masked as
`api_key=***`. Marcarr's handlers also mask what looks like a credential
(`token=`, a bearer token, a registered secret) with its own mark; Doblarr's
mask runs after it, so `api_key=` keeps its three stars everywhere.
"""

from __future__ import annotations

import logging
import os
import re
from contextlib import suppress
from pathlib import Path

from marcarr.common import logs
from marcarr.common.redact import RedactFilter

FORMAT = "%(asctime)s %(levelname)-7s %(name)s | %(message)s"
DATEFMT = "%Y-%m-%d %H:%M:%S"
MAX_BYTES = 10 * 1024 * 1024
BACKUPS = 5

# Browsers send the API key in the query string where they cannot set a header
# (event streams, media); it must not land in a log file or the log stream.
_KEY_IN_URL = re.compile(r"(?<=api_key=)[^&\s\"']+")


def redact(text: str) -> str:
    return _KEY_IN_URL.sub("***", text)


class RedactApiKey(logging.Filter):
    """Masks `api_key=` values in a record's message and arguments."""

    @classmethod
    def after_shared(cls, target: logging.Filterer) -> None:
        """Mask on `target` after Marcarr's filter, which has its own mark."""
        if (any(isinstance(f, RedactFilter) for f in target.filters)
                and not any(isinstance(f, cls) for f in target.filters)):
            target.addFilter(cls())

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.msg, str):
            record.msg = redact(record.msg)
        if isinstance(record.args, tuple):
            record.args = tuple(redact(a) if isinstance(a, str) else a for a in record.args)
        return True

UVICORN_LOGGERS = ("uvicorn", "uvicorn.error", "uvicorn.access")

# The bus itself must never feed back into the bus (recursion guard).
_BUS_MUTED_LOGGERS = {"doblarr.events"}


class BusLogHandler(logging.Handler):
    """Publishes log records to the EventBus on the `log` topic (SSE log stream).

    Streams at its own level (default INFO) regardless of the console level.
    emit() never logs and never raises — a failure here must not recurse.
    """

    def __init__(self, bus, level: int = logging.INFO):
        super().__init__(level)
        self.bus = bus
        self.setFormatter(logging.Formatter("%(message)s"))

    def emit(self, record: logging.LogRecord) -> None:
        if record.name in _BUS_MUTED_LOGGERS:
            return
        # A logging handler must never explode (or recurse) — swallow everything.
        with suppress(Exception):
            self.bus.publish("log", {"level": record.levelname,
                                     "logger": record.name,
                                     "message": self.format(record)})


def attach_log_stream(bus, level: int = logging.INFO) -> None:
    """Stream log records onto the bus; the newest app instance replaces old ones."""
    root = logging.getLogger()
    for handler in list(root.handlers):
        if isinstance(handler, BusLogHandler):
            root.removeHandler(handler)
    root.addHandler(BusLogHandler(bus, level=level))


def _level(verbose: bool) -> int:
    name = os.environ.get("DOBLARR_LOG_LEVEL") or os.environ.get("LOG_LEVEL")
    if name:
        return getattr(logging, name.strip().upper(), logging.INFO)
    return logging.DEBUG if verbose else logging.INFO


def log_file_for(config) -> Path:
    configured = (config.get("general", {}) or {}).get("log_file")
    return Path(configured) if configured else config.work_dir / "logs" / "doblarr.log"


def setup_logging(config=None, verbose: bool = False, uvicorn: bool = False) -> None:
    """Configure root logging; call once at process entry (see doblarr.cli)."""
    root = logging.getLogger()
    for handler in list(root.handlers):
        root.removeHandler(handler)
    # uvicorn=True: one line per UI poll would rotate a failed job's traceback out
    # of the file within a night, so access lines appear only when debugging.
    logs.setup(None, "doblarr", path=log_file_for(config) if config is not None else None,
               level=_level(verbose), env_wins=True, uvicorn=uvicorn, format=FORMAT,
               datefmt=DATEFMT, max_bytes=MAX_BYTES, backups=BACKUPS)
    for target in (*root.handlers, *(logging.getLogger(n) for n in UVICORN_LOGGERS)):
        RedactApiKey.after_shared(target)
