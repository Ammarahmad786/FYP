"""Speaker diarization that needs no gated model: ECAPA voice embeddings + agglomerative clustering.

Whisper's word timings already say where speech is, so the words are cut into short chunks at
pauses, each chunk gets a voice embedding (speechbrain/spkrec-ecapa-voxceleb, Apache-2.0), and
chunks are clustered by cosine distance. The number of speakers is not fixed in advance: clusters
merge until the closest pair is further apart than `DIARIZE_THRESHOLD`.
"""

from __future__ import annotations

import logging
import os
import threading
from functools import lru_cache
from typing import Any

import numpy as np

log = logging.getLogger("ml.diarize")

SAMPLE_RATE = 16000
MAX_CHUNK_MS = 3000
GAP_MS = 350
# Short chunks are embedded with this much context so their voiceprint is stable.
MIN_EMBED_MS = 1500
MAX_SPEAKERS = 6
# Clusters with less than this share of the speech are absorbed into their nearest neighbour.
MIN_SHARE = 0.04
ANCHOR_SECONDS = 1.5

_lock = threading.Lock()


def threshold() -> float:
    return float(os.getenv("DIARIZE_THRESHOLD", "0.6"))


def available() -> bool:
    try:
        import sklearn  # noqa: F401
        import speechbrain  # noqa: F401
    except ImportError:
        return False
    return True


@lru_cache(maxsize=1)
def _encoder():
    from speechbrain.inference.speaker import EncoderClassifier

    log.info("loading ECAPA speaker encoder")
    return EncoderClassifier.from_hparams(
        source="speechbrain/spkrec-ecapa-voxceleb",
        savedir=os.path.join(os.getenv("HF_HOME", "/models"), "speechbrain-ecapa"),
        run_opts={"device": "cpu"},
    )


def chunk_words(words: list[dict[str, Any]]) -> list[tuple[int, int, list[int]]]:
    """Consecutive words grouped into (start_ms, end_ms, word indexes), split at pauses and at MAX_CHUNK_MS."""
    chunks: list[tuple[int, int, list[int]]] = []
    for i, w in enumerate(words):
        if chunks:
            start, end, idx = chunks[-1]
            if w["start_ms"] - end <= GAP_MS and w["end_ms"] - start <= MAX_CHUNK_MS:
                chunks[-1] = (start, w["end_ms"], [*idx, i])
                continue
        chunks.append((w["start_ms"], w["end_ms"], [i]))
    return chunks


def cluster(embeddings: np.ndarray, durations: np.ndarray, distance: float) -> np.ndarray:
    """Cluster ids per embedding, ordered by first appearance, with tiny clusters merged away."""
    from sklearn.cluster import AgglomerativeClustering

    if len(embeddings) < 2:
        return np.zeros(len(embeddings), dtype=int)
    # Fragments under ~1.5 s ("yes", "right") give unreliable voice embeddings that sit far from
    # everything, including their own speaker, and would each become a "speaker". Find the speakers
    # from the longer chunks, then give each fragment to the nearest one.
    anchors = durations >= ANCHOR_SECONDS * 1000  # durations are in ms
    if anchors.sum() < 2:
        anchors = np.ones(len(embeddings), dtype=bool)
    labels = np.zeros(len(embeddings), dtype=int)
    if anchors.sum() >= 2:
        labels[anchors] = AgglomerativeClustering(n_clusters=None, metric="cosine", linkage="average", distance_threshold=distance).fit_predict(embeddings[anchors])
    if (~anchors).any():
        anchor_cents = {int(k): embeddings[anchors & (labels == k)].mean(axis=0) for k in np.unique(labels[anchors])}
        keys = list(anchor_cents)
        mat = np.stack([c / (np.linalg.norm(c) + 1e-9) for c in anchor_cents.values()])
        labels[~anchors] = [keys[int(np.argmax(mat @ e))] for e in embeddings[~anchors]]

    def centroids(lbls: np.ndarray) -> dict[int, np.ndarray]:
        out = {}
        for k in np.unique(lbls):
            c = embeddings[lbls == k].mean(axis=0)
            out[int(k)] = c / (np.linalg.norm(c) + 1e-9)
        return out

    total = durations.sum()
    while True:
        cents = centroids(labels)
        shares = {k: durations[labels == k].sum() / total for k in cents}
        too_many = len(cents) > MAX_SPEAKERS
        small = min(shares, key=shares.get)
        if len(cents) <= 1 or (shares[small] >= MIN_SHARE and not too_many):
            break
        others = [k for k in cents if k != small]
        nearest = max(others, key=lambda k: float(cents[k] @ cents[small]))
        labels[labels == small] = nearest

    order: dict[int, int] = {}
    for k in labels:
        order.setdefault(int(k), len(order))
    return np.array([order[int(k)] for k in labels])


def diarize(path: str, words: list[dict[str, Any]]) -> int:
    """Sets words[i]["speaker"] to SPEAKER_00…; returns the number of speakers found."""
    import torch
    from faster_whisper.audio import decode_audio

    if not words:
        return 0
    chunks = chunk_words(words)
    audio = decode_audio(path, sampling_rate=SAMPLE_RATE)
    total_ms = len(audio) * 1000 // SAMPLE_RATE

    clips = []
    for start, end, _ in chunks:
        pad = max(0, MIN_EMBED_MS - (end - start)) // 2
        a, b = max(0, start - pad), min(total_ms, end + pad)
        clips.append(audio[a * SAMPLE_RATE // 1000 : max(a + 100, b) * SAMPLE_RATE // 1000])

    with _lock:
        encoder = _encoder()
        embs = []
        for i in range(0, len(clips), 32):
            batch = clips[i : i + 32]
            longest = max(len(c) for c in batch)
            wavs = torch.zeros(len(batch), longest)
            for j, c in enumerate(batch):
                wavs[j, : len(c)] = torch.from_numpy(c)
            lens = torch.tensor([len(c) / longest for c in batch])
            with torch.inference_mode():
                embs.append(encoder.encode_batch(wavs, lens).squeeze(1).numpy())
    embeddings = np.concatenate(embs)
    embeddings /= np.linalg.norm(embeddings, axis=1, keepdims=True) + 1e-9

    labels = cluster(embeddings, np.array([end - start for start, end, _ in chunks], dtype=float), threshold())
    for (_, _, idx), label in zip(chunks, labels):
        for i in idx:
            words[i]["speaker"] = f"SPEAKER_{label:02d}"
    count = int(labels.max()) + 1
    log.info("ECAPA diarization: %d chunks → %d speaker(s)", len(chunks), count)
    return count
