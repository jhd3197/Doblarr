"""Shots and scenes read from Marcarr, and the local fallback. Marcarr is a
stand-in client: no network."""

import logging
from pathlib import Path
from types import SimpleNamespace

import pytest

from doblarr.clients.marcarr import MarcarrError
from doblarr.vision import faces, marcarr, media, pipeline, scenes

KEY = "c0ffee00harborlights00001"
INFO = {"width": 640, "height": 360, "fps": 24.0, "duration": 60.0}
LOCAL = {"method": "ffmpeg-scene/1", "threshold": media.SCENE_THRESHOLD, "video": INFO,
         "shots": [{"id": "shot-0000", "start": 0.0, "end": 60.0}], "cuts": 0}


def analysis(**changes):
    """What Marcarr's client returns for one analysed episode of Harbor Lights."""
    doc = {
        "title": SimpleNamespace(id="episode:tvdb:1:s01e02", name="Harbor Lights"),
        "video": SimpleNamespace(id="0ffee00h", content_key=KEY, duration=60.0),
        "steps": {"shots": "done", "scenes": "done", "faces": "done"},
        # the cut at 10.2 is a flash 0.2 s after the one at 10.0
        "shots": [(0.0, 10.0), (10.0, 10.2), (10.2, 31.0), (31.0, 48.0), (48.0, 60.0)],
        "scenes": [SimpleNamespace(n=1, start=0.0, end=10.0),
                   SimpleNamespace(n=2, start=10.0, end=31.0),
                   SimpleNamespace(n=3, start=31.0, end=48.0),
                   SimpleNamespace(n=4, start=48.0, end=60.0)],
    }
    return SimpleNamespace(**{**doc, **changes})


def settings(**conn):
    section = {"url": "http://m:7470", "api_key": "mk_harbor", "use_for_vision": True, **conn}
    return SimpleNamespace(get=lambda k, d=None: section if k == "marcarr" else d)


@pytest.fixture
def upstream(monkeypatch):
    """Stands in for the Marcarr client; `reply` is a document or an error to raise."""
    state = SimpleNamespace(built=[], asked=[], reply=analysis())

    class Client:
        def __init__(self, url, api_key):
            state.built.append((url, api_key))

        def analysis(self, vid):
            state.asked.append(vid)
            if isinstance(state.reply, Exception):
                raise state.reply
            return state.reply

    monkeypatch.setattr(marcarr, "MarcarrClient", Client)
    monkeypatch.setattr(media, "probe_video", lambda path: INFO)
    monkeypatch.setattr(media, "shots", lambda path, cancel=None: dict(LOCAL))
    return state


def test_the_flag_off_or_a_missing_connection_never_calls_marcarr(upstream):
    for config in (settings(use_for_vision=False), settings(api_key=""), settings(url="")):
        assert marcarr.shots(config, {"content_key": KEY}, Path("ep.mkv")) is None
    assert upstream.built == []


def test_marcarr_shots_arrive_in_the_local_shape_and_say_where_they_came_from(upstream):
    found = marcarr.shots(settings(), {"content_key": KEY}, Path("ep.mkv"))
    assert upstream.built == [("http://m:7470", "mk_harbor")]
    assert upstream.asked == ["0ffee00h"]          # the content key without its prefix
    assert found["method"] == "marcarr" and found["threshold"] == 0.2
    assert found["shots"] == [{"id": "shot-0000", "start": 0.0, "end": 10.0},
                              {"id": "shot-0001", "start": 10.0, "end": 31.0},
                              {"id": "shot-0002", "start": 31.0, "end": 48.0},
                              {"id": "shot-0003", "start": 48.0, "end": 60.0}]
    assert found["cuts"] == 3 and found["video"] == INFO
    assert found["marcarr"] == {"video": "0ffee00h", "title": "episode:tvdb:1:s01e02"}
    assert [s["start"] for s in found["scenes"]] == [0.0, 10.0, 31.0, 48.0]


def test_a_content_key_starting_with_c_is_stripped_the_way_marcarr_does():
    assert marcarr.video_id("cc1ab2345678ffff") == "1ab23456"


@pytest.mark.parametrize("reply", [
    MarcarrError("Marcarr returned HTTP 404: video 0ffee00h not found", status=404),
    MarcarrError("Marcarr unreachable: ConnectionError"),
    analysis(steps={"shots": "queued"}, shots=[]),
    analysis(video=SimpleNamespace(id="0ffee00h", content_key="c0ffee00another", duration=60.0)),
    analysis(shots=[("not", "a", "shot")]),
])
def test_any_marcarr_failure_falls_back_with_a_warning(upstream, caplog, reply):
    upstream.reply = reply
    with caplog.at_level(logging.WARNING, logger="doblarr.vision.marcarr"):
        assert marcarr.shots(settings(), {"content_key": KEY}, Path("ep.mkv")) is None
    assert "analysing locally" in caplog.text


