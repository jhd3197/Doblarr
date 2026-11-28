"""Registering with Marcarr as an app, against a stand-in `marcarr.client`: no
network, no Marcarr server and no marcarr install."""

import logging
import sys
import threading
import time
import types
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import doblarr
from doblarr import marcarr_app
from doblarr.config import SECRET_SENTINEL, Config, check_overrides
from doblarr.errors import InvalidSettings
from doblarr.server import create_app

URL = "http://m:7470"


class APIError(Exception):
    def __init__(self, message, status=None):
        super().__init__(message)
        self.status = status


def module(**fields):
    base = {"status": "available", "enabled": True, "state": "on", "detail": "", "install": ""}
    return SimpleNamespace(**{**base, **fields})


class Handle:
    """Stands in for marcarr.client.AppHandle."""

    def __init__(self, needs, modules):
        self.reply = SimpleNamespace(modules={n: modules.get(n, module()) for n in needs})
        self.last_error = None
        self.stopped = False

    def stop(self):
        self.stopped = True


@pytest.fixture
def upstream(monkeypatch):
    """`marcarr.client.register_app`: records its calls, raises what `fail` holds
    (one per call), and answers with `modules`."""
    state = SimpleNamespace(calls=[], handles=[], fail=[], modules={})

    def register_app(**kwargs):
        state.calls.append(kwargs)
        if state.fail:
            raise state.fail.pop(0)
        state.handles.append(Handle(kwargs["needs"], state.modules))
        return state.handles[-1]

    client = types.ModuleType("marcarr.client")
    client.register_app = register_app
    client.APIError = APIError
    package = types.ModuleType("marcarr")
    package.client = client
    monkeypatch.setitem(sys.modules, "marcarr", package)
    monkeypatch.setitem(sys.modules, "marcarr.client", client)
    monkeypatch.setattr(marcarr_app, "FIRST_RETRY", 0.01)
    monkeypatch.setattr(marcarr_app, "MAX_RETRY", 0.02)
    return state


def config(tmp_path, **conn):
    cfg = Config.load(tmp_path / "config.yaml")
    cfg.apply_and_save({"marcarr": conn})
    return cfg


def until(check, seconds=5.0):
    end = time.monotonic() + seconds
    while not check():
        assert time.monotonic() < end, "timed out"
        time.sleep(0.005)


@pytest.fixture
def registrar(tmp_path):
    made = []

    def build(**conn):
        made.append(marcarr_app.Registrar(config(tmp_path, **conn)))
        return made[-1]

    yield build
    for r in made:
        r.stop()


@pytest.mark.parametrize("conn", [{}, {"api_key": "mk_harbor"}, {"url": URL}])
def test_nothing_starts_until_a_url_and_a_key_are_set(upstream, registrar, conn):
    r = registrar(**conn)
    r.start()
    assert r._thread is None and upstream.calls == []
    assert r.status() == {"configured": False, "registered": False, "error": "", "needs": [],
                          "modules": {}}


def test_it_registers_as_doblarr_with_a_heartbeat(upstream, registrar):
    r = registrar(url=URL, api_key="mk_harbor")
    r.start()
    until(lambda: r.status()["registered"])
    assert upstream.calls == [{"name": "doblarr", "needs": [], "url": URL, "api_key": "mk_harbor",
                               "version": doblarr.__version__, "heartbeat": True}]
    assert r.status() == {"configured": True, "registered": True, "error": "", "needs": [],
                          "modules": {}}


def test_the_register_key_wins_and_the_api_key_is_the_fallback(tmp_path):
    assert marcarr_app.register_key(config(tmp_path, api_key="mk_harbor")) == "mk_harbor"
    both = config(tmp_path, api_key="mk_harbor", register_key="mk_register")
    assert marcarr_app.register_key(both) == "mk_register"


