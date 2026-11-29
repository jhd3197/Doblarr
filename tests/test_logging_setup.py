"""setup_logging over Marcarr's shared logs.setup: what stays Doblarr's."""

import logging
from logging.handlers import RotatingFileHandler

import pytest

from doblarr import logging_setup
from doblarr.config import Config


@pytest.fixture
def config(tmp_path, monkeypatch):
    monkeypatch.delenv("DOBLARR_LOG_LEVEL", raising=False)
    monkeypatch.delenv("LOG_LEVEL", raising=False)
    cfg = Config.load(tmp_path / "config.yaml")
    cfg.apply_and_save({"general": {"log_file": str(tmp_path / "logs" / "harbor.log")}})
    return cfg


def _flush():
    for handler in logging.getLogger().handlers:
        handler.flush()


def test_lines_keep_doblarrs_format_file_and_rotation(config, tmp_path):
    logging_setup.setup_logging(config)
    logging.getLogger("doblarr.test").info("Kaito is cast")
    _flush()
    line = (tmp_path / "logs" / "harbor.log").read_text(encoding="utf-8").strip()
    stamp, rest = line[:19], line[19:]
    assert rest == " INFO    doblarr.test | Kaito is cast"
    assert stamp[4] == "-" and stamp[10] == " " and stamp[13] == ":"
    files = [h for h in logging.getLogger().handlers if isinstance(h, RotatingFileHandler)]
    assert [(h.maxBytes, h.backupCount) for h in files] == [(10 * 1024 * 1024, 5)]


def test_setting_up_again_replaces_every_root_handler(config):
    foreign = logging.NullHandler()
    logging.getLogger().addHandler(foreign)
    logging_setup.setup_logging(config)
    first = list(logging.getLogger().handlers)
    logging_setup.setup_logging(config)
    second = logging.getLogger().handlers
    assert foreign not in first and len(second) == len(first)
    assert not set(first) & set(second)


@pytest.mark.parametrize("env, verbose, level", [
    ({}, False, logging.INFO), ({}, True, logging.DEBUG),
    ({"DOBLARR_LOG_LEVEL": "error"}, True, logging.ERROR),       # the environment beats --verbose
    ({"LOG_LEVEL": "WARNING"}, True, logging.WARNING),
    ({"DOBLARR_LOG_LEVEL": "DEBUG", "LOG_LEVEL": "ERROR"}, False, logging.DEBUG),
    ({"DOBLARR_LOG_LEVEL": "WARN"}, False, logging.WARNING),
    ({"DOBLARR_LOG_LEVEL": "loud"}, True, logging.INFO)])
def test_the_level_comes_from_the_environment_first(config, monkeypatch, env, verbose, level):
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    logging_setup.setup_logging(config, verbose=verbose, uvicorn=True)
    assert logging.getLogger().level == level
    access = logging.getLogger("uvicorn.access").level
    assert access == (logging.DEBUG if level == logging.DEBUG else max(level, logging.WARNING))


def test_a_key_in_a_url_is_three_stars_in_the_file_and_the_live_log(config, tmp_path):
    logging_setup.setup_logging(config, uvicorn=True)
    lines: list[str] = []

    class Bus:
        def publish(self, topic, payload):
            lines.append(payload["message"])

    logging_setup.attach_log_stream(Bus())
    logging.getLogger("uvicorn.error").info('GET %s', "/api/events?api_key=harbor-secret&x=1")
    logging.getLogger("doblarr.test").info("asked /api/jobs?api_key=harbor-secret")
    logging.getLogger("doblarr.test").info("plex said token=mina-token-123")
    _flush()
    text = (tmp_path / "logs" / "harbor.log").read_text(encoding="utf-8")
    live = " ".join(lines)
    for seen in (text, live):
        assert "harbor-secret" not in seen and "mina-token-123" not in seen
        assert "/api/events?api_key=***&x=1" in seen and "/api/jobs?api_key=***" in seen
