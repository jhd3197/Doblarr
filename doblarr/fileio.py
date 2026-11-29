"""Atomic file writes and tolerant JSON reads, shared by every module.

A write goes to a temporary file next to the target and then replaces it, so a
crash or a full disk leaves either the old file or the new one, never half of
each. The temporary name is unique per process and thread: two writers of the
same file never write into each other's temporary file.

The replace itself (retried on Windows while an indexer or a scanner holds a
brief handle on the file), `read_json`, `inside` and the file hash are
Marcarr's shared ones. The writes stay here: Marcarr's create the file with
`tempfile.mkstemp`, so readable by its owner only, and what Doblarr writes is
read by other programs (Kometa, a media server) under other accounts; its
`write_json` also ends the file with a newline, and some of these files are
compared byte for byte.
"""

from __future__ import annotations

import json
import os
import threading
from pathlib import Path
from typing import Any

from marcarr.common.fileio import inside, read_json, replace_file
from marcarr.common.fileio import sha256_file as file_sha256

__all__ = ["file_sha256", "inside", "read_json", "replace_file",
           "write_bytes", "write_json", "write_text"]


def _temp_for(path: Path) -> Path:
    return path.with_name(f"{path.name}.{os.getpid()}-{threading.get_ident()}.partial")


def write_bytes(path: Path, data: bytes) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = _temp_for(path)
    try:
        with open(temp, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        replace_file(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def write_text(path: Path, text: str) -> None:
    write_bytes(path, text.encode("utf-8"))


def write_json(path: Path, data: Any, *, indent: int | None = 2, default=None) -> None:
    write_text(path, json.dumps(data, ensure_ascii=False, indent=indent, default=default))
