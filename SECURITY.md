# Security Policy

## Data handling — where does Meetly store things?

Meetly is **local-first**. All user data lives in a single OS-standard
application directory, never in this repository.

| Data | Location |
|------|----------|
| Meetings database (SQLite) | `<app data>/meetings.db` |
| Whisper model files | `<app data>/models/` |
| Raw recordings (WAV) | `<app data>/recordings/` |
| Settings (incl. LLM API key) | `<app data>/settings.json` |

`<app data>` resolves to:

| OS | Path |
|----|------|
| macOS | `~/Library/Application Support/com.meetly.app/` |
| Linux | `~/.local/share/com.meetly.app/` |
| Windows | `%APPDATA%\com.meetly.app\` |

### Network egress

Meetly only makes outbound requests to the LLM provider you explicitly select
(and the first-run model download):

- OpenAI — `https://api.openai.com`
- Anthropic — `https://api.anthropic.com`
- Amazon Bedrock — `https://bedrock-runtime.<region>.amazonaws.com`
- Ollama — `http://localhost:11434` (local)
- Whisper model download — `https://huggingface.co`

No telemetry, no analytics, no background network activity.

## Known limitations

1. **API keys are stored as plain text** in `settings.json`. A future release
   will move them to the OS keychain (macOS Keychain / Windows Credential
   Manager). Until then, treat the file as sensitive and set appropriate
   filesystem permissions on multi-user machines.
2. **Recordings are NOT encrypted at rest.** They live under your user
   directory with default filesystem permissions.
3. **No signature verification on downloaded Whisper models.** Downloads go
   through HuggingFace over HTTPS; if you need stricter supply-chain
   guarantees, build from source or run `npm run fetch-models` yourself and
   check the files with `shasum -a 256` before bundling.

## Reporting a vulnerability

Please **do not open a public GitHub issue** for suspected security
vulnerabilities. Instead:

1. Open a **private advisory** via the GitHub *Security* tab on this repo, or
2. Email the maintainer listed in the repo's README.

We aim to acknowledge reports within 72 hours and ship fixes within two weeks
for high-severity issues.

## Supported versions

| Version | Supported |
|---------|-----------|
| latest `main` | ✅ |
| older tagged releases | best-effort |
