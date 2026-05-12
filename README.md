# Meetly

> A local-first desktop meeting assistant — records, transcribes, and summarizes your meetings **entirely on your device**.

[🇰🇷 한국어 README](./README.ko.md)  ·  [Security](./SECURITY.md)  ·  [License](./LICENSE)

<p align="center">
  <img src="src-tauri/icons/128x128.png" alt="Meetly icon" width="128">
</p>

---

## ✨ What is Meetly?

Meetly is a cross-platform desktop app (macOS + Windows) for people who run or attend meetings and want a clean transcript + AI summary without sending their audio to the cloud.

- 🎙️ **Real-time transcription** — streaming Whisper, words appear as you speak
- 📝 **AI summary** — structured output: purpose, discussion, decisions, outcome, action items, next steps
- 🔒 **Local-first** — audio, transcript, DB all stay on your device. LLM call is the only optional network use.
- 🧠 **Pluggable summarizers** — Ollama (local, free), Amazon Bedrock, OpenAI, Anthropic
- 🗂️ **Meeting manager** — sidebar history, notes that feed the summary, markdown export
- 🌏 **Korean + English UI** — auto-detects from system locale

## 🎥 Screenshots

*(Add screenshots here when taking a fresh set. Suggested shots: main layout with sidebar + summary panel; settings modal; recording banner; Bedrock model picker.)*

## 📥 Download

