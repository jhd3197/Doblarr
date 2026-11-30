"""Logging setup: console + rotating file, env level override, uvicorn logs.

`DOBLARR_LOG_LEVEL` (or `LOG_LEVEL`) overrides the configured/verbose level.
Server logs go to `<general.log_file>` (default `<work_dir>/logs/doblarr.log`)
via a RotatingFileHandler, and uvicorn's loggers are folded into the same
format and handlers (`uvicorn.run(..., log_config=None)` leaves them to us).

The handlers, the rotation, the uvicorn folding and the masking are Marcarr's
shared `logs.setup`, with Doblarr's line format. It replaces every root handler
on each setup, and masks what looks like a credential (`api_key=` in a URL,
`token=`, a bearer token, a registered secret) as `***` in every line. The
level name is read Doblarr's way, handed in as `parse_level`: any name
`logging` knows counts ("WARN" too), and an unknown one means INFO rather than
"not set". The live log is Doblarr's own bus handler, so Marcarr's in-memory
stream is left off.
"""

from __future__ import annotations

import logging
from contextlib import suppress
from pathlib import Path

from marcarr.common import logs

FORMAT = "%(asctime)s %(levelname)-7s %(name)s | %(message)s"
DATEFMT = "%Y-%m-%d %H:%M:%S"
MAX_BYTES = 10 * 1024 * 1024
BACKUPS = 5

# Browsers send the API key in the query string where they cannot set a header
# (event streams, media); it must not land in a log file or the log stream.
MASK = "***"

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


def _level(name: str) -> int:
    found = getattr(logging, name.upper(), None)
    return found if isinstance(found, int) else logging.INFO


def log_file_for(config) -> Path:
    configured = (config.get("general", {}) or {}).get("log_file")
    return Path(configured) if configured else config.work_dir / "logs" / "doblarr.log"


def setup_logging(config=None, verbose: bool = False, uvicorn: bool = False) -> None:
    """Configure root logging; call once at process entry (see doblarr.cli)."""
    # uvicorn=True: one line per UI poll would rotate a failed job's traceback out
    # of the file within a night, so access lines appear only when debugging.
    logs.setup(None, "doblarr", path=log_file_for(config) if config is not None else None,
               verbose=verbose, env_wins=True, parse_level=_level, uvicorn=uvicorn,
               format=FORMAT, datefmt=DATEFMT, max_bytes=MAX_BYTES, backups=BACKUPS,
               mask=MASK, replace=True, stream=False)
