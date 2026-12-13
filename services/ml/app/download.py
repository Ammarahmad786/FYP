from __future__ import annotations

import os
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from urllib.parse import urlparse

import httpx
from fastapi import HTTPException

MAX_BYTES = int(os.getenv("ML_MAX_DOWNLOAD_BYTES", str(20 * 1024**3)))


@contextmanager
def download(url: str, suffix: str) -> Iterator[str]:
    """Streams a signed http(s) URL to a temp file and deletes it afterwards."""
    if urlparse(url).scheme not in ("http", "https"):
        raise HTTPException(400, "Only http(s) URLs are accepted")

    fd, path = tempfile.mkstemp(suffix=suffix, prefix="cs-")
    try:
        with os.fdopen(fd, "wb") as f, httpx.stream("GET", url, timeout=httpx.Timeout(60.0, read=600.0), follow_redirects=True) as r:
            if r.status_code != 200:
                raise HTTPException(422, f"Download failed with HTTP {r.status_code}")
            size = 0
            for chunk in r.iter_bytes(1 << 20):
                size += len(chunk)
                if size > MAX_BYTES:
                    raise HTTPException(413, "Input file too large")
                f.write(chunk)
        yield path
    finally:
        try:
            os.remove(path)
        except FileNotFoundError:
            pass
