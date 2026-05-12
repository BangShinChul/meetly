# Installing Meetly

> [한국어 설치 가이드](./INSTALL.ko.md)

## Requirements

- **macOS** 11 Big Sur or later (Apple Silicon or Intel)
- **Windows** 10 or later (x64) — *coming soon*
- ~1 GB free disk space (the installer bundles a 466 MB Whisper model)
- Microphone access permission

## macOS

### 1. Download

Grab the latest `Meetly_*.dmg` from the [Releases page](https://github.com/YOUR_USERNAME/meetly/releases/latest).

| File | For |
|------|-----|
| `Meetly_0.1.0_aarch64.dmg` | Apple Silicon Macs (M1 / M2 / M3 / M4) |
| `Meetly_0.1.0_x64.dmg`     | Intel Macs |

### 2. Install

1. Double-click the `.dmg` to mount it
2. Drag **Meetly** into your **Applications** folder
3. Eject the disk image

### 3. First launch — bypass Gatekeeper

Because the app is **not signed by an Apple Developer account** (yet), macOS will refuse to open it with a "damaged app" or "unidentified developer" warning. This is normal for open-source apps without a paid Developer ID.

#### Option A — Terminal (recommended)

```bash
xattr -dr com.apple.quarantine /Applications/Meetly.app
open /Applications/Meetly.app
```

This removes the quarantine flag macOS attached when you downloaded the DMG. Now the app launches like any other.

#### Option B — System Settings

1. Try to open `/Applications/Meetly.app` — macOS will block it
2. Open **System Settings → Privacy & Security**
3. Scroll down to the *"Meetly was blocked"* notice
4. Click **Open Anyway**
5. Confirm in the dialog that pops up

### 4. Grant microphone permission

On first recording, macOS prompts for microphone access. Click **Allow**.

You can manage this later in **System Settings → Privacy & Security → Microphone**.

### 5. Choose an LLM provider (for summaries)

Open Meetly's **⚙️ Settings** and pick one:

- **Ollama** (recommended for starters) — 100% local, free.
  Install from [ollama.com/download](https://ollama.com/download), then run:
  ```bash
  ollama pull llama3.2
  ```
- **Amazon Bedrock** — paid, uses an AWS account + bearer token
- **OpenAI** — paid, needs an `sk-...` API key
- **Anthropic** — paid, needs an API key

Transcription works fully offline. Only the summary step needs an LLM.

---

## Windows

*Support arriving in a future release — DMG is macOS-only. If you want to try the Windows build today, clone the repo and run `npm run tauri:build` on a Windows machine with Rust + Node installed.*

---

## Uninstall

1. Quit Meetly (⌘Q)
2. Drag `/Applications/Meetly.app` to the Trash
3. Remove user data:
   ```bash
   rm -rf ~/Library/Application\ Support/com.meetly.app
   ```
   This deletes the meeting database, recordings, cached Whisper model, and settings.

---

## Troubleshooting

### "Meetly is damaged and can't be opened"

This is the Gatekeeper warning for unsigned apps. Run the `xattr` command from [§3](#3-first-launch--bypass-gatekeeper).

### Microphone not detected

1. Restart Meetly
2. If still no input, macOS → **System Settings → Privacy & Security → Microphone** → make sure **Meetly** is in the list and toggled on

### Transcription stuck on "loading model..."

- First run downloads the model. If you skipped the bundled DMG and installed from source, the 466 MB download takes a couple of minutes.
- Check `~/Library/Application Support/com.meetly.app/models/` — `ggml-small.bin` should be ~466 MB. If the file is smaller, delete it and relaunch to re-download.

### Where are logs?

On a release build, macOS Console.app shows Meetly's stderr:

1. Open **Console.app** (Applications → Utilities)
2. Select your Mac in the sidebar
3. Filter by process: `Meetly`

For more verbose output, launch from Terminal:
```bash
MA_LOG_LEVEL=debug /Applications/Meetly.app/Contents/MacOS/meetly
```

---

## Privacy note

Meetly is local-first:

- Audio never leaves your machine
- Transcription runs locally via Whisper
- Only the optional **summary step** makes a network call — to the LLM provider you explicitly choose
- No telemetry, no crash reporting, no analytics

See [SECURITY.md](./SECURITY.md) for the full threat model.
