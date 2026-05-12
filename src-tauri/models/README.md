# Bundled Whisper Models

Whisper model files (`ggml-*.bin`) placed in this directory at build time are
copied into the installer as resources, so the app ships with a working model
out of the box.

## How to populate this directory

Run once before `npm run tauri build`:

```bash
npm run fetch-models
```

This downloads `ggml-small.bin` (≈466 MB) from HuggingFace and places it here.

The `.bin` files are gitignored — source repo stays small, but production
installers (DMG / NSIS / AppImage) automatically include whatever model files
exist here at bundle time via the `"resources": { "models/*": "models/" }`
mapping in `tauri.conf.json`.

## Available models

| Model  | Size   | Quality    | Download URL |
|--------|--------|------------|--------------|
| tiny   |  75 MB | baseline   | https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin |
| base   | 142 MB | OK         | https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin |
| small  | 466 MB | good       | https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin |
| medium | 1.5 GB | very good  | https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-medium.bin |
| large  | 3.1 GB | best       | https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3.bin |

`small` is the default bundled model — good balance of accuracy and DMG size
(~500 MB installer).
