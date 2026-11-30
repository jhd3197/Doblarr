"""Testing a service address from Settings, and the update check."""

import pytest
import requests
import yaml
from fastapi.testclient import TestClient

from doblarr import connection_test, updates
from doblarr.config import SECRET_SENTINEL, Config
from doblarr.errors import ArrClientError
from doblarr.server import create_app

KEY = {"X-Api-Key": "admin"}


@pytest.fixture
def client(tmp_path):
    path = tmp_path / "config.yaml"
    path.write_text(yaml.safe_dump({
        "web": {"api_key": "admin"},
        "connect": {"radarr_url": "http://radarr.test:7878", "radarr_api_key": "STORED",
                    "plex_url": "http://plex.test:32400", "plex_token": "PLEXTOKEN"},
    }), encoding="utf-8")
    return TestClient(create_app(Config.load(path)))


@pytest.fixture
def probes(monkeypatch):
    """Each probe the endpoint makes, as (service, url, secret), instead of a call."""
    seen = []
    monkeypatch.setattr(connection_test, "_probe",
                        lambda service, url, secret: seen.append((service, url, secret)) or "5.2")
    return seen


def post(client, service, body, headers=KEY):
    return client.post(f"/api/config/test/{service}", json=body, headers=headers)


def test_a_typed_secret_is_tested_without_being_saved(client, probes):
    r = post(client, "radarr", {"url": "http://radarr.test:7878", "api_key": "TYPED"})
    assert r.json() == {"ok": True, "message": "Connected to Radarr 5.2"}
    assert probes == [("radarr", "http://radarr.test:7878", "TYPED")]
    shown = client.get("/api/config", headers=KEY).json()["connect"]["radarr_api_key"]
    assert shown == SECRET_SENTINEL
    assert client.app.state.services.config["connect"]["radarr_api_key"] == "STORED"


@pytest.mark.parametrize("body", [{}, {"api_key": SECRET_SENTINEL}, {"api_key": "••••"}])
def test_a_masked_or_missing_secret_falls_back_to_the_stored_one(client, probes, body):
    assert post(client, "radarr", {"url": "http://radarr.test:7878/", **body}).json()["ok"]
    assert probes == [("radarr", "http://radarr.test:7878/", "STORED")]


def test_plex_takes_its_token_under_either_name(client, probes):
    post(client, "plex", {"url": "http://plex.test:32400", "token": SECRET_SENTINEL})
    post(client, "plex", {"url": "http://plex.test:32400", "token": "NEW"})
    assert [p[2] for p in probes] == ["PLEXTOKEN", "NEW"]


def test_a_cleared_secret_is_tested_empty(client, probes):
    post(client, "radarr", {"url": "http://radarr.test:7878", "api_key": ""})
    assert probes == [("radarr", "http://radarr.test:7878", "")]


def test_the_stored_secret_is_not_sent_to_another_address(client, monkeypatch):
    seen = []

    def refuse(service, url, secret):
        seen.append(secret)
        raise ArrClientError("Radarr rejected the API key (401)", status=401)
    monkeypatch.setattr(connection_test, "_probe", refuse)
    r = post(client, "radarr", {"url": "http://elsewhere.test:7878", "api_key": SECRET_SENTINEL})
    assert seen == [""]
    assert r.json() == {"ok": False, "message": "Radarr refused the key (401). The saved key is "
                                                "not sent to a new address; enter it again"}


def test_a_failure_says_why_and_never_echoes_the_secret_or_the_body(client, monkeypatch):
    def fail(service, url, secret):
        raise ArrClientError(f"Radarr 500 on GET /status: key={secret} trace", status=500)
    monkeypatch.setattr(connection_test, "_probe", fail)
    r = post(client, "radarr", {"url": "http://radarr.test:7878", "api_key": "TYPED"})
    assert r.status_code == 200
    assert r.json() == {"ok": False, "message": "Radarr answered 500"}

    def unreachable(service, url, secret):
        raise ArrClientError(f"Radarr unreachable at {url}: refused ({secret})")
    monkeypatch.setattr(connection_test, "_probe", unreachable)
    body = post(client, "radarr", {"url": "http://radarr.test:7878", "api_key": "TYPED"}).json()
    assert body["ok"] is False and "unreachable" in body["message"]
    assert "TYPED" not in body["message"]


