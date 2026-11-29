"""doblarr.fileio: Doblarr's own atomic writes over Marcarr's shared replace,
and the helpers taken from marcarr.common.fileio as they are."""

import datetime
import os
import sys

import marcarr.common.fileio as shared
import pytest

from doblarr import fileio


def test_the_shared_helpers_are_marcarrs():
    assert fileio.replace_file is shared.replace_file
    assert fileio.read_json is shared.read_json and fileio.inside is shared.inside
    assert fileio.file_sha256 is shared.sha256_file


def test_a_write_is_handed_to_the_shared_replace_which_retries_on_windows(tmp_path, monkeypatch):
    seen = []
    monkeypatch.setattr(fileio, "replace_file",
                        lambda src, dst: (seen.append(dst), os.replace(src, dst)))
    fileio.write_text(tmp_path / "notes" / "harbor.txt", "Kaito")
    assert seen == [tmp_path / "notes" / "harbor.txt"]
    assert seen[0].read_text(encoding="utf-8") == "Kaito"
    assert [p.name for p in seen[0].parent.iterdir()] == ["harbor.txt"]   # no temporary file left


def test_a_busy_target_is_retried_on_windows_and_real_elsewhere(tmp_path, monkeypatch):
    real, busy = os.replace, [PermissionError(13, "Access is denied")] * 3

    def replace(src, dst):
        if busy:
            raise busy.pop()
        real(src, dst)

    monkeypatch.setattr(os, "replace", replace)
    monkeypatch.setattr(shared.time, "sleep", lambda seconds: None)
    target = tmp_path / "cast.json"
    if sys.platform == "win32":
        fileio.write_json(target, {"voice": "Mina"})
        assert busy == [] and fileio.read_json(target) == {"voice": "Mina"}
    else:
        with pytest.raises(PermissionError):
            fileio.write_json(target, {"voice": "Mina"})
        assert len(busy) == 2 and list(tmp_path.iterdir()) == []


def test_json_bytes_are_unchanged_no_trailing_newline_and_default(tmp_path):
    target = tmp_path / "request.json"
    fileio.write_json(target, {"name": "Tomoe", "at": datetime.date(2024, 5, 6)}, default=str)
    assert target.read_bytes() == b'{\n  "name": "Tomoe",\n  "at": "2024-05-06"\n}'
    fileio.write_json(target, ["Ren", "Sora"], indent=None)
    assert target.read_bytes() == b'["Ren", "Sora"]'
    assert fileio.read_json(target) == {}       # not an object
    assert fileio.read_json(tmp_path / "missing.json") == {} and fileio.read_json(None) == {}
    assert fileio.file_sha256(target) == shared.sha256_bytes(b'["Ren", "Sora"]')


@pytest.mark.skipif(os.name != "posix", reason="POSIX file modes")
def test_a_written_file_is_readable_by_other_accounts_as_the_umask_allows(tmp_path):
    old = os.umask(0o022)
    try:
        fileio.write_text(tmp_path / "fragment.yml", "labels: []")
    finally:
        os.umask(old)
    assert (tmp_path / "fragment.yml").stat().st_mode & 0o777 == 0o644


def test_inside_follows_the_roots(tmp_path):
    (tmp_path / "library" / "Harbor Lights").mkdir(parents=True)
    assert fileio.inside(tmp_path / "library" / "Harbor Lights", [tmp_path / "library"])
    assert fileio.inside(tmp_path / "library", [tmp_path / "library"])
    assert not fileio.inside(tmp_path / "elsewhere", [tmp_path / "library"])