Pre-built installers are published on the [Releases page](https://github.com/YOUR_USERNAME/meetly/releases/latest):

| Platform | File | Size |
|----------|------|------|
| macOS (Apple Silicon) | `Meetly_*_aarch64.dmg` | ~430 MB |
| macOS (Intel) | `Meetly_*_x64.dmg` | ~430 MB |
| Windows (x64) | `Meetly_*_x64-setup.exe` | *(coming soon)* |

See **[INSTALL.md](./INSTALL.md)** for step-by-step installation, including the Gatekeeper bypass required for unsigned macOS apps.

## 🚀 Quick start

```bash
# Prerequisites: Node.js 20+, Rust stable, macOS 11+ or Windows 10+
git clone https://github.com/<YOUR_USERNAME>/meetly.git
cd meetly
npm install
npm run tauri dev
```

On first launch, Meetly prompts you to download a Whisper model (`small`, ~466 MB by default). The model stays on your disk and is reused thereafter.

### Production bundle

```bash
npm run tauri:build
```

This automatically:
1. Runs `scripts/fetch-models.sh` to pre-download the Whisper model into `src-tauri/models/`
2. Bundles it into the DMG/NSIS installer so end users don't need a download on first run.

Output lands in `src-tauri/target/release/bundle/`.

## ⚙️ Configuration

All settings live in the in-app **⚙️ Settings** modal (no config files to hand-edit). The key choices:

| Setting | Default | Notes |
|---------|---------|-------|
| Whisper model | `small` | `tiny` / `base` / `small` / `medium`. `medium` is recommended for Korean. |
| Language | auto from OS locale | `ko` / `en`. Avoid "auto" — it causes per-chunk language flipping. |
| LLM provider | `ollama` | `ollama` / `bedrock` / `openai` / `anthropic` |
| Transcription glossary | *(empty)* | Proper-noun hints improve accuracy (e.g. `"Amazon Connect, 김철수"`) |
| Summary system prompt | *(default template)* | Fully customizable from the Settings modal |

### Environment variables (optional)

See `.env.example`. The only value most users need is a Bedrock bearer token:

```bash
AWS_BEARER_TOKEN_BEDROCK=...
AWS_REGION=us-east-1
```

These are fallbacks — the UI field takes precedence.

## 🧠 How transcription works

```
 Microphone
    ↓ cpal — 16 kHz mono f32 samples
 Sliding window  (5 s window, 2.5 s stride)
    ↓ VAD gate (RMS ≥ 0.01 — silence is skipped to avoid hallucination)
 Whisper decode
    ↓ Greedy best_of=2, temperature=0, no_speech_thold=0.6
 Post-processing
    ↓ meta-token strip, bracket-wrap removal, hallucination blocklist
 Frontend dedup
    ↓ normalize-before-compare (handles whitespace / punctuation differences)
 UI render + SQLite save

 (on stop, optionally) 2-pass re-decode on the full WAV
    — BeamSearch beam=5, condition_on_previous_text=true
    — replaces the streaming segments with a cleaner final transcript
```

Detailed mechanism: see the "Transcription Pipeline" section of any in-repo design doc, or ask the maintainer.

## 🧩 Tech stack

| Layer | Choice |
|-------|--------|
| Shell | [Tauri 2](https://tauri.app) (Rust + OS webview) |
| Frontend | React 19 + TypeScript + Vite 6 |
| State | Zustand + local hooks |
| Audio | [cpal 0.15](https://github.com/rustaudio/cpal) |
| STT | [whisper-rs 0.16](https://github.com/tazz4843/whisper-rs) (bindings to whisper.cpp) |
| Storage | SQLite via [rusqlite 0.31](https://github.com/rusqlite/rusqlite) (bundled feature) |
| HTTP | [reqwest 0.12](https://github.com/seanmonstar/reqwest) |
| Styling | plain CSS with CSS variables |

## 📂 Project structure

```
meetly/
├─ src/                       # React frontend
│  ├─ components/             #   UI components
│  ├─ stores/                 #   meeting + settings stores
│  ├─ services/               #   Tauri-command wrappers (safeInvoke)
│  ├─ utils/                  #   dedup, safeInvoke helpers
│  └─ i18n.ts                 #   translation table
├─ src-tauri/                 # Rust backend (Tauri 2)
│  ├─ src/
│  │  ├─ audio/               #   capture + sliding-window pipeline
│  │  ├─ stt/                 #   whisper.cpp integration (streaming + 2-pass)
│  │  ├─ llm/                 #   LLM provider adapters
│  │  ├─ db.rs                #   SQLite meetings table + migrations
│  │  ├─ settings.rs          #   settings.json persistence
│  │  ├─ logger.rs            #   structured logging macros
│  │  └─ lib.rs               #   Tauri commands + app setup
│  ├─ icons/                  #   Meetly icon set (png, icns, ico)
│  └─ tauri.conf.json         #   productName, identifier, CSP
└─ scripts/
   ├─ fetch-models.sh         # download Whisper model for bundling
   ├─ e2e-scenarios.mjs       # Playwright-based scenario runner
   └─ migrate-to-meetly.sh    # old data migration helper
```

## 🧪 Testing

Three layers:

```bash
# Unit — React components, stores, services, dedup logic
npm test

# Unit + Rust integration
npm run test:integration
cargo test --manifest-path src-tauri/Cargo.toml

# End-to-end scenarios via Playwright
timeout 90 node scripts/e2e-scenarios.mjs
```

To run the Whisper integration test with a real model:

```bash
curl -L -o .cache/whisper-tiny.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin
WHISPER_TEST_MODEL_PATH=.cache/whisper-tiny.bin \
  cargo test --manifest-path src-tauri/Cargo.toml
```

## 🪵 Logging

Structured logs with level prefix, ISO timestamp, and `file:line`:

```
2026-05-12T05:50:50.500Z  INFO  src/llm/bedrock.rs:161  [bedrock] POST ...
2026-05-12T05:50:51.841Z  ERROR src/llm/bedrock.rs:194  [bedrock] HTTP 400 body: ...
```

Change verbosity:

```bash
MA_LOG_LEVEL=debug npm run tauri dev
```

Log file (dev): `/tmp/tauri-dev.log`.

## 🔐 Security & privacy

- **No telemetry, no analytics**
- All data stored under the OS app-data directory (`com.meetly.app`)
- Network egress only to the LLM provider you pick (plus HuggingFace for the first model download)
- CSP configured, URL scheme whitelist on external opens
- API keys live in plain text in `settings.json` today; keychain integration is on the roadmap

Full threat model and data-handling notes are in [SECURITY.md](./SECURITY.md).

## 🤝 Contributing

PRs welcome. A few guidelines:

1. Open an issue first for anything larger than a single-file fix
2. Run `npm test` + `cargo test` before pushing
3. Logging, errors, and input validation — prefer to add than to omit
4. Keep the "local-first" principle: no new network calls without a strong reason

## 📜 License

MIT — see [LICENSE](./LICENSE).

Whisper weights (`ggml-*.bin` from `ggerganov/whisper.cpp` on HuggingFace) are MIT-licensed by OpenAI + the whisper.cpp maintainer, so bundling is permitted.

## 🙏 Acknowledgements

- [OpenAI Whisper](https://github.com/openai/whisper) — the STT model
- [whisper.cpp](https://github.com/ggerganov/whisper.cpp) — the C++ runtime Meetly uses
- [Tauri](https://tauri.app) — the cross-platform shell
- Anthropic, OpenAI, Amazon — LLM summarization providers
- Ollama — for making local LLMs trivial to run
