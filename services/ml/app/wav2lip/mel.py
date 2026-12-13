"""Wav2Lip's mel spectrogram (its audio.py + hparams.py), using librosa's keyword-only API."""

from __future__ import annotations

import librosa
import numpy as np
from scipy import signal

SAMPLE_RATE = 16000
N_FFT = 800
HOP = 200
WIN = 800
NUM_MELS = 80
MIN_LEVEL_DB = -100
REF_LEVEL_DB = 20
MAX_ABS = 4.0

_basis = librosa.filters.mel(sr=SAMPLE_RATE, n_fft=N_FFT, n_mels=NUM_MELS, fmin=55, fmax=7600)


def melspectrogram(wav: np.ndarray) -> np.ndarray:
    """(80, frames) at 80 frames per second, normalised to [-4, 4] like the training data."""
    d = librosa.stft(y=signal.lfilter([1, -0.97], [1], wav), n_fft=N_FFT, hop_length=HOP, win_length=WIN)
    s = 20 * np.log10(np.maximum(10 ** (MIN_LEVEL_DB / 20), _basis @ np.abs(d))) - REF_LEVEL_DB
    return np.clip(2 * MAX_ABS * ((s - MIN_LEVEL_DB) / -MIN_LEVEL_DB) - MAX_ABS, -MAX_ABS, MAX_ABS).astype(np.float32)
