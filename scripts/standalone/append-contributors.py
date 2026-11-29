"""If release notes have no Contributors section, append unique PR authors."""
from __future__ import annotations

import os
import re
import sys
from pathlib import Path


def main() -> int:
    notes = Path(sys.argv[1]).read_text()
    if re.search(r"^## Contributors", notes, re.M):
        return 0
    authors: list[str] = []
    seen: set[str] = set()
    for match in re.finditer(r"by @([A-Za-z0-9_-]+) in ", notes):
        name = match.group(1)
        key = name.lower()
        if key not in seen:
            seen.add(key)
            authors.append(f"@{name}")
    if not authors:
        return 0
    out = Path(os.environ["RUNNER_TEMP"]) / "notes.md"
    out.write_text(notes.rstrip() + "\n\n## Contributors\n\n" + ", ".join(authors) + "\n")
    print(out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