def test_a_file_without_a_content_key_is_analysed_locally(upstream, caplog):
    with caplog.at_level(logging.WARNING, logger="doblarr.vision.marcarr"):
        assert marcarr.shots(settings(), {}, Path("ep.mkv")) is None
    assert upstream.asked == [] and "no content key" in caplog.text


def test_marcarr_shots_without_its_scenes_are_grouped_locally(upstream, caplog):
    upstream.reply = analysis(steps={"shots": "done", "scenes": "queued"}, scenes=[])
    with caplog.at_level(logging.WARNING, logger="doblarr.vision.marcarr"):
        found = marcarr.shots(settings(), {"content_key": KEY}, Path("ep.mkv"))
    assert found["method"] == "marcarr" and "scenes" not in found
    assert "grouping them locally" in caplog.text
    lines = [{"cue": "c1", "start": 2.0, "end": 9.0}, {"cue": "c2", "start": 20.0, "end": 25.0}]
    rows = pipeline._scenes(found, lines, 60.0, None)
    assert rows == scenes.group(found["shots"], lines, 60.0, None)


def test_marcarr_scenes_are_held_to_our_own_lines_and_keep_hand_corrections(upstream):
    found = marcarr.shots(settings(), {"content_key": KEY}, Path("ep.mkv"))
    lines = [{"cue": "c1", "start": 2.0, "end": 9.0},      # Kaito
             {"cue": "c2", "start": 28.0, "end": 33.0},    # Mina talks across the cut at 31
             {"cue": "c3", "start": 49.0, "end": 55.0}]    # Ren, one second after the cut at 48
    rows = pipeline._scenes(found, lines, 60.0, None)
    assert [(r["start"], r["end"]) for r in rows] == [(0.0, 10.0), (10.0, 48.0), (48.0, 60.0)]
    assert rows[1]["boundary"] == "Marcarr scene 2" and not rows[1]["uncertain"]
    assert rows[1]["shots"] == ["shot-0001", "shot-0002"] and rows[1]["lines"] == ["c2"]
    assert rows[2]["boundary"] == "Marcarr scene 4" and not rows[2]["uncertain"]
    close = [*lines[:2], {"cue": "c3", "start": 49.0, "end": 55.0},
             {"cue": "c4", "start": 44.0, "end": 47.5}]    # 1.5 s of silence around 48
    assert pipeline._scenes(found, close, 60.0, None)[2]["uncertain"]
    by_hand = pipeline._scenes(found, lines, 60.0, {"add": [20.0], "remove": [48.0]})
    assert [(r["start"], r["manual"]) for r in by_hand] == [(0.0, False), (10.0, False),
                                                            (20.0, True)]


def _job(tmp_path):
    video = tmp_path / "Harbor Lights S01E02.mkv"
    if not video.exists():    # rewriting it would move its mtime, and so the request
        video.write_bytes(b"picture")
    return SimpleNamespace(metrics={"identity": {"content_key": KEY}}, source_lang="ja",
                           input_file=video, kind="dub", segments=[])


def _run(tmp_path, monkeypatch, config):
    monkeypatch.setattr(faces, "load", lambda config, domain: SimpleNamespace(
        detectors=[], unavailable={"anime": "no model"}))
    return pipeline.run(_job(tmp_path), tmp_path, config)["shots"]


def test_the_visual_pass_takes_its_shots_from_marcarr(upstream, tmp_path, monkeypatch):
    first = _run(tmp_path, monkeypatch, settings())
    assert first["method"] == "marcarr" and len(first["shots"]) == 4 and first["scenes"]
    # The request follows Marcarr's data: the same answer, the same request.
    assert _run(tmp_path, monkeypatch, settings())["request"] == first["request"]
    upstream.reply = analysis(shots=[(0.0, 30.0), (30.0, 60.0)])
    assert _run(tmp_path, monkeypatch, settings())["request"] != first["request"]


def test_the_visual_pass_computes_shots_itself_when_marcarr_is_off_or_fails(
        upstream, tmp_path, monkeypatch):
    assert _run(tmp_path, monkeypatch, settings(use_for_vision=False))["method"] == \
        "ffmpeg-scene/1"
    assert upstream.asked == []
    upstream.reply = MarcarrError("Marcarr returned HTTP 503", status=503)
    after = _run(tmp_path, monkeypatch, settings())
    assert after["method"] == "ffmpeg-scene/1" and "scenes" not in after
    assert upstream.asked == ["0ffee00h"]


def test_scenes_marcarr_grouped_without_subtitles_are_used_and_say_so(upstream, monkeypatch):
    from doblarr import marcarr_app

    monkeypatch.setattr(marcarr_app, "degraded_note",
                        lambda *modules: "scenes: Runs without subtitles")
    found = marcarr.shots(settings(), {"content_key": KEY}, Path("ep.mkv"))
    assert found["scenes"] and found["marcarr"]["degraded"] == "scenes: Runs without subtitles"
    assert pipeline._source_note(found) == {}   # a note, not a reason Marcarr was not used
