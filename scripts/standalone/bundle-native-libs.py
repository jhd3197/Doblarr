#!/usr/bin/env python3
"""Copy shared libraries needed by a musl standalone tree into TREE/lib.

OpenCV (and some other wheels) have no musllinux builds, so the musl packager
compiles them on Alpine. Those extensions then link against Alpine libraries
that a bare musl system does not have. The launchers add TREE/lib to
LD_LIBRARY_PATH.

This lives outside the bash packager so a single failed `ldd` cannot abort the
build under `set -o pipefail` (which previously exited 127 with no message,
because ldd's stderr was discarded).
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

SKIP_NAMES = ("linux-vdso.so.1", "linux-gate.so.1")
SO_NAME = re.compile(r"\.so(?:\.|$)")
LDD_MAPPED = re.compile(r"=>\s+(\S+)")
LDD_DIRECT = re.compile(r"^\s*(/\S+)")


def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def is_shared_object(name: str) -> bool:
    return bool(SO_NAME.search(name))


def should_skip(path: Path) -> bool:
    # Basename only, with either slash, so a Windows path is recognised on POSIX
    # (Path(r"C:\lib\ld-linux-...").name keeps the backslashes on Linux).
    name = str(path).replace("\\", "/").rsplit("/", 1)[-1]
    if name in SKIP_NAMES:
        return True
    return name.startswith("ld-musl-") or name.startswith("ld-linux-")


def parse_ldd(stdout: str) -> list[Path]:
    """Return existing library paths from an `ldd` listing."""
    found: list[Path] = []
    seen: set[str] = set()
    for line in stdout.splitlines():
        path: Path | None = None
        mapped = LDD_MAPPED.search(line)
        if mapped:
            target = mapped.group(1)
            if target in {"not", "found"} or target.startswith("*"):
                continue
            path = Path(target)
        else:
            direct = LDD_DIRECT.match(line)
            if direct:
                path = Path(direct.group(1))
        if path is None or not path.is_file():
            continue
        key = str(path)
        if key in seen:
            continue
        seen.add(key)
        found.append(path)
    return found


def ldd_paths(bin_path: Path) -> list[Path]:
    try:
        proc = subprocess.run(
            ["ldd", str(bin_path)],
            capture_output=True,
            text=True,
            check=False,
        )
    except FileNotFoundError:
        log(f"warn: ldd not found while inspecting {bin_path}")
        return []
    except OSError as exc:
        log(f"warn: could not run ldd on {bin_path}: {exc}")
        return []
    return parse_ldd(proc.stdout or "")


def iter_shared_objects(root: Path) -> list[Path]:
    if not root.is_dir():
        return []
    out: list[Path] = []
    for dirpath, _dirnames, filenames in os.walk(root, followlinks=False):
        for name in filenames:
            if not is_shared_object(name):
                continue
            path = Path(dirpath) / name
            if path.is_file():
                out.append(path)
    return out


def copy_lib(src: Path, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    try:
        shutil.copy2(src, dest, follow_symlinks=True)
    except TypeError:
        # Older Python: follow_symlinks is only on copyfile.
        shutil.copy2(os.path.realpath(src), dest)
    except OSError:
        shutil.copy(os.path.realpath(src), dest)


def bundle(tree: Path) -> int:
    libdir = tree / "lib"
    libdir.mkdir(parents=True, exist_ok=True)
    python_root = tree / "python"
    copied: dict[str, str] = {}
    for pas in range(1, 4):
        targets = iter_shared_objects(python_root) + iter_shared_objects(libdir)
        log(f"bundle pass {pas}: scanning {len(targets)} shared objects")
        for target in targets:
            try:
                deps = ldd_paths(target)
            except OSError as exc:
                log(f"warn: {target}: {exc}")
                continue
            for lib in deps:
                if should_skip(lib):
                    continue
                dest = libdir / lib.name
                if dest.exists() or lib.resolve() == dest.resolve():
                    continue
                try:
                    copy_lib(lib, dest)
                except OSError as exc:
                    log(f"warn: could not copy {lib} -> {dest}: {exc}")
                    continue
                copied[lib.name] = str(lib)
    log(f"Bundled {len(copied)} native libraries into {libdir}")
    for name in sorted(copied):
        log(f"  {name} <- {copied[name]}")
    return 0


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if len(args) != 1:
        log("usage: bundle-native-libs.py TREE")
        return 2
    tree = Path(args[0]).resolve()
    if not tree.is_dir():
        log(f"tree is not a directory: {tree}")
        return 2
    return bundle(tree)


if __name__ == "__main__":
    sys.exit(main())
