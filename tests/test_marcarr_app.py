"""Registering with Marcarr as an app: the real `marcarr.client`, with Marcarr's
HTTP answers played by a stand-in. No network and no Marcarr server."""

import hashlib
import hmac
import json
import logging
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import pytest
import requests
from fastapi.testclient import TestClient

import doblarr
from doblarr import marcarr_app
from doblarr.config import SECRET_SENTINEL, Config, check_overrides
from doblarr.errors import InvalidSettings
from doblarr.server import create_app

URL = "http://m:7470"
SECRET = "harbor-lights-hook-secret"
ON = {"status": "available", "enabled": True, "state": "on", "detail": "", "install": "",
      "effective": "on", "reason": "", "blocked_by": [], "degraded_by": []}


def module(**fields):
    return {**ON, **fields}


OFF = module(enabled=False, state="forced_off", effective="forced_off",
             detail="Turned off in Settings", reason="Turned off in Settings")
DEGRADED = module(effective="degraded", degraded_by=["subtitles"],
                  reason="Runs without subtitles: subtitles is turned off in Settings")
BLOCKED = module(enabled=False, state="blocked", effective="blocked", blocked_by=["shots"],
                 detail="Needs shots is turned off in Settings",
                 reason="Needs shots is turned off in Settings")


class Reply:
    def __init__(self, status, body):
        self.status_code, self.headers = status, {}
        self.content = json.dumps(body).encode()
        self.text = self.content.decode()

    def json(self):
        return json.loads(self.content)


@pytest.fixture
def upstream(monkeypatch):
    """Marcarr's side of POST /apps/register: records each call, answers what `fail`
    holds first (an exception, or (status, detail)), then with `modules`."""
    state = SimpleNamespace(calls=[], fail=[], modules={}, kwargs=[], gate=None, every=21600)

    def request(session, method, url, **kwargs):
        if state.gate is not None:
            state.gate.wait(5)
        body = kwargs.get("json") or {}
        state.calls.append({"method": method, "url": url, "key": session.headers.get("X-Api-Key"),
                            "timeout": kwargs.get("timeout"), **body})
        if state.fail:
            answer = state.fail.pop(0)
            if isinstance(answer, Exception):
                raise answer
            return Reply(answer[0], {"detail": answer[1]})
        return Reply(200, {
            "app": {"name": body["name"], "needs": body["needs"]}, "webhook_secret": SECRET,
            "heartbeat_seconds": state.every,
            "modules": {n: state.modules.get(n, ON) for n in body["needs"]}})

    real = marcarr_app.upstream.register_app

    def register_app(*args, **kwargs):
        state.kwargs.append(kwargs)
        return real(*args, **kwargs)

    monkeypatch.setattr(requests.Session, "request", request)
    monkeypatch.setattr(marcarr_app.upstream, "register_app", register_app)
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


def registered(r):
    """Registered, and the thread has handed over the heartbeat handle."""
    until(lambda: r.status()["registered"] and r._handle is not None)
    return r._handle


@pytest.mark.parametrize("conn", [{}, {"api_key": "mk_harbor"}, {"url": URL}])
def test_nothing_starts_until_a_url_and_a_key_are_set(upstream, registrar, conn):
    r = registrar(**conn)
    r.start()
    assert r._thread is None and upstream.calls == []
    assert r.status() == {"configured": False, "registered": False, "error": "", "needs": [],
                          "last_heartbeat": None, "fallback": "", "dropped": [],
                          "modules": {}}


