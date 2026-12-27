import numpy as np

from app import lipsync


def _face(x, y=100.0, size=100.0):
    return np.array([x, y, x + size, y + size, x + size / 2, y + 80, 40], dtype=np.float32)


def test_smoothed_face_path_does_not_lag_behind_a_moving_head():
    found = {i: _face(100 + 4.0 * i) for i in range(60)}
    [(frames, path)] = lipsync._smooth_paths(found, dict.fromkeys(found, 0), 30)
    assert frames == list(range(60))
    assert np.abs(path[10:50, 0] - [100 + 4 * i for i in range(10, 50)]).max() < 0.1


def test_short_gaps_are_filled_but_cuts_and_other_targets_start_a_new_run():
    found = {i: _face(100) for i in range(10)} | {i: _face(300) for i in range(10, 20)} | {i: _face(300) for i in range(20, 30)}
    found[4] = None
    runs = lipsync._smooth_paths(found, {i: int(i >= 20) for i in found}, 30)
    assert [(r[0], r[-1], len(r)) for r, _ in runs] == [(0, 9, 10), (10, 19, 10), (20, 29, 10)]


def test_violet_mouth_takes_the_colours_of_the_real_face_but_keeps_its_shape():
    skin = np.full((96, 96, 3), (110, 135, 185), np.float32)  # BGR
    skin += np.random.default_rng(0).normal(0, 4, skin.shape)
    violet = skin.copy()
    violet[60:75, 35:60] = (90, 10, 40)
    out = lipsync._match_color(violet, skin)
    mouth = out[62:73, 38:57].mean(axis=(0, 1))
    assert mouth[2] > mouth[0]  # redder than blue again
    assert mouth.mean() < 0.6 * skin.mean()  # still an open, dark mouth


def test_mask_covers_the_mouth_and_spares_the_edges_and_nose():
    m = lipsync._mouth_mask(200, 200, 100, 150, 60)[..., 0]
    assert m[150, 100] == 1 and m[160, 120] > 0.9
    assert m[100, 100] == 0 and m[0].max() == 0 and m[:, 0].max() == 0


def test_lips_mask_keeps_the_moustache_that_the_wav2lip_mask_repaints():
    m = lipsync._lips_mask(200, 200, 100, 150, 60)[..., 0]
    assert m[150, 100] == 1 and m[175, 100] == 1
    assert m[130, 100] == 0 and m[140, 60] == 0  # above the lip, and a moustache end
    assert m[0].max() == 0 and m[:, 0].max() == 0


def test_musetalk_hears_the_sound_around_its_frame_and_silence_past_the_ends():
    feats = np.repeat(np.arange(100, dtype=np.float16)[:, None, None], 5, 1).repeat(384, 2)
    w = lipsync.musetalk.window(feats, 1.0)
    assert w.shape == (50, 384)
    assert w[0, 0] == 42 and w[-1, 0] == 51  # 50 per second, 80 ms lead, 4 before
    assert lipsync.musetalk.window(feats, 0.0)[0, 0] == 0
    assert not lipsync.musetalk.window(feats, 60.0).any()


def test_wav2lip_takes_over_when_the_musetalk_service_is_not_running(monkeypatch, tmp_path):
    weights = tmp_path / "wav2lip.pth"
    weights.touch()
    monkeypatch.setenv("WAV2LIP_CHECKPOINT", str(weights))
    monkeypatch.setenv("LIPS_SERVICE_URL", "http://127.0.0.1:9")
    assert lipsync.engine() == "wav2lip"
    monkeypatch.setattr(lipsync.musetalk, "available", lambda: True)
    assert lipsync.engine() == "musetalk"
