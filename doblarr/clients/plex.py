"""Plex client: Marcarr's shared one, with Doblarr's errors and retries.

Labels are added/removed non-destructively: `label[0].tag.tag=X` adds X while
keeping every existing label (Kometa's included), and `label[].tag.tag-=X` removes
just X. `label.locked=1` keeps the label through metadata refreshes.

The token travels in the `X-Plex-Token` header, not the query string, so it
stays out of URLs (and any logs that record them).
"""

from __future__ import annotations

from marcarr.common.clients import PlexClient as _Shared

from ..errors import ArrClientError
from .base import ArrClient

TYPE_NUM = {"movie": 1, "show": 2}


class PlexError(ArrClientError, RuntimeError):
    pass


class PlexClient(ArrClient, _Shared):
    """sections, section_items, leaves, metadata, image, external_ids,
    audio_languages, find, items_with_label, add_label, remove_label and
    refresh_item (PUT, then POST on 404/405 for older servers) are the shared
    client's; a failure is a `PlexError` carrying Plex's status (a 403 on one
    item stays that item's error)."""

    service = "Plex"
    auth_label = "token"
    error_cls = PlexError
