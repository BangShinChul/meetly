# Bundle Size Optimization Strategy

## Target: < 30MB (excluding whisper model)

The whisper model (ggml-small.bin = ~466MB) is downloaded separately on first run
and stored in the app data directory. It is NOT included in the app bundle.

## Size Budget Breakdown

| Component | Target | Strategy |
|-----------|--------|----------|
| Rust binary (Tauri + whisper-rs + deps) | < 25MB | LTO, opt-level=z, strip, panic=abort |
| Frontend (React + assets) | < 2MB | Terser minification, tree-shaking |
| Icons + metadata | < 1MB | Minimal icon set, no bundled fonts |
| Installer overhead | < 2MB | LZMA compression (Windows NSIS) |
| **Total** | **< 30MB** | |

## Rust Binary Optimizations (Cargo.toml [profile.release])

- `opt-level = "z"` — Optimize for size over speed
- `lto = true` — Link-time optimization eliminates dead code across all crates
- `codegen-units = 1` — Single codegen unit allows maximum cross-function optimization
- `panic = "abort"` — Removes unwinding tables (~200KB savings)
- `strip = true` — Strips debug symbols and metadata

### Exception: whisper-rs-sys
The whisper inference engine needs speed, so it uses `opt-level = 2` instead of `z`.

## Platform-Specific Linker Flags (.cargo/config.toml)

- **macOS**: `-dead_strip` removes unreferenced functions
- **Windows**: `/OPT:REF` + `/OPT:ICF` for COMDAT folding and dead code elimination

## Frontend Optimizations (vite.config.ts)

- Terser minification with console stripping
- Tree-shaking via ES modules
- No heavy UI framework (no Material UI, no Ant Design)
- Minimal dependencies: only React + Tauri API

## Dependency Choices for Size

| Choice | Reason |
|--------|--------|
| `reqwest` with `rustls-tls` | Avoids bundling OpenSSL (~2MB savings on Windows) |
| `rusqlite` with `bundled` | SQLite compiled in, no external DLL |
| No `serde_yaml`, `toml` | JSON-only config reduces binary |
| Minimal Tauri features | Only `tray-icon` enabled |

## What's NOT in the Bundle

- Whisper model files (downloaded on first run to app data dir)
- Audio recordings (stored in user's local filesystem)
- Any ML/AI model weights
- System fonts (uses OS native fonts)

## Verification

Run `npm run check-bundle-size` after building to verify:
```bash
npm run tauri build
npm run check-bundle-size
```

The script checks:
1. Frontend dist/ size (should be < 2MB)
2. Rust binary size (should be < 25MB)
3. Full bundle size excluding model files (must be < 30MB)

## Expected Sizes (Estimates)

Based on similar Tauri apps with whisper-rs:
- macOS .app bundle: ~15-20MB
- Windows NSIS installer: ~12-18MB (LZMA compressed)
- Linux .deb: ~12-16MB

These are well within the 30MB budget.
