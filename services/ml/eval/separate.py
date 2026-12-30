"""Scores speech separation: mixes clean speech with music at known levels, then splits them again.

    uv run --group eval python -m eval.separate SPEECH_FOLDER MUSIC_FOLDER

SI-SDR (dB) compares a track with the clean original: higher is better, and "gain" is how much
better the separated track is than the mix it came from.
"""

from __future__ import annotations

import sys
from pathlib import Path

import librosa
import numpy as np

from app import separate


def si_sdr(ref: np.ndarray, est: np.ndarray) -> float:
    ref, est = ref - ref.mean(), est - est.mean()
    target = (est @ ref) / (ref @ ref) * ref
    return float(10 * np.log10((target @ target) / ((est - target) @ (est - target))))


def main() -> None:
    load = lambda p: librosa.load(p, sr=separate.RATE, mono=True)[0]  # noqa: E731
    speech = [load(p) for p in sorted(Path(sys.argv[1]).glob("*.wav"))[:6]]
    songs = [load(p) for p in sorted(Path(sys.argv[2]).glob("*.ogg"))]
    for level in (5, 0, -5):  # speech louder than, as loud as, and quieter than the music
        rows = []
        for i, s in enumerate(speech):
            m = np.resize(songs[i % len(songs)], s.shape)
            m = m * np.sqrt((s**2).mean() / (m**2).mean() / 10 ** (level / 10))
            mix = s + m
            out, rest = separate.split(np.stack([mix, mix]).astype(np.float32))
            rows.append((si_sdr(s, mix), si_sdr(s, out.mean(0)), si_sdr(m, mix), si_sdr(m, rest.mean(0))))
        a = np.array(rows).mean(0)
        print(f"speech {level:+d} dB vs music: speech {a[0]:5.1f} -> {a[1]:5.1f} dB (gain {a[1] - a[0]:.1f})   music {a[2]:5.1f} -> {a[3]:5.1f} dB (gain {a[3] - a[2]:.1f})")


if __name__ == "__main__":
    main()