def test_it_registers_through_register_app_with_a_heartbeat_and_a_callback(upstream, registrar):
    r = registrar(url=URL, api_key="mk_harbor")
    r.start()
    handle = registered(r)
    kwargs = upstream.kwargs[0]
    assert callable(kwargs.pop("on_reply")) and callable(kwargs.pop("on_attempt_failed"))
    client = kwargs.pop("client")
    assert type(client) is marcarr_app.upstream.MarcarrClient and client.timeout == 10
    assert kwargs.pop("stop") is r._stop and "fallback" not in kwargs    # the default: on
    assert kwargs == {"version": doblarr.__version__, "heartbeat": True, "retries": None,
                      "backoff": 0.01, "max_backoff": 0.02, "timeout": 10,
                      "retry_statuses": {401, 403, 409},
                      "base_url": "auto", "port": 6363, "webhook_url": "/hooks/marcarr"}
    assert upstream.calls == [{
        "method": "POST", "url": URL + "/api/v1/apps/register", "key": "mk_harbor",
        "timeout": 10, "name": "doblarr", "version": doblarr.__version__, "needs": [],
        "base_url": "auto", "port": 6363, "webhook_url": "/hooks/marcarr"}]
    assert handle.thread.is_alive()     # Marcarr's own heartbeat thread
    assert r.status() == {
        "configured": True, "registered": True, "error": "", "needs": [], "modules": {},
        "fallback": "", "dropped": [],
        "last_heartbeat": handle.last_heartbeat.isoformat(timespec="seconds")}


def test_the_callback_names_the_port_the_server_listens_on(upstream, tmp_path):
    r = marcarr_app.Registrar(config(tmp_path, url=URL, api_key="mk_harbor"), port=7001)
    r.start()
    registered(r)
    r.stop()
    assert upstream.calls[0]["port"] == 7001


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


def test_the_first_registration_is_retried_while_marcarr_is_down_or_refuses(upstream, registrar,
                                                                           caplog):
    # 404 is a Marcarr older than app registration, which may be upgraded meanwhile.
    upstream.fail = [requests.ConnectionError("refused"), (503, "starting"), (401, "bad key"),
                     (403, "this key lacks apps:register"), (409, "registered with another key"),
                     (404, "Not Found")]
    r = registrar(url=URL, api_key="mk_harbor")
    with caplog.at_level(logging.WARNING, logger="marcarr"):
        r.start()
        registered(r)
    assert len(upstream.calls) == 7 and r.status()["error"] == ""
    assert "trying again" in caplog.text


def test_a_refused_key_is_reported_and_stop_ends_the_retries(upstream, registrar):
    upstream.fail = [(403, "this key lacks apps:register")] * 5000
    r = registrar(url=URL, api_key="mk_harbor")
    r.start()
    until(lambda: len(upstream.calls) >= 2 and r.status()["error"])
    status = r.status()
    assert not status["registered"] and "apps:register" in status["error"]
    thread = r._thread
    r.stop()
    thread.join(timeout=5)
    assert not thread.is_alive()
    calls = len(upstream.calls)
    time.sleep(0.1)
    assert len(upstream.calls) == calls and r.status()["error"] == ""


def test_a_refusal_that_waiting_cannot_fix_is_kept_and_not_retried(upstream, registrar):
    # The first 400 is taken for a refused callback address; the second is the manifest.
    upstream.fail = [(400, "no callback here"), (400, "bad manifest")]
    r = registrar(url=URL, api_key="mk_harbor")
    r.start()
    r._thread.join(timeout=5)
    assert len(upstream.calls) == 2
    assert r.status()["error"] == "Marcarr returned HTTP 400: bad manifest"
    assert r.status()["configured"] and not r.status()["registered"]


def test_a_refused_callback_address_registers_without_it(upstream, registrar):
    upstream.fail = [(400, "app base_url: link-local addresses are not called")]
    r = registrar(url=URL, api_key="mk_harbor")
    r.start()
    registered(r)
    assert [c.get("webhook_url") for c in upstream.calls] == ["/hooks/marcarr", ""]
    assert upstream.calls[1]["base_url"] == ""
    status = r.status()
    assert status["error"] == "" and status["registered"]
    assert status["dropped"] == ["base_url", "webhook_url"]
    assert "link-local addresses are not called" in status["fallback"]


