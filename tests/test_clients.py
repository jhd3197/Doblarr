"""ArrClient base behavior with a mocked requests.Session — no network."""


import requests

from doblarr.clients.plex import PlexClient, PlexError
from doblarr.clients.radarr import RadarrClient, RadarrError
from doblarr.clients.voicebox import VoiceboxClient, VoiceboxError


class FakeResp:
    def __init__(self, status: int = 200, json_data=None, headers: dict | None = None):
        self.status_code = status
        self.ok = status < 400
        self.text = "body"
        self.headers = headers or {}
        self.content = b"data"
        self._json = json_data if json_data is not None else {"ok": True}

    def json(self):
        return self._json


def mock_session(monkeypatch, responses: list, fast_sleep: bool = True) -> list[dict]:
    """Patch Session.request to play back `responses` (last one repeats)."""
    if fast_sleep:
        monkeypatch.setattr("time.sleep", lambda *_: None)  # skip retry backoff
    calls: list[dict] = []

    def fake_request(self, method, url, **kwargs):
        calls.append({"method": method, "url": url, **kwargs})
        r = responses[min(len(calls) - 1, len(responses) - 1)]
        if isinstance(r, Exception):
            raise r
        return r
    monkeypatch.setattr(requests.Session, "request", fake_request)
    return calls


def test_retry_on_429_honoring_retry_after(monkeypatch):
    calls = mock_session(monkeypatch, [
        FakeResp(429, headers={"Retry-After": "0"}),
        FakeResp(429, headers={"Retry-After": "0"}),
        FakeResp(200, json_data=[{"id": 1}]),
    ])
    assert RadarrClient("http://r", "k").list_movies() == [{"id": 1}]
    assert len(calls) == 3


def test_retry_exhausted_on_500_maps_to_error(monkeypatch):
    calls = mock_session(monkeypatch, [FakeResp(500)])
    try:
        RadarrClient("http://r", "k").list_movies()
        raise AssertionError("expected RadarrError")
    except RadarrError as exc:
        assert exc.status == 500
        assert "Radarr 500" in str(exc)
    assert len(calls) == RadarrClient.max_retries + 1


def test_no_retry_on_401(monkeypatch):
    calls = mock_session(monkeypatch, [FakeResp(401)])
    try:
        RadarrClient("http://r", "k").list_movies()
        raise AssertionError("expected RadarrError")
    except RadarrError as exc:
        assert exc.status == 401
        assert "rejected the API key" in str(exc)
    assert len(calls) == 1


def test_connection_error_retries_then_unreachable(monkeypatch):
    calls = mock_session(monkeypatch, [requests.ConnectionError("down")])
    try:
        VoiceboxClient("http://v").health()
        raise AssertionError("expected VoiceboxError")
    except VoiceboxError as exc:
        assert exc.status is None
        assert "unreachable" in str(exc)
    assert len(calls) == VoiceboxClient.max_retries + 1


def test_plex_token_in_header_not_params(monkeypatch):
    calls = mock_session(monkeypatch, [FakeResp(200, json_data={"MediaContainer": {}})])
    plex = PlexClient("http://p", "tok123")
    plex.sections()
    assert plex.session.headers["X-Plex-Token"] == "tok123"
    assert "tok123" not in str(calls[0].get("params"))
    assert "tok123" not in calls[0]["url"]
    plex.add_label("1", 1, "rk", "needs-dub")
    assert "tok123" not in str(calls[1].get("params"))


def test_timeout_plumbing(monkeypatch):
    calls = mock_session(monkeypatch, [FakeResp(200)])
    client = RadarrClient("http://r", "k", timeout=42)
    client.list_movies()
    assert calls[0]["timeout"] == 42
    client._get("/api/v3/system/status", timeout=5)  # per-request override wins
    assert calls[1]["timeout"] == 5


def test_error_subclasses_share_hierarchy(monkeypatch):
    from doblarr.errors import ArrClientError, DoblarrError
    mock_session(monkeypatch, [FakeResp(404)])
    try:
        PlexClient("http://p", "t").sections()
        raise AssertionError("expected PlexError")
    except PlexError as exc:
        assert isinstance(exc, ArrClientError)
        assert isinstance(exc, DoblarrError)
        assert exc.status == 404
        assert exc.http_status == 502  # upstream failure maps to 502 at the API


