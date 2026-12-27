import io

import numpy as np
import pytest
from fastapi.testclient import TestClient

import server

client = TestClient(server.app)


def _npz(**arrays):
    b = io.BytesIO()
    np.savez(b, **arrays)
    return b.getvalue()


def test_bad_requests_are_refused_without_loading_the_model():
    assert client.post("/v1/audio", content=b"abc").status_code == 422
    assert client.post("/v1/faces", content=b"not an npz").status_code == 422
    wrong = _npz(crops=np.zeros((2, 96, 96, 3), np.uint8), audio=np.zeros((2, 50, 384), np.float16))
    assert client.post("/v1/faces", content=wrong).status_code == 422
    pickled = _npz(crops=np.array([{"a": 1}], dtype=object), audio=np.zeros((1, 50, 384), np.float16))
    assert client.post("/v1/faces", content=pickled).status_code == 422
    assert client.get("/healthz").json()["loaded"] is False


@pytest.mark.skipif(not server.installed(), reason="MuseTalk weights are not installed")
def test_a_face_comes_back_with_its_upper_half_kept():
    sound = client.post("/v1/audio", content=np.zeros(16000, np.float32).tobytes())
    assert np.frombuffer(sound.content, np.float16).size == 50 * 5 * 384
    y = np.linspace(60, 200, 256, dtype=np.uint8)
    face = np.repeat(np.repeat(y[:, None, None], 256, 1), 3, 2)
    r = client.post("/v1/faces", content=_npz(crops=face[None], audio=np.zeros((1, 50, 384), np.float16)))
    out = np.frombuffer(r.content, np.uint8).reshape(256, 256, 3)
    assert np.abs(out[:100].astype(int) - face[:100]).mean() < 12
