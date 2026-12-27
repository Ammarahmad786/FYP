# Lips: MuseTalk 1.5 on the Mac's GPU

Docker on a Mac cannot use the GPU, so this small service runs beside it. The ML service calls it at
`LIPS_SERVICE_URL` (default `http://host.docker.internal:8002`). When it is not running, dubs use Wav2Lip.

    npm run lips

Leave that terminal open while dubbing; Ctrl+C stops it. It needs an Apple-silicon Mac and the weights in
`.data/models/musetalk-1.5-mlx`: `config.json` and the three `.safetensors` files from
https://huggingface.co/mlx-community/MuseTalk-1.5-fp16. Memory is released after two idle minutes.
