"""Shots and scenes read from Marcarr instead of being worked out here.

On when `marcarr.use_for_vision` is set and Marcarr is configured. Anything
short of a full answer (Marcarr down, the file unknown to it, its shots step
not done) is logged as a warning and leaves the local path to run.

- The video is found by content, not by path or title: Marcarr's video id is
  the first 8 hex characters of the same sampled content key Doblarr gives a
  source revision (`doblarr.identity.content_identity`), and the reply's own
  content key is checked against ours. A title match on another file would
  be another cut, whose times do not apply.
- Shots: Marcarr cuts at FFmpeg scene score 0.2, Doblarr at 0.32, so Marcarr
  finds more cuts. They are taken as they are (the API gives no scores to
  filter by), with flashes merged like local shots, and the document says
  `method: "marcarr"` and the threshold.
- Scenes: Marcarr's boundaries, held to our own lines (`scenes.from_cuts`).
- Faces and cast stay local. Marcarr keeps a few stills per scene, only of
  faces it could name against actor photos, without embeddings; tracks, mouth
  motion and reference matching need a face in every sampled frame and its
  vector.
"""

from __future__ import annotations

import logging
from pathlib import Path

from .. import marcarr_app
from ..clients.marcarr import MarcarrClient
from ..errors import DoblarrError
from . import media

log = logging.getLogger("doblarr.vision.marcarr")

METHOD = "marcarr"
# marcarr.stages.index.CUT_THRESHOLD: the API does not say which one made a result.
CUT_THRESHOLD = 0.2


def enabled(config) -> bool:
    conn = config.get("marcarr", {}) or {}
    return bool(conn.get("use_for_vision") and conn.get("url") and conn.get("api_key"))


def video_id(content_key: str) -> str:
    """Marcarr's id for a file with this content key (its identity.video_id,
    which strips every leading "c", not only the prefix)."""
    return content_key.lstrip("c")[:8]


def shots(config, ident: dict, video: Path) -> dict | None:
    """What `media.shots` returns, from Marcarr's analysis of this file, with its
    scene boundaries as `scenes` when it has them. None when Marcarr is not to
    be used or has no answer."""
    return read(config, ident, video)[0]


def _why(reason: str, *modules: str) -> str:
    """The reason, with what Marcarr's register reply said when it does not run
    the module the answer would come from."""
    note = marcarr_app.module_note(*modules)
    return f"{reason} (Marcarr: {note})" if note else reason


def read(config, ident: dict, video: Path) -> tuple[dict | None, str]:
    """`shots`, and why Marcarr was not used: empty when it was, or when it is
    not asked at all."""
    if not enabled(config):
        return None, ""
    try:
        key = ident.get("content_key") or ""
        if not key:
            raise ValueError("the file has no content key yet")
        conn = config.get("marcarr", {})
        doc = MarcarrClient(conn["url"], conn["api_key"]).analysis(video_id(key))
        if doc.video.content_key != key:
            raise ValueError(f"video {doc.video.id} is another file")
        if doc.steps.get("shots") != "done" or not doc.shots:
            raise ValueError("its shots step is not done")
        cuts = [float(start) for start, _end in doc.shots]
        scene_cuts = [{"n": int(s.n), "start": float(s.start)} for s in doc.scenes]
        info = media.probe_video(video)
    # pydantic's ValidationError is a ValueError; the rest is a reply of another shape
    except (DoblarrError, OSError, ValueError, TypeError, AttributeError, KeyError) as exc:
        why = _why(str(exc), "shots")
        log.warning("vision: Marcarr not used for %s, analysing locally: %s", video.name, why)
        return None, why
    rows = media.shot_rows(cuts, info["duration"] or float(doc.video.duration or 0.0))
    source = {"video": doc.video.id, "title": doc.title.id}
    out = {"method": METHOD, "threshold": CUT_THRESHOLD, "shots": rows, "video": info,
           "cuts": len(rows) - 1, "marcarr": source}
    if doc.steps.get("scenes") == "done" and scene_cuts:
        out["scenes"] = scene_cuts
        degraded = marcarr_app.degraded_note("scenes")
        if degraded:    # used all the same: our own lines hold the boundaries
            source["degraded"] = degraded
    else:
        source["scenes"] = _why("Marcarr has no scenes for this file yet", "scenes")
        log.warning("vision: %s (%s), grouping them locally", source["scenes"], video.name)
    return out, ""