def test_stop_ends_the_wait_between_tries_at_once_and_nothing_is_called_after(upstream,
                                                                              registrar,
                                                                              monkeypatch):
    monkeypatch.setattr(marcarr_app, "FIRST_RETRY", 60.0)
    monkeypatch.setattr(marcarr_app, "MAX_RETRY", 60.0)
    upstream.fail = [(503, "starting")]
    r = registrar(url=URL, api_key="mk_harbor")
    r.start()
    until(lambda: r.status()["error"] == "Marcarr returned HTTP 503: starting")
    thread, began = r._thread, time.monotonic()
    r.stop()
    thread.join(timeout=5)
    assert not thread.is_alive() and time.monotonic() - began < 2
    time.sleep(0.05)
    assert len(upstream.calls) == 1 and r.status()["error"] == ""


def test_module_status_blocked_is_off_and_degraded_still_counts_as_running(upstream, registrar):
    upstream.modules = {"shots": DEGRADED, "scenes": BLOCKED}
    r = registrar(url=URL, api_key="mk_harbor", use_for_vision=True)
    r.start()
    registered(r)
    assert r.status()["needs"] == ["shots", "scenes"]
    assert r.status()["modules"] == {"shots": DEGRADED, "scenes": BLOCKED}
    assert r.status()["modules"]["shots"]["enabled"] is True
    # Only a module that does not run explains a fallback; a degraded one is a note.
    assert marcarr_app.module_note("shots") == ""
    assert marcarr_app.module_note("shots", "scenes") == (
        "scenes: Needs shots is turned off in Settings")
    assert marcarr_app.degraded_note("shots", "scenes") == (
        "shots: Runs without subtitles: subtitles is turned off in Settings")
    r.stop()
    assert marcarr_app.module_note("scenes") == "" and marcarr_app.degraded_note("shots") == ""


def test_each_heartbeat_reply_updates_the_status_and_a_failed_one_keeps_it(upstream, registrar,
                                                                          caplog):
    r = registrar(url=URL, api_key="mk_harbor", use_for_vision=True)
    r.start()
    handle = registered(r)
    assert r.status()["modules"]["scenes"]["enabled"]
    handle.last_heartbeat = handle.last_heartbeat.replace(year=2001)
    upstream.modules = {"scenes": OFF}
    with caplog.at_level(logging.INFO, logger="doblarr.marcarr"):
        handle.beat()
        assert r.status()["modules"]["scenes"] == OFF
        assert not r.status()["last_heartbeat"].startswith("2001")
        assert "scenes is not running there: Turned off in Settings" in caplog.text
        upstream.modules = {"scenes": DEGRADED}
        handle.beat()
        assert r.status()["error"] == "" and r.status()["modules"]["scenes"] == DEGRADED
        assert "scenes runs there, with less to go on: Runs without subtitles" in caplog.text
        upstream.modules = {}
        handle.beat()
        assert "scenes is running there again" in caplog.text


def test_a_failed_heartbeat_shows_as_the_error_until_one_works_again(upstream, registrar):
    upstream.every = 1          # Marcarr asks for a heartbeat every second
    r = registrar(url=URL, api_key="mk_harbor", use_for_vision=True)
    r.start()
    registered(r)
    upstream.fail = [requests.ConnectionError("refused")]
    until(lambda: r.status()["error"] == "Marcarr unreachable: ConnectionError")
    assert r.status()["registered"] and r.status()["modules"]["scenes"] == ON
    until(lambda: not upstream.fail and r.status()["error"] == "")
    r.stop()
    time.sleep(0.05)            # a call on the wire may still land
    calls = len(upstream.calls)
    time.sleep(0.1)
    assert len(upstream.calls) == calls


def test_a_heartbeat_sent_by_hand_reports_its_failure_the_same_way(upstream, registrar):
    r = registrar(url=URL, api_key="mk_harbor", use_for_vision=True)
    r.start()
    handle = registered(r)
    upstream.fail = [(503, "restarting")]
    with pytest.raises(marcarr_app.upstream.APIError):
        handle.beat()
    assert r.status()["error"] == "Marcarr returned HTTP 503: restarting"
    assert r.status()["registered"] and r.status()["modules"]["scenes"] == ON
    handle.last_error = None        # the handle is the one source once registered
    assert r.status()["error"] == ""
    upstream.fail = [requests.ConnectionError("refused")]
    with pytest.raises(marcarr_app.upstream.APIError):
        handle.beat()
    assert r.status()["error"] == "Marcarr unreachable: ConnectionError"
    handle.beat()
    assert r.status()["error"] == "" and handle.last_error is None


