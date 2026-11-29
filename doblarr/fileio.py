"""Atomic file writes and tolerant JSON reads, shared by every module.

These are Marcarr's shared helpers (`marcarr.common.fileio`), under the names
Doblarr's modules call. A write goes to a temporary file next to the target
(`tempfile.mkstemp`, so two writers of the same file never write into each
other's temporary file) and then replaces it: a crash or a full disk leaves
either the old file or the new one, never half of each, and no temporary file
stays behind. The replace is retried on Windows while an indexer or a scanner
holds a brief handle on the file.

What Doblarr writes is read by other programs (Kometa, a media server) under
other accounts: every written file, new or replaced, gets the mode the umask
gives (0644 usually), as Doblarr's own helper always did. The umask is read
once, when this module is imported, and passed to Marcarr as an explicit
`mode=`: reading it means setting it (`os.umask(0)`, then back), which is
process-wide, so doing that per write, as Marcarr's `default_mode()` does,
would let a file another thread creates in that instant come out with no mask
(world-writable). JSON has no trailing newline; some of these files are
compared byte for byte.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from marcarr.common import fileio as _shared
from marcarr.common.fileio import inside, read_json, replace_file
from marcarr.common.fileio import sha256_file as file_sha256

__all__ = ["DEFAULT_MODE", "file_sha256", "inside", "read_json", "replace_file",
           "write_bytes", "write_json", "write_text"]


def _umask_default() -> int:
    mask = os.umask(0)
    os.umask(mask)
    return 0o666 & ~mask


# Read once, here: an import runs before the server's threads write anything.
DEFAULT_MODE = _umask_default()


def write_bytes(path: Path | str, data: str | bytes) -> None:
    _shared.atomic_write(path, data, mode=DEFAULT_MODE)


def write_text(path: Path | str, text: str) -> None:
    _shared.write_text(path, text, mode=DEFAULT_MODE)


def write_json(path: Path | str, data: Any, *, indent: int | None = 2, default=None) -> None:
    _shared.write_json(path, data, indent=indent, default=default, newline=False,
                       mode=DEFAULT_MODE)