def test_services_container():
    from doblarr.config import Config
    from doblarr.errors import ConfigError
    from doblarr.services import Services

    empty = Services(Config.load("nope.yaml"))
    try:
        _ = empty.radarr
        raise AssertionError("expected ConfigError")
    except ConfigError as exc:
        assert "radarr_url" in str(exc)

    cfg = Config({"connect": {"radarr_url": "http://r", "radarr_api_key": "k"},
                  "voicebox": {"base_url": "http://v", "timeout_seconds": 5}})
    svc = Services(cfg)
    first = svc.radarr
    assert svc.radarr is first            # cached
    assert first.base_url == "http://r"
    assert svc.speech.base_url == "http://v"
    assert svc.speech.timeout == 5
    svc.invalidate()
    assert svc.radarr is not first        # rebuilt after invalidate


def test_voicebox_sends_chatterbox_sampling_and_refuses_it_elsewhere(monkeypatch):
    calls = mock_session(monkeypatch, [FakeResp(200, json_data={"id": "g1"})])
    vb = VoiceboxClient("http://v")
    assert vb.generate("p", "hola", "es", engine="chatterbox",
                       sampling={"cfg_weight": 0.0, "exaggeration": None}) == "g1"
    assert calls[0]["json"] == {"profile_id": "p", "text": "hola", "language": "es",
                                "engine": "chatterbox", "cfg_weight": 0.0}
    try:
        vb.generate("p", "hola", "es", engine="qwen", sampling={"cfg_weight": 0.0})
        raise AssertionError("expected VoiceboxError")
    except VoiceboxError as exc:
        assert "chatterbox" in str(exc)


def test_a_retried_upload_resends_the_whole_clip(monkeypatch, tmp_path):
    clip = tmp_path / "line.wav"
    clip.write_bytes(b"RIFF-clip-bytes")
    calls = mock_session(monkeypatch, [FakeResp(503), FakeResp(200, json_data={"text": "hola"})])
    assert VoiceboxClient("http://vb").transcribe(clip, "es") == {"text": "hola"}
    assert [c["files"]["file"][1] for c in calls] == [b"RIFF-clip-bytes", b"RIFF-clip-bytes"]


def test_creating_a_profile_is_never_retried(monkeypatch, tmp_path):
    calls = mock_session(monkeypatch, [FakeResp(503)])
    try:
        VoiceboxClient("http://vb").create_profile("Kaito", "es")
        raise AssertionError("expected VoiceboxError")
    except VoiceboxError as exc:
        assert exc.status == 503
    assert len(calls) == 1


def test_retry_after_is_capped(monkeypatch):
    slept: list[float] = []
    monkeypatch.setattr("time.sleep", slept.append)
    mock_session(monkeypatch, [FakeResp(429, headers={"Retry-After": "3600"}),
                               FakeResp(200, json_data=[])], fast_sleep=False)
    RadarrClient("http://r", "k").list_movies()
    assert slept == [RadarrClient.max_wait]


# -- on Marcarr's BaseClient: what Doblarr keeps on top of it -----------------

def test_the_clients_are_marcarrs_with_doblarrs_errors():
    from marcarr.common import clients as shared
    from marcarr.common.errors import ClientError

    from doblarr.clients.base import ArrClient
    from doblarr.clients.sonarr import SonarrClient

    assert issubclass(ArrClient, shared.BaseClient) and issubclass(RadarrError, ClientError)
    assert issubclass(PlexClient, shared.PlexClient) and PlexClient.find is shared.PlexClient.find
    assert issubclass(RadarrClient, shared.RadarrClient)
    assert issubclass(SonarrClient, shared.SonarrClient)


def test_an_error_names_the_service_status_method_path_and_body(monkeypatch):
    mock_session(monkeypatch, [FakeResp(404)])
    try:
        RadarrClient("http://r", "k").list_movies()
        raise AssertionError("expected RadarrError")
    except RadarrError as exc:
        assert str(exc) == "Radarr 404 on GET /api/v3/movie: body"


def test_unreachable_names_the_address_and_the_cause(monkeypatch):
    mock_session(monkeypatch, [requests.ReadTimeout("read timed out after 600 s")])
    try:
        VoiceboxClient("http://v").health()
        raise AssertionError("expected VoiceboxError")
    except VoiceboxError as exc:
        assert str(exc) == "voicebox unreachable at http://v: read timed out after 600 s"
        assert isinstance(exc.__cause__, requests.ReadTimeout)


def test_each_retry_is_a_warning_on_doblarrs_logger(monkeypatch, caplog):
    import logging
    mock_session(monkeypatch, [FakeResp(503), FakeResp(200, json_data=[])])
    with caplog.at_level(logging.WARNING):
        RadarrClient("http://r", "k").list_movies()
    lines = [(r.name, r.levelname, r.getMessage()) for r in caplog.records]
    assert lines == [("doblarr.clients.base", "WARNING",
                      "Retrying Radarr in 0 seconds (retry 1 of 2) as it raised RadarrError: "
                      "Radarr 503 on GET /api/v3/movie: body")]