def test_needs_are_the_modules_the_visual_pass_reads_and_only_while_it_reads_them(tmp_path):
    assert marcarr_app.needs(config(tmp_path, url=URL, api_key="mk_harbor")) == []
    on = config(tmp_path, url=URL, api_key="mk_harbor", use_for_vision=True)
    assert marcarr_app.needs(on) == ["shots", "scenes"]
    # A register-only key cannot read the analysis, and a visual pass that is off reads nothing.
    assert marcarr_app.needs(config(tmp_path, api_key="")) == []
    on.apply_and_save({"marcarr": {"api_key": "mk_harbor"}, "vision": {"backend": "off"}})
    assert marcarr_app.needs(on) == []


def test_the_first_registration_is_retried_while_marcarr_is_down(upstream, registrar, caplog):
    upstream.fail = [APIError("Marcarr unreachable: ConnectionError"), OSError("boom")]
    r = registrar(url=URL, api_key="mk_harbor")
    with caplog.at_level(logging.WARNING, logger="doblarr.marcarr"):
        r.start()
        until(lambda: r.status()["registered"])
    assert len(upstream.calls) == 3 and r.status()["error"] == ""
    assert "not registered (trying again" in caplog.text


def test_a_refused_key_is_reported_and_stops_with_the_registrar(upstream, registrar):
    upstream.fail = [APIError("Marcarr returned HTTP 403: this key lacks apps:register", 403)] * 500
    r = registrar(url=URL, api_key="mk_harbor")
    r.start()
    until(lambda: len(upstream.calls) >= 2)
    status = r.status()
    assert not status["registered"] and "apps:register" in status["error"]
    thread = r._thread
    r.stop()
    assert not thread.is_alive()


def test_a_missing_install_is_reported_once_and_not_retried(monkeypatch, registrar):
    monkeypatch.setitem(sys.modules, "marcarr", None)   # makes the import fail
    monkeypatch.setattr(marcarr_app, "FIRST_RETRY", 0.01)
    r = registrar(url=URL, api_key="mk_harbor")
    r.start()
    r._thread.join(timeout=5)
    assert not r._thread.is_alive()
    assert 'pip install "doblarr[marcarr]"' in r.status()["error"]
    assert r.status()["configured"] and not r.status()["registered"]


def test_module_status_and_why_a_needed_module_does_not_run(upstream, registrar):
    upstream.modules = {"scenes": module(enabled=False, state="forced_off",
                                         detail="Turned off in Settings")}
    r = registrar(url=URL, api_key="mk_harbor", use_for_vision=True)
    r.start()
    until(lambda: r.status()["registered"])
    assert r.status()["needs"] == ["shots", "scenes"]
    assert r.status()["modules"] == {
        "shots": {"status": "available", "enabled": True, "state": "on", "detail": "",
                  "install": ""},
        "scenes": {"status": "available", "enabled": False, "state": "forced_off",
                   "detail": "Turned off in Settings", "install": ""}}
    assert marcarr_app.module_note("shots") == ""
    assert marcarr_app.module_note("shots", "scenes") == "scenes: Turned off in Settings"
    upstream.handles[0].last_error = APIError("Marcarr unreachable")   # a failed heartbeat
    assert r.status()["error"] == "Marcarr unreachable" and r.status()["registered"]
    r.stop()
    assert marcarr_app.module_note("scenes") == ""


def test_a_changed_key_or_need_registers_again_and_stops_the_old_heartbeat(upstream, registrar):
    r = registrar(url=URL, api_key="mk_harbor")
    r.start()
    until(lambda: r.status()["registered"])
    r.start()    # a settings save that changed nothing here
    assert len(upstream.calls) == 1 and not upstream.handles[0].stopped
    r.config.apply_and_save({"marcarr": {"register_key": "mk_register", "use_for_vision": True}})
    r.start()
    until(lambda: len(upstream.handles) == 2 and r.status()["registered"])
    assert upstream.handles[0].stopped and not upstream.handles[1].stopped
    assert upstream.calls[1]["api_key"] == "mk_register"
    assert upstream.calls[1]["needs"] == ["shots", "scenes"]
    r.config.apply_and_save({"marcarr": {"url": ""}})
    r.start()
    assert upstream.handles[1].stopped and not r.status()["configured"]


