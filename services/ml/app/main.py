"""CreatorSync ML service.

Stateless HTTP service the Node workers call for Python-native work. It never touches the database
or the queue: inputs arrive as signed URLs, results go back in the response body. Long operations
stream NDJSON (`{"progress": 0.42}` lines, then `{"result": {...}}`), which keeps the connection
alive for hour-long files and lets the worker forward progress to the editor.
"""

from __future__ import annotations

import json
import logging
import os
from collections.abc import Callable, Iterator
from typing import Any, Literal

from fastapi import FastAPI, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from . import asr, dub, faces, lipsync, voiceclone
from .download import download

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))
log = logging.getLogger("ml")

app = FastAPI(title="CreatorSync ML", version="0.1.0")


class TranscribeRequest(BaseModel):
    audio_url: str
    language: str | None = None
    model: str | None = None
    diarize: bool = True
    keep_fillers: bool = True


class FacesRequest(BaseModel):
    video_url: str
    sample_fps: float = Field(default=5.0, gt=0, le=30)
    max_side: int = Field(default=640, ge=160, le=1920)


class TranslateRequest(BaseModel):
    texts: list[str] = Field(max_length=5000)
    source: str
    target: str


class SpeakItem(BaseModel):
    text: str = Field(max_length=2000)
    voice: int = Field(default=0, ge=0, le=16)


class VoiceModel(BaseModel):
    engine: Literal["piper", "mms"]
    model: str = Field(max_length=120)
    speakers: int = Field(default=1, ge=1, le=2000)
    espeak: str | None = Field(default=None, max_length=12)
    romanize: bool = False


class VoiceReference(BaseModel):
    """The original audio and, per voice index, the [start_ms, end_ms] ranges where that person speaks."""

    audio_url: str
    speakers: list[list[tuple[int, int]]] = Field(max_length=17)


class SpeakRequest(BaseModel):
    voice: VoiceModel
    items: list[SpeakItem] = Field(max_length=64)
    reference: VoiceReference | None = None


class LipTarget(BaseModel):
    start_ms: int = Field(ge=0)
    end_ms: int = Field(gt=0)
    cx: float = Field(ge=0, le=1)
    cy: float = Field(ge=0, le=1)


class LipSyncRequest(BaseModel):
    video_url: str
    audio_url: str
    output_url: str
    targets: list[LipTarget] = Field(max_length=20000)


@app.get("/healthz")
def healthz() -> dict[str, Any]:
    return {"ok": True, "asr_model": asr.default_model_name(), "diarization": asr.diarization_backend(), "face_detector": faces.detector_name(), "lipsync": lipsync.available(), "voice_clone": voiceclone.available(), "tts": ["piper", "mms"]}


@app.post("/v1/transcribe")
def transcribe(req: TranscribeRequest) -> StreamingResponse:
    def work(progress: Callable[[float], None]) -> dict[str, Any]:
        with download(req.audio_url, suffix=".flac") as path:
            return asr.transcribe(path, language=req.language, model_name=req.model, diarize=req.diarize, keep_fillers=req.keep_fillers, progress=progress)

    return _stream(work)


@app.post("/v1/faces")
def track_faces(req: FacesRequest) -> StreamingResponse:
    def work(progress: Callable[[float], None]) -> dict[str, Any]:
        with download(req.video_url, suffix=".mp4") as path:
            return faces.detect(path, sample_fps=req.sample_fps, max_side=req.max_side, progress=progress)

    return _stream(work)


@app.post("/v1/translate")
def translate(req: TranslateRequest) -> StreamingResponse:
    def work(progress: Callable[[float], None]) -> dict[str, Any]:
        try:
            texts = dub.translate(req.texts, req.source, req.target)
        except ValueError as e:
            raise HTTPException(400, str(e)) from e
        progress(1.0)
        return {"texts": texts}

    return _stream(work)


