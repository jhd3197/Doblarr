"""Shared HTTP base for the *arr-style service clients.

Marcarr's `BaseClient` (a `requests.Session`, a base URL, a default and a
per-call timeout, retries with backoff) with Doblarr's rules on top:

- every verb is retried on a transient failure (unreachable, timeout, 429,
  honouring `Retry-After` up to `max_wait`, and 5xx), POST included
  (`retry_post`); a call that must not be sent twice says `retry=False`
  (`_once`);
- `_get` and `_post` read JSON, and an empty body there is the service's error,
  not `{}` (`strict_json`, per call: Plex answers a PUT with no body, and
  Marcarr's own Plex methods rely on that being `{}`);
- every error is the service's own `ArrClientError` subclass (`error_cls`),
  with the upstream status, naming the address and cause when the service
  could not be reached and the method, path and start of the body otherwise;
- each retry is logged here as a warning.
"""

from __future__ import annotations

import logging
from typing import Any

import requests
from marcarr.common.clients import BaseClient
from marcarr.common.errors import ClientError

from ..errors import ArrClientError

log = logging.getLogger("doblarr.clients.base")


class ArrClient(BaseClient):
    """Session-backed HTTP client with retries and uniform errors."""

    service = "service"              # display name used in error messages
    auth_label = "API key"           # what a 401 rejects ("API key" / "token")
    error_cls: type[ArrClientError] = ArrClientError
    max_retries = 2                  # retries after the first attempt
    backoff = 0.5                    # seconds; doubles each retry
    max_wait = 60.0                  # seconds; caps a server's Retry-After
    retry_post = True                # a call that creates something says retry=False
    log_retries = False              # logged by on_retry below, on Doblarr's logger

    # -- internals --------------------------------------------------------
    def _fail(self, message: str, status: int | None = None) -> ArrClientError:
        return self.error_cls(message, status=status)

    def on_retry(self, exc: ClientError, attempt: int, delay: float) -> None:
        log.warning("Retrying %s in %s seconds (retry %d of %d) as it raised %s: %s",
                    self.service, delay, attempt, self.max_retries, type(exc).__name__, exc)

    def map_error(self, exc: ClientError, resp: requests.Response | None, method: str,
                  path: str) -> ClientError:
        if resp is None:
            err = self._fail(f"{self.service} unreachable at {self.base_url}: "
                             f"{exc.__cause__ or exc}")
        elif resp.status_code == 401:
            err = self._fail(f"{self.service} rejected the {self.auth_label} (401)", 401)
        elif resp.status_code >= 400:
            err = self._fail(f"{self.service} {resp.status_code} on {method} {path}: "
                             f"{resp.text[:200]}", resp.status_code)
        else:   # an answer that could not be read
            err = self._fail(f"{exc} on {method} {path}", resp.status_code)
        err.retry_after = exc.retry_after
        return err

    def request(self, method: str, path: str, *, timeout: float | None = None,
                retry: bool | None = None, **kwargs: Any) -> Any:
        """Marcarr's request(); a timeout of 0 means the client's own."""
        return super().request(method, path, timeout=timeout or None, retry=retry, **kwargs)

    def _send_raw(self, method: str, path: str, **kwargs: Any) -> requests.Response:
        """The response itself (binary bodies, empty bodies), with retries."""
        return self.request(method, path, expect="response", **kwargs)

    def _once(self, method: str, path: str, **kwargs: Any) -> requests.Response:
        """One try and no more: for calls that create something (a profile, a
        generation), where a second send would create a second one."""
        return self.request(method, path, expect="response", retry=False, **kwargs)

    # -- verb helpers -----------------------------------------------------
    def _get(self, path: str, params: dict | None = None,
             timeout: float | None = None) -> Any:
        return self.request("GET", path, params=params, timeout=timeout, strict_json=True)

    def _post(self, path: str, timeout: float | None = None, **kwargs: Any) -> Any:
        return self.request("POST", path, timeout=timeout, strict_json=True, **kwargs)

    def _put(self, path: str, params: dict | None = None,
             timeout: float | None = None, **kwargs: Any) -> None:
        self._send_raw("PUT", path, params=params, timeout=timeout, **kwargs)

    def _delete(self, path: str, timeout: float | None = None, **kwargs: Any) -> None:
        self._send_raw("DELETE", path, timeout=timeout, **kwargs)
