"""doblarr.fileio: Marcarr's shared file helpers under Doblarr's names, and what
Doblarr relies on in them (bytes, file modes, no temporary file left)."""

import datetime
import os
import sys
import threading

import marcarr.common.fileio as shared
import pytest

from doblarr import fileio


def test_the_shared_helpers_are_marcarrs():
    assert fileio.replace_file is shared.replace_file
    assert fileio.read_json is shared.read_json and fileio.inside is shared.inside
    assert fileio.file_sha256 is shared.sha256_file


def test_a_write_is_handed_to_the_shared_replace_which_retries_on_windows(tmp_path, monkeypatch):
    seen = []
    monkeypatch.setattr(shared, "replace_file",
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


@pytest.fixture
def umask_022():
    old = os.umask(0o022)
    yield
    os.umask(old)


@pytest.fixture
def no_umask_call(umask_022, monkeypatch):
    """os.umask can only be read by setting it, for every thread: a write must not."""
    def forbidden(*_args):
        raise AssertionError("a write changed the process umask")

    monkeypatch.setattr(os, "umask", forbidden)
    yield
    monkeypatch.undo()          # before umask_022 puts the old umask back


WRITES = (("cast.json", fileio.write_json, {"voice": "Mina"}),
          ("line.txt", fileio.write_text, "Ren"),
          ("clip.wav", fileio.write_bytes, b"RIFF"))


@pytest.mark.skipif(os.name != "posix", reason="POSIX file modes")
def test_a_new_file_gets_the_umask_default_and_the_umask_is_not_touched(tmp_path, no_umask_call):
    for name, write, payload in WRITES:
        write(tmp_path / name, payload)
        assert (tmp_path / name).stat().st_mode & 0o777 == 0o644, name


@pytest.mark.skipif(os.name != "posix", reason="POSIX file modes")
def test_a_replaced_file_keeps_the_mode_it_had(tmp_path, no_umask_call):
    for name, write, payload in WRITES:
        for mode in (0o600, 0o664):
            target = tmp_path / name
            target.write_text("{}", encoding="utf-8")
            target.chmod(mode)
            write(target, payload)
            assert target.stat().st_mode & 0o777 == mode, name
    assert (tmp_path / "cast.json").read_bytes() == b'{\n  "voice": "Mina"\n}'


@pytest.mark.skipif(os.name != "posix", reason="POSIX file modes")
def test_the_umask_is_read_without_setting_it_where_there_is_no_proc(tmp_path, no_umask_call,
                                                                     monkeypatch):
    monkeypatch.setattr(shared, "_umask_from_proc", lambda: None)   # not Linux
    fileio.write_text(tmp_path / "fragment.yml", "labels: []")
    assert (tmp_path / "fragment.yml").stat().st_mode & 0o777 == 0o644
    assert [p.name for p in tmp_path.iterdir()] == ["fragment.yml"]


def test_bytes_and_text_are_written_as_given(tmp_path):
    fileio.write_bytes(tmp_path / "clip.wav", b"RIFF\x00\xff")
    assert (tmp_path / "clip.wav").read_bytes() == b"RIFF\x00\xff"
    fileio.write_text(tmp_path / "line.txt", "Tomoe: s\u00ed\n")
    assert (tmp_path / "line.txt").read_bytes() == "Tomoe: s\u00ed\n".encode()
    fileio.write_json(tmp_path / "name.json", {"name": "S\u014dra"}, indent=None)
    assert (tmp_path / "name.json").read_bytes() == '{"name": "S\u014dra"}'.encode()


def test_writers_of_one_file_never_share_a_temporary_file(tmp_path):
    target, texts = tmp_path / "state.json", [f"writer {n} " * 2000 for n in range(8)]
    threads = [threading.Thread(target=fileio.write_text, args=(target, t)) for t in texts]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert target.read_text(encoding="utf-8") in texts      # one whole write, never a mix
    assert [p.name for p in tmp_path.iterdir()] == ["state.json"]


def test_a_failed_write_leaves_the_old_file_and_no_temporary_file(tmp_path):
    target = tmp_path / "cast.json"
    fileio.write_json(target, {"voice": "Ren"})
    with pytest.raises(TypeError):
        fileio.write_json(target, {"voice": object()})
    with pytest.raises(TypeError):
        fileio.write_bytes(target, 5)
    assert fileio.read_json(target) == {"voice": "Ren"}
    assert [p.name for p in tmp_path.iterdir()] == ["cast.json"]


def test_inside_follows_the_roots(tmp_path):
    (tmp_path / "library" / "Harbor Lights").mkdir(parents=True)
    assert fileio.inside(tmp_path / "library" / "Harbor Lights", [tmp_path / "library"])
    assert fileio.inside(tmp_path / "library", [tmp_path / "library"])
    assert not fileio.inside(tmp_path / "elsewhere", [tmp_path / "library"])