@app.post("/v1/speak")
def speak(req: SpeakRequest) -> StreamingResponse:
    """Synthesised speech per line, as base64 16-bit mono WAV."""

    def work(progress: Callable[[float], None]) -> dict[str, Any]:
        targets = _voice_targets(req.reference, {item.voice for item in req.items})
        out = []
        for i, item in enumerate(req.items):
            try:
                wav, rate = dub.speak(item.text, req.voice.engine, req.voice.model, item.voice, req.voice.speakers, req.voice.espeak, req.voice.romanize)
            except ValueError as e:
                raise HTTPException(400, str(e)) from e
            if wav.size and targets.get(item.voice) is not None:
                wav, rate = voiceclone.convert(wav, rate, targets[item.voice])
            out.append({"audio": dub.wav_b64(wav, rate), "duration_ms": round(len(wav) * 1000 / rate)})
            progress((i + 1) / len(req.items))
        return {"items": out}

    return _stream(work)


_voice_cache: dict[tuple[str, int], Any] = {}


def _voice_targets(ref: VoiceReference | None, voices: set[int]) -> dict[int, Any]:
    """Each speaker's voice embedding, learnt once per job (the worker sends one URL for all batches)."""
    if ref is None or not voiceclone.available():
        return {}
    key = ref.audio_url.split("?")[0]
    missing = [v for v in voices if (key, v) not in _voice_cache and v < len(ref.speakers)]
    if missing:
        from faster_whisper.audio import decode_audio

        with download(ref.audio_url, suffix=".flac") as path:
            audio = decode_audio(path, sampling_rate=16000)
        for v in missing:
            clip = voiceclone.speaker_reference(audio, 16000, ref.speakers[v])
            _voice_cache[(key, v)] = voiceclone.embedding(clip, 16000) if clip is not None else None
        while len(_voice_cache) > 64:
            _voice_cache.pop(next(iter(_voice_cache)))
    return {v: _voice_cache.get((key, v)) for v in voices}


@app.post("/v1/dub/unload")
def unload_dub_models() -> dict[str, bool]:
    dub.unload()
    voiceclone.unload()
    _voice_cache.clear()
    return {"ok": True}


@app.post("/v1/lipsync")
def lip_sync(req: LipSyncRequest) -> StreamingResponse:
    if not lipsync.available():
        raise HTTPException(422, f"Lip-sync model not installed (expected {lipsync.checkpoint_path()})")

    def work(progress: Callable[[float], None]) -> dict[str, Any]:
        with download(req.video_url, suffix=".mp4") as video, download(req.audio_url, suffix=".wav") as audio:
            return lipsync.run(video, audio, [t.model_dump() for t in req.targets], req.output_url, progress)

    return _stream(work)


def _stream(work: Callable[[Callable[[float], None]], dict[str, Any]]) -> StreamingResponse:
    """Runs `work` in a thread and streams its progress callbacks and final result as NDJSON."""
    import queue
    import threading

    q: queue.Queue[dict[str, Any] | None] = queue.Queue()
    last = [-1.0]

    def progress(p: float) -> None:
        p = round(min(1.0, max(0.0, p)), 3)
        if p - last[0] >= 0.01:
            last[0] = p
            q.put({"progress": p})

    def run() -> None:
        try:
            q.put({"result": work(progress)})
        except HTTPException as e:
            q.put({"error": e.detail, "retryable": False})
        except Exception as e:  # noqa: BLE001 - reported to the worker, which decides on retries
            log.exception("job failed")
            q.put({"error": str(e), "retryable": True})
        finally:
            q.put(None)

    threading.Thread(target=run, daemon=True).start()

    def lines() -> Iterator[bytes]:
        # A blank keep-alive line while work is silent (first-time model downloads take minutes):
        # the worker's HTTP client aborts a response body that sends nothing for 5 minutes.
        while True:
            try:
                item = q.get(timeout=15)
            except queue.Empty:
                yield b"\n"
                continue
            if item is None:
                return
            yield (json.dumps(item) + "\n").encode()

    return StreamingResponse(lines(), media_type="application/x-ndjson")