def test_a_registration_that_lands_after_stop_is_stopped(upstream, registrar, monkeypatch):
    gate, entered = threading.Event(), threading.Event()
    real = sys.modules["marcarr.client"].register_app

    def slow(**kwargs):
        entered.set()
        gate.wait(5)
        return real(**kwargs)

    monkeypatch.setattr(sys.modules["marcarr.client"], "register_app", slow)
    monkeypatch.setattr(marcarr_app, "JOIN_TIMEOUT", 0.01)
    r = registrar(url=URL, api_key="mk_harbor")
    r.start()
    entered.wait(5)
    thread = r._thread
    r.stop()
    gate.set()
    thread.join(timeout=5)
    assert upstream.handles[0].stopped and not r.status()["registered"]


# -- the server ---------------------------------------------------------------

def _server_config(tmp_path, **conn):
    cfg = Config.load(tmp_path / "config.yaml")
    cfg.apply_and_save({"paths": {"work_dir": str(tmp_path / "work")},
                        "web": {"api_key": "door"}, "marcarr": conn})
    return cfg


def test_the_server_starts_and_answers_while_marcarr_refuses(upstream, tmp_path):
    upstream.fail = [APIError("Marcarr returned HTTP 401: bad key", 401)] * 500
    with TestClient(create_app(_server_config(tmp_path, url=URL, api_key="mk_harbor"))) as c:
        assert c.get("/api/health", headers={"X-Api-Key": "door"}).status_code == 200
        until(lambda: upstream.calls)
        assert c.get("/api/marcarr/status").status_code == 401
        until(lambda: c.get("/api/marcarr/status", headers={"X-Api-Key": "door"}).json()["error"])
        body = c.get("/api/marcarr/status", headers={"X-Api-Key": "door"}).json()
        assert body == {"configured": True, "registered": False, "needs": [], "modules": {},
                        "error": "Marcarr returned HTTP 401: bad key"}


def test_the_server_starts_without_the_marcarr_package(monkeypatch, tmp_path):
    monkeypatch.setitem(sys.modules, "marcarr", None)
    with TestClient(create_app(_server_config(tmp_path, url=URL, api_key="mk_harbor"))) as c:
        assert c.get("/api/health", headers={"X-Api-Key": "door"}).status_code == 200
        until(lambda: c.get("/api/marcarr/status", headers={"X-Api-Key": "door"}).json()["error"])


def test_status_saving_settings_and_shutdown_on_a_running_server(upstream, tmp_path):
    upstream.modules = {"shots": module(status="missing_extra", enabled=False,
                                        state="unavailable", detail="shots needs marcarr[analysis]",
                                        install='pip install "marcarr[analysis]"')}
    app = create_app(_server_config(tmp_path))
    with TestClient(app) as c:
        c.headers["X-Api-Key"] = "door"
        assert c.get("/api/marcarr/status").json()["configured"] is False
        assert upstream.calls == []
        saved = c.post("/api/config", json={"marcarr": {
            "url": URL, "api_key": "mk_harbor", "register_key": "mk_register",
            "use_for_vision": True}}).json()["config"]["marcarr"]
        assert saved["register_key"] == SECRET_SENTINEL and saved["api_key"] == SECRET_SENTINEL
        until(lambda: c.get("/api/marcarr/status").json()["registered"])
        body = c.get("/api/marcarr/status").json()
        assert body["needs"] == ["shots", "scenes"] and body["error"] == ""
        assert body["modules"]["shots"] == {
            "status": "missing_extra", "enabled": False, "state": "unavailable",
            "detail": "shots needs marcarr[analysis]", "install": 'pip install "marcarr[analysis]"'}
        assert body["modules"]["scenes"]["enabled"] is True
        assert "mk_" not in str(body)
        assert upstream.calls[0]["api_key"] == "mk_register"
        assert not upstream.handles[0].stopped
    assert upstream.handles[0].stopped    # the heartbeat ends with the server


