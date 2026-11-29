"""Sonarr API client (read-only): Marcarr's shared one, with Doblarr's errors and retries."""

from __future__ import annotations

from marcarr.common.clients import SonarrClient as _Shared

from ..errors import ArrClientError
from .base import ArrClient


class SonarrError(ArrClientError, RuntimeError):
    pass


class SonarrClient(ArrClient, _Shared):
    """system_status, list_series, episodes and episode_files are the shared client's."""

    service = "Sonarr"
    error_cls = SonarrError