def test_a_changed_key_or_need_registers_again_and_stops_the_old_heartbeat(upstream, registrar):
    r = registrar(url=URL, api_key="mk_harbor")
    r.start()
    first = registered(r)
    r.start()    # a settings save that changed nothing here
    assert len(upstream.calls) == 1 and first.thread.is_alive()
    r.config.apply_and_save({"marcarr": {"register_key": "mk_register", "use_for_vision": True}})
    r.start()
    until(lambda: len(upstream.calls) == 2)
    second = registered(r)
    until(lambda: not first.thread.is_alive())
    assert second.thread.is_alive()
    assert upstream.calls[1]["key"] == "mk_register"
    assert upstream.calls[1]["needs"] == ["shots", "scenes"]
    r.config.apply_and_save({"marcarr": {"url": ""}})
    r.start()
    until(lambda: not second.thread.is_alive())
    assert not r.status()["configured"]


def test_a_registration_that_lands_after_stop_is_stopped(upstream, registrar):
    upstream.gate = threading.Event()
    r = registrar(url=URL, api_key="mk_harbor")
    r.start()
    thread = r._thread
    r.stop()
    upstream.gate.set()
    thread.join(timeout=5)
    assert not thread.is_alive() and len(upstream.calls) == 1
    assert not r.status()["registered"] and r._handle is None
    until(lambda: not [t for t in threading.enumerate()
                       if t.name == "marcarr-heartbeat-doblarr"])


# -- the server ---------------------------------------------------------------

def _server_config(tmp_path, **conn):
    cfg = Config.load(tmp_path / "config.yaml")
    cfg.apply_and_save({"paths": {"work_dir": str(tmp_path / "work")},
                        "web": {"api_key": "door"}, "marcarr": conn})
    return cfg


def test_the_server_starts_and_answers_while_marcarr_refuses(upstream, tmp_path):
    upstream.fail = [(401, "bad key")] * 5000
    with TestClient(create_app(_server_config(tmp_path, url=URL, api_key="mk_harbor"))) as c:
        assert c.get("/api/health", headers={"X-Api-Key": "door"}).status_code == 200
        until(lambda: upstream.calls)
        assert c.get("/api/marcarr/status").status_code == 401
        until(lambda: c.get("/api/marcarr/status", headers={"X-Api-Key": "door"}).json()["error"])
        body = c.get("/api/marcarr/status", headers={"X-Api-Key": "door"}).json()
        assert body == {"configured": True, "registered": False, "needs": [], "modules": {},
                        "last_heartbeat": None, "fallback": "", "dropped": [],
                        "error": "Marcarr returned HTTP 401: bad key"}


def test_status_saving_settings_and_shutdown_on_a_running_server(upstream, tmp_path):
    upstream.modules = {"shots": module(
        status="missing_extra", enabled=False, state="unavailable", effective="unavailable",
        detail="shots needs marcarr[analysis]", reason="shots needs marcarr[analysis]",
        install='pip install "marcarr[analysis]"')}
    app = create_app(_server_config(tmp_path), port=7001)
    with TestClient(app) as c:
        c.headers["X-Api-Key"] = "door"
        assert c.get("/api/marcarr/status").json()["configured"] is False
        assert upstream.calls == []
        saved = c.post("/api/config", json={"marcarr": {
            "url": URL, "api_key": "mk_harbor", "register_key": "mk_register",
            "use_for_vision": True}}).json()["config"]["marcarr"]
        assert saved["register_key"] == SECRET_SENTINEL and saved["api_key"] == SECRET_SENTINEL
        handle = registered(app.state.marcarr)
        body = c.get("/api/marcarr/status").json()
        assert body["needs"] == ["shots", "scenes"] and body["error"] == ""
        assert body["last_heartbeat"]
        assert body["modules"]["shots"] == upstream.modules["shots"]
        assert body["modules"]["scenes"] == ON
        assert "mk_" not in str(body) and SECRET not in str(body)
        assert upstream.calls[0]["key"] == "mk_register" and upstream.calls[0]["port"] == 7001
        assert handle.thread.is_alive()
    until(lambda: not handle.thread.is_alive())    # the heartbeat ends with the server


