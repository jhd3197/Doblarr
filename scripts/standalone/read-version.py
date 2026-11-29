"""Print __version__ from the file in VERSION_PATH or argv[1]."""
from __future__ import annotations

import os
import pathlib
import re
import sys


def main() -> int:
    path = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else os.environ["VERSION_PATH"])
    text = path.read_text()
    match = re.search(r"""__version__\s*=\s*["']([^"']+)["']""", text)
    if not match:
        print(f"could not read __version__ from {path}", file=sys.stderr)
        return 1
    print(match.group(1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
