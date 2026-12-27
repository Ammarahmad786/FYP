# syntax=docker/dockerfile:1.7
FROM python:3.12-slim-trixie
# Long timeouts and retries: slow connections otherwise fail part-way through the large wheels.
RUN --mount=type=cache,target=/root/.cache/pip pip install --timeout 180 --retries 10 "uv>=0.9,<0.10"
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PROJECT_ENVIRONMENT=/app/.venv PATH=/app/.venv/bin:$PATH \
    HF_HOME=/models
COPY pyproject.toml uv.lock .python-version ./
RUN --mount=type=cache,target=/root/.cache/uv UV_HTTP_TIMEOUT=900 UV_HTTP_RETRIES=10 UV_CONCURRENT_DOWNLOADS=4 uv sync --frozen --no-dev
# YuNet face detector (OpenCV Zoo, MIT): steadier boxes than Haar for reframing and lip sync.
ADD --checksum=sha256:8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4 \
    https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx /opt/yunet.onnx
ENV YUNET_MODEL_PATH=/opt/yunet.onnx \
    WAV2LIP_CHECKPOINT=/weights/wav2lip_gan.pth
COPY app ./app
# Optionally bake a Whisper model into the image (otherwise it downloads to the /models volume on first use).
ARG PRELOAD_WHISPER_MODEL=
RUN if [ -n "$PRELOAD_WHISPER_MODEL" ]; then python -c "from faster_whisper import WhisperModel; WhisperModel('$PRELOAD_WHISPER_MODEL', device='cpu', compute_type='int8')"; fi
# ADD --checksum writes root-only (0600); the service runs as `app`.
RUN chmod 644 /opt/yunet.onnx && useradd --create-home app && mkdir -p /models && chown app /models
USER app
EXPOSE 8001
HEALTHCHECK --interval=15s --timeout=3s --start-period=30s CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8001/healthz')"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001", "--workers", "1"]