# -- Marcarr's callback -------------------------------------------------------

def signed(body: bytes, secret: str = SECRET, at: float | None = None) -> dict:
    stamp = str(int(time.time() if at is None else at))
    digest = hmac.new(secret.encode(), stamp.encode() + b"." + body, hashlib.sha256).hexdigest()
    return {"X-Marcarr-Timestamp": stamp, "X-Marcarr-Signature-V2": "sha256=" + digest,
            "X-Marcarr-Event": "modules.changed", "Content-Type": "application/json"}


def changed(**modules) -> bytes:
    return json.dumps({"event": "modules.changed", "app": "doblarr", "modules": modules}).encode()


def test_a_signed_callback_updates_the_module_status_without_an_api_key(upstream, tmp_path):
    app = create_app(_server_config(tmp_path, url=URL, api_key="mk_harbor", use_for_vision=True))
    with TestClient(app) as c:
        body = changed(shots=ON, scenes=BLOCKED)
        registered(app.state.marcarr)
        key = {"X-Api-Key": "door"}
        assert c.get("/api/marcarr/status", headers=key).json()["modules"]["scenes"] == ON
        calls = len(upstream.calls)
        assert c.post("/hooks/marcarr", content=body, headers=signed(body)).json() == {"ok": True}
        status = c.get("/api/marcarr/status", headers=key).json()
        assert status["modules"] == {"shots": ON, "scenes": BLOCKED} and status["registered"]
        assert marcarr_app.module_note("scenes") == "scenes: Needs shots is turned off in Settings"
        assert len(upstream.calls) == calls     # read from the call itself, Marcarr is not asked
        # Another event, or another app's, is accepted and changes nothing.
        other = json.dumps({"event": "job.done", "modules": {}}).encode()
        assert c.post("/hooks/marcarr", content=other, headers=signed(other)).status_code == 200
        assert c.get("/api/marcarr/status", headers=key).json()["modules"]["scenes"] == BLOCKED


def test_a_callback_without_marcarrs_signature_is_refused(upstream, tmp_path):
    app = create_app(_server_config(tmp_path, url=URL, api_key="mk_harbor", use_for_vision=True))
    with TestClient(app) as c:
        registered(app.state.marcarr)
        body = changed(shots=OFF, scenes=OFF)
        v1 = "sha256=" + hmac.new(SECRET.encode(), body, hashlib.sha256).hexdigest()
        for headers in (
                {}, {"X-Api-Key": "door"},                      # our own key is not a signature
                signed(body, "another-secret"),
                signed(changed(shots=ON)),                      # signed for another body
                signed(body, at=time.time() - 3600),            # a replay of an old call
                {"X-Marcarr-Signature": v1}):                   # the version without a timestamp
            r = c.post("/hooks/marcarr", content=body, headers=headers)
            assert r.status_code == 401 and r.json() == {"error": "missing or invalid signature"}
        big = b"x" * (64 * 1024 + 1)
        assert c.post("/hooks/marcarr", content=big, headers=signed(big)).status_code == 413
        status = c.get("/api/marcarr/status", headers={"X-Api-Key": "door"}).json()
        assert status["modules"] == {"shots": ON, "scenes": ON}


def test_a_callback_is_refused_while_nothing_is_registered(upstream, tmp_path):
    with TestClient(create_app(_server_config(tmp_path))) as c:
        body = changed(shots=OFF)
        assert c.post("/hooks/marcarr", content=body, headers=signed(body, "")).status_code == 401
        assert c.post("/hooks/marcarr", content=body, headers=signed(body)).status_code == 401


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

    upstream.modules = {"shots": OFF, "scenes": DEGRADED}   # degraded adds nothing to the reason
    r = registrar(url=URL, api_key="mk_harbor", use_for_vision=True)
    r.start()
    registered(r)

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
