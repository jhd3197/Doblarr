"""Radarr API client (read-only): Marcarr's shared one, with Doblarr's errors and retries."""

from __future__ import annotations

from marcarr.common.clients import RadarrClient as _Shared

from ..errors import ArrClientError
from .base import ArrClient


class RadarrError(ArrClientError, RuntimeError):
    pass


class RadarrClient(ArrClient, _Shared):
    """system_status and list_movies are the shared client's."""

    service = "Radarr"
    error_cls = RadarrError