# -- the register key is a secret ---------------------------------------------

def test_the_register_key_is_a_secret(tmp_path, monkeypatch):
    cfg = config(tmp_path, url=URL, api_key="mk_harbor", register_key="mk_register")
    assert cfg.as_dict(redact_secrets=True)["marcarr"]["register_key"] == SECRET_SENTINEL
    cfg.apply_and_save({"marcarr": {"url": URL, "register_key": SECRET_SENTINEL}})
    assert cfg["marcarr"]["register_key"] == "mk_register"
    # A moved URL drops both keys; a key sent with the new URL is kept.
    cfg.apply_and_save({"marcarr": {"url": "http://elsewhere:7470", "api_key": "mk_new",
                                    "register_key": SECRET_SENTINEL}})
    assert cfg["marcarr"]["register_key"] == "" and cfg["marcarr"]["api_key"] == "mk_new"
    with pytest.raises(InvalidSettings):
        check_overrides({"marcarr.register_key": "mk_other"})
    monkeypatch.setenv("DOBLARR_MARCARR_REGISTER_KEY", "mk_env")
    assert Config.load(tmp_path / "config.yaml")["marcarr"]["register_key"] == "mk_env"


# -- the visual pass says why Marcarr was not used ------------------------------

def test_the_fallback_warning_and_the_shots_record_say_why(upstream, registrar, tmp_path,
                                                           monkeypatch, caplog):
    from doblarr.clients.marcarr import MarcarrError
    from doblarr.vision import faces, media, pipeline
    from doblarr.vision import marcarr as vision_marcarr

    upstream.modules = {"shots": module(enabled=False, state="forced_off",
                                        detail="Turned off in Settings")}
    r = registrar(url=URL, api_key="mk_harbor", use_for_vision=True)
    r.start()
    until(lambda: r.status()["registered"])

    class Client:
        def __init__(self, url, api_key):
            pass

        def analysis(self, vid):
            raise MarcarrError("Marcarr returned HTTP 404: video not found", status=404)

    info = {"width": 640, "height": 360, "fps": 24.0, "duration": 60.0}
    monkeypatch.setattr(vision_marcarr, "MarcarrClient", Client)
    monkeypatch.setattr(media, "shots", lambda path, cancel=None: {
        "method": "ffmpeg-scene/1", "video": info, "cuts": 0,
        "shots": [{"id": "shot-0000", "start": 0.0, "end": 60.0}]})
    monkeypatch.setattr(faces, "load", lambda config, domain: SimpleNamespace(
        detectors=[], unavailable={"anime": "no model"}))
    video = tmp_path / "Harbor Lights S01E02.mkv"
    video.write_bytes(b"picture")
    job = SimpleNamespace(metrics={"identity": {"content_key": "c0ffee00harborlights00001"}},
                          source_lang="ja", input_file=video, kind="dub", segments=[])
    why = ("Marcarr returned HTTP 404: video not found "
           "(Marcarr: shots: Turned off in Settings)")
    with caplog.at_level(logging.WARNING, logger="doblarr.vision.marcarr"):
        shots = pipeline.run(job, tmp_path, r.config)["shots"]
    assert why in caplog.text
    assert shots["method"] == "ffmpeg-scene/1"
    assert shots["marcarr"] == {"used": False, "reason": why}
    assert pipeline._source_note(shots) == {"marcarr": why}
    # Marcarr switched off again: the saved shots are reused without the old note.
    r.config.apply_and_save({"marcarr": {"use_for_vision": False}})
    assert "marcarr" not in pipeline.run(job, tmp_path, r.config)["shots"]
    assert Path(video).exists()