def test_a_post_is_retried_like_any_other_verb(monkeypatch):
    calls = mock_session(monkeypatch, [FakeResp(502), FakeResp(200, json_data={"text": "si"})])
    assert VoiceboxClient("http://v").llm_generate("hola") == "si"
    assert [c["method"] for c in calls] == ["POST", "POST"]


def test_post_retries_are_the_class_rule_and_one_call_can_refuse_them(monkeypatch):
    from doblarr.clients.base import ArrClient

    assert ArrClient.retry_post is True and "request" in vars(ArrClient)
    calls = mock_session(monkeypatch, [FakeResp(502), FakeResp(200)])
    client = VoiceboxClient("http://v")
    try:
        client.request("POST", "/profiles", retry=False)
        raise AssertionError("expected VoiceboxError")
    except VoiceboxError as exc:
        assert exc.status == 502
    assert len(calls) == 1
    assert client.request("POST", "/generate", timeout=0) == {"ok": True}
    assert len(calls) == 2 and calls[-1]["timeout"] == client.timeout   # 0: the client's own


def _empty(status: int = 200, content: bytes = b"") -> FakeResp:
    resp = FakeResp(status)
    resp.content = content

    def not_json():
        raise ValueError("Expecting value")

    resp.json = not_json
    return resp


def test_an_empty_or_unreadable_json_answer_is_the_services_error(monkeypatch):
    calls = mock_session(monkeypatch, [_empty(), _empty(204), _empty(content=b"<html>")])
    wanted = [(RadarrClient("http://r", "k").list_movies, RadarrError, 200,
               "Radarr sent an empty reply on GET /api/v3/movie"),
              (lambda: VoiceboxClient("http://v").llm_generate("hola"), VoiceboxError, 204,
               "voicebox sent an empty reply on POST /llm/generate"),
              (VoiceboxClient("http://v").health, VoiceboxError, 200,
               "voicebox sent a non-JSON reply on GET /health")]
    for call, error, status, message in wanted:
        try:
            call()
            raise AssertionError(f"expected {error.__name__}")
        except error as exc:
            assert (str(exc), exc.status) == (message, status)
    assert len(calls) == 3      # an answer that cannot be read is not asked for again


def test_a_plex_write_answered_with_no_body_is_not_an_error(monkeypatch):
    calls = mock_session(monkeypatch, [_empty()])
    PlexClient("http://p", "tok").add_label("1", 2, "rk-7", "needs-dub")
    assert [c["method"] for c in calls] == ["PUT"]


def test_a_403_is_not_retried_and_keeps_its_status(monkeypatch):
    calls = mock_session(monkeypatch, [FakeResp(403)])
    try:
        PlexClient("http://p", "tok").add_label("1", 2, "rk-7", "needs-dub")
        raise AssertionError("expected PlexError")
    except PlexError as exc:
        assert exc.status == 403 and "Plex 403 on PUT /library/sections/1/all" in str(exc)
    assert len(calls) == 1


def test_plex_calls_keep_their_shapes_and_timeouts(monkeypatch):
    listing = {"MediaContainer": {"Metadata": [
        {"ratingKey": "7", "title": "Harbor Lights", "year": 2019, "Label": [{"tag": "dub"}]},
        {"ratingKey": "8", "title": "Harbor Lights", "year": 2021}]}}
    resp = FakeResp(200, json_data=listing, headers={"Content-Type": "image/png"})
    calls = mock_session(monkeypatch, [resp])
    plex = PlexClient("http://p", "tok", timeout=30)
    assert plex.find("1", 2, "harbor lights", 2021) == {
        "ratingKey": "8", "title": "Harbor Lights", "year": 2021, "labels": []}
    assert plex.find("1", 2, "Harbor Lights", None)["labels"] == ["dub"]
    assert plex.items_with_label("1", 2, "dub")[0] == {
        "ratingKey": "7", "title": "Harbor Lights", "year": 2019}
    assert len(plex.section_items("1")) == 2 and len(plex.leaves("7")) == 2
    assert plex.metadata("7")["ratingKey"] == "7"
    assert plex.image("/library/metadata/7/thumb") == (b"data", "image/png")
    assert [c["timeout"] for c in calls] == [30, 30, 30, 120, 60, 30, 30]
    assert calls[-1]["headers"] == {"Accept": "image/*"}
