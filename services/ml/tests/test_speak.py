import json

import numpy as np
from fastapi.testclient import TestClient

from app import main


def test_a_short_line_is_cloned_with_a_voice_learnt_from_every_line(monkeypatch):
    learnt, sources = [], []
    lines = {"Hi.": 1000, "A much longer sentence.": 40000}
    monkeypatch.setattr(main, "_voice_targets", lambda _ref, voices: {v: "speaker" for v in voices})
    monkeypatch.setattr(main.dub, "speak", lambda text, *_: (np.ones(lines[text], np.float32), 22050))
    monkeypatch.setattr(main.voiceclone, "embedding", lambda wav, _rate: learnt.append(len(wav)) or "stock")
    monkeypatch.setattr(main.voiceclone, "convert", lambda wav, rate, target, source: sources.append((target, source)) or (wav, rate))
    main._stock_cache.clear()
    body = {"voice": {"engine": "piper", "model": "x"}, "items": [{"text": t, "voice": 0} for t in lines]}
    r = TestClient(main.app).post("/v1/speak", json=body)
    main._stock_cache.clear()
    assert r.status_code == 200 and "duration_ms" in r.text and json.loads(r.text.strip().splitlines()[-1])
    assert learnt == [41000]
    assert sources == [("speaker", "stock")] * 2
