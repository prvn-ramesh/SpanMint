"""Synchronous, dependency-free client for the SpanMint trace API."""

import json
import os
import warnings
from contextlib import contextmanager
from datetime import datetime, timezone
from time import perf_counter
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from uuid import uuid4

__all__ = ["SpanMint", "SpanMintError"]


class SpanMintError(Exception):
    """The trace could not be delivered."""


@contextmanager
def _timed(record):
    start = perf_counter()
    try:
        yield record
    except BaseException:
        record["status"] = "error"
        raise
    finally:
        record["latencyMs"] = round((perf_counter() - start) * 1000, 3)


class Trace(dict):
    """Mutable JSON fields for one trace, with optional timed child spans."""

    @contextmanager
    def span(self, name, **fields):
        record = {"id": uuid4().hex, "timestamp": _now(), **fields, "name": name}
        self.setdefault("spans", []).append(record)
        with _timed(record):
            yield record


def _now():
    return datetime.now(timezone.utc).isoformat()


class SpanMint:
    def __init__(self, api_key=None, base_url=None, *, timeout=5.0):
        self._key = api_key or os.getenv("SPANMINT_KEY")
        if not self._key:
            raise ValueError("Set SPANMINT_KEY or pass api_key")
        base = base_url or os.getenv("SPANMINT_URL") or "http://127.0.0.1:3000"
        url = urlsplit(base)
        if (
            url.scheme not in ("https", "http")
            or not url.hostname
            or url.username is not None
            or url.query
            or url.fragment
        ):
            raise ValueError(
                "Expected a server URL without credentials, query or fragment"
            )
        self._endpoint = base.rstrip("/") + "/api/traces"
        self.timeout = timeout

    def send_trace(self, name, **fields):
        """Send one trace with SpanMint JSON fields and return its ID."""
        try:
            data = json.dumps({"name": name, **fields}, allow_nan=False).encode()
            request = Request(
                self._endpoint, data=data, headers={"Content-Type": "application/json"}
            )
            # Do not forward the project key on redirects.
            request.add_unredirected_header("Authorization", "Bearer " + self._key)
            with urlopen(request, timeout=self.timeout) as response:
                return json.load(response)["id"]
        except HTTPError as exc:
            exc.close()
            raise SpanMintError(f"Trace rejected (HTTP {exc.code})") from exc
        except (OSError, ValueError, KeyError, TypeError) as exc:
            raise SpanMintError("Could not submit trace or read its ID") from exc

    @contextmanager
    def trace(self, name, **fields):
        """Time a block and send its trace, preserving application errors."""
        record = Trace({"id": uuid4().hex, "timestamp": _now(), **fields, "name": name})
        try:
            with _timed(record):
                yield record
        except BaseException:
            try:
                self.send_trace(**record)
            except (SpanMintError, TypeError):
                warnings.warn(
                    "Failed to send error trace", RuntimeWarning, stacklevel=2
                )
            raise
        else:
            self.send_trace(**record)
