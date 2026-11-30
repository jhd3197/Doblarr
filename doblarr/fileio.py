"""Atomic file writes and tolerant JSON reads, shared by every module.

These are Marcarr's shared helpers (`marcarr.common.fileio`), under the names
Doblarr's modules call. A write goes to a temporary file next to the target
(under a random name, so two writers of the same file never write into each
other's temporary file) and then replaces it: a crash or a full disk leaves
either the old file or the new one, never half of each, and no temporary file
stays behind. The replace is retried on Windows while an indexer or a scanner
holds a brief handle on the file.

What Doblarr writes is read by other programs (Kometa, a media server) under
other accounts: a new file gets the mode the umask gives (0644 usually), and a
replaced file keeps the mode it had. Marcarr reads the umask without setting it
(`/proc/self/status`, or a throwaway file), so a write never changes it for
another thread. JSON has no trailing newline; some of these files are compared
byte for byte.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from marcarr.common import fileio as _shared
from marcarr.common.fileio import atomic_write as write_bytes
from marcarr.common.fileio import inside, read_json, replace_file, write_text
from marcarr.common.fileio import sha256_file as file_sha256

__all__ = ["file_sha256", "inside", "read_json", "replace_file",
           "write_bytes", "write_json", "write_text"]


def write_json(path: Path | str, data: Any, *, indent: int | None = 2, default=None) -> None:
    _shared.write_json(path, data, indent=indent, default=default, newline=False)