def test_marcarr_is_not_called_without_a_key(client):
    body = post(client, "marcarr", {"url": "http://marcarr.test:7470", "api_key": ""}).json()
    assert body["ok"] is False and "API key" in body["message"]


def test_the_real_clients_make_one_short_call(client, monkeypatch):
    calls = []

    def request(self, method, url, **kwargs):
        calls.append((method, url, self.headers.get("X-Api-Key"), kwargs["timeout"]))
        raise requests.ConnectionError("refused")
    monkeypatch.setattr(requests.Session, "request", request)
    body = post(client, "sonarr", {"url": "http://sonarr.test:8989", "api_key": "K"}).json()
    assert body["ok"] is False and "Sonarr unreachable" in body["message"]
    assert calls == [("GET", "http://sonarr.test:8989/api/v3/system/status", "K",
                      connection_test.TIMEOUT)]
    for service, path in [("plex", "/"), ("voicebox", "/health"), ("voicestudio", "/health")]:
        calls.clear()
        body = post(client, service, {"url": "http://svc.test:1", "api_key": "K"}).json()
        assert body["ok"] is False
        assert [c[1] for c in calls] == [f"http://svc.test:1{path}"]     # once, no retry


@pytest.mark.parametrize("url", ["file:///etc/passwd", "ftp://radarr.test", "radarr.test:7878",
                                 "javascript:alert(1)", "", "http://"])
def test_only_http_addresses_are_tested(client, probes, url):
    r = post(client, "radarr", {"url": url, "api_key": "K"})
    assert r.status_code == 422 and "http://" in r.json()["error"]
    assert probes == []


def test_unknown_service_auth_and_host(client, probes):
    assert post(client, "nope", {"url": "http://x.test"}).status_code == 404
    body = {"url": "http://radarr.test:7878"}
    assert post(client, "radarr", body, headers={}).status_code == 401
    rebound = {**KEY, "Host": "rebind.example"}
    assert post(client, "radarr", body, headers=rebound).status_code == 400
    assert client.get("/api/updates").status_code == 401
    assert probes == []


@pytest.mark.parametrize("mask", [SECRET_SENTINEL, "••••"])
def test_saving_keeps_a_masked_secret_and_clears_an_empty_one(client, mask):
    saved = lambda: client.app.state.services.config["connect"]  # noqa: E731
    client.post("/api/config", headers=KEY,
                json={"connect": {"radarr_api_key": mask, "plex_token": mask}})
    assert (saved()["radarr_api_key"], saved()["plex_token"]) == ("STORED", "PLEXTOKEN")
    r = client.post("/api/config", json={"connect": {"radarr_api_key": ""}}, headers=KEY)
    assert saved()["radarr_api_key"] == ""
    assert r.json()["config"]["connect"]["radarr_api_key"] == ""
    assert saved()["plex_token"] == "PLEXTOKEN"


class _Reply:
    def __init__(self, status_code, data):
        self.status_code, self._data = status_code, data

    def json(self):
        return self._data


@pytest.mark.parametrize("reply,status,latest", [
    (_Reply(200, {"tag_name": "v9.0.0"}), "available", "9.0.0"),
    (_Reply(200, {"tag_name": "v0.0.1"}), "current", "0.0.1"),
    (_Reply(200, {"tag_name": "nightly"}), "unknown", ""),
    (_Reply(404, {"message": "Not Found"}), "unknown", ""),
    (requests.Timeout("slow"), "unknown", ""),
])
def test_update_status_fails_soft_and_is_cached(client, monkeypatch, reply, status, latest):
    calls = []

    def get(url, **kwargs):
        calls.append((url, kwargs["timeout"]))
        if isinstance(reply, Exception):
            raise reply
        return reply
    updates._cache.clear()
    monkeypatch.setattr(updates.requests, "get", get)
    for _ in range(2):
        body = client.get("/api/updates", headers=KEY).json()
        assert (body["status"], body["latest"]) == (status, latest)
        assert body["current"] == updates.__version__
    assert calls == [(updates.LATEST_URL, updates.TIMEOUT)]     # the second came from the cache
    updates._cache.clear()
