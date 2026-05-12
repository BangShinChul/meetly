# Meetly

> 로컬 우선(Local-first) 데스크톱 회의 도우미 — 회의를 **내 기기 안에서만** 녹음·전사·요약합니다.

[🇺🇸 English README](./README.md)  ·  [보안](./SECURITY.md)  ·  [라이선스](./LICENSE)

<p align="center">
  <img src="src-tauri/icons/128x128.png" alt="Meetly 아이콘" width="128">
</p>

---

## ✨ Meetly란?

Meetly는 macOS + Windows용 크로스 플랫폼 데스크톱 앱입니다. 회의 오디오를 **클라우드에 올리지 않고** 전사본과 AI 요약을 얻고 싶은 분을 위해 만들어졌어요.

- 🎙️ **실시간 전사** — 스트리밍 Whisper. 말하는 동안 화면에 텍스트가 나타납니다
- 📝 **AI 요약** — 회의 목적 / 회의 내용 / 결정 사항 / 결과 / 액션 아이템 / Next Actions 의 6섹션 구조
- 🔒 **로컬 우선** — 오디오·전사본·DB 전부 내 기기. 네트워크로 나가는 건 LLM 요약 호출뿐 (선택)
- 🧠 **교체 가능한 요약 엔진** — Ollama(로컬, 무료), Amazon Bedrock, OpenAI, Anthropic
- 🗂️ **회의 관리** — 사이드바 히스토리, 요약에 반영되는 메모, 마크다운 내보내기
- 🌏 **한국어 + 영어 UI** — 시스템 로캘 자동 감지

## 🎥 스크린샷

*(스크린샷 자리. 추천: 메인 3분할 레이아웃, 설정 모달, 녹음 중 빨간 배너, Bedrock 모델 드롭다운)*

## 📥 다운로드

미리 빌드된 설치 파일은 [Releases 페이지](https://github.com/YOUR_USERNAME/meetly/releases/latest)에서 받을 수 있습니다.

| 플랫폼 | 파일 | 크기 |
|--------|------|------|
| macOS (Apple Silicon) | `Meetly_*_aarch64.dmg` | ~430 MB |
| macOS (Intel) | `Meetly_*_x64.dmg` | ~430 MB |
| Windows (x64) | `Meetly_*_x64-setup.exe` | *(지원 예정)* |

설치 방법은 **[INSTALL.ko.md](./INSTALL.ko.md)** 를 참고하세요. 서명되지 않은 macOS 앱에 필요한 Gatekeeper 우회 방법도 안내돼 있습니다.

## 🚀 빠르게 시작하기

```bash
# 준비물: Node.js 20+, Rust stable, macOS 11+ 또는 Windows 10+
git clone https://github.com/<YOUR_USERNAME>/meetly.git
cd meetly
npm install
npm run tauri dev
```

첫 실행 시 Meetly가 Whisper 모델을 다운로드하자고 안내합니다(기본 `small`, 약 466 MB). 한번 받으면 디스크에 남고 재활용됩니다.

### 배포용 번들

```bash
npm run tauri:build
```

이 명령은:

1. `scripts/fetch-models.sh`로 Whisper 모델을 `src-tauri/models/`에 미리 받고
2. DMG/NSIS 설치 파일에 포함시킵니다. 최종 사용자는 설치 직후 다운로드 없이 바로 사용 가능.

결과물: `src-tauri/target/release/bundle/`

## ⚙️ 설정

모든 설정은 앱 내 **⚙️ 설정** 모달에서 관리합니다(설정 파일을 직접 편집할 필요 없음).

| 항목 | 기본값 | 참고 |
|------|--------|------|
| Whisper 모델 | `small` | `tiny` / `base` / `small` / `medium`. 한국어는 `medium` 추천 |
| 언어 | OS 로캘 자동 감지 | `ko` / `en`. "auto"는 청크마다 언어가 튀어서 피하는 걸 권장 |
| LLM 제공자 | `ollama` | `ollama` / `bedrock` / `openai` / `anthropic` |
| 전사 용어집(Glossary) | *(비어 있음)* | 고유명사 힌트로 정확도 향상 (예: `"Amazon Connect, 김철수"`) |
| 요약 시스템 프롬프트 | *(기본 템플릿)* | 설정 모달에서 자유롭게 수정 |

### 환경변수 (선택)

`.env.example` 참고. 대부분은 안 건드려도 됩니다. Bedrock 쓸 경우만:

```bash
AWS_BEARER_TOKEN_BEDROCK=...
AWS_REGION=us-east-1
```

UI에 값이 있으면 UI가 우선이고, 비워두면 이 환경변수로 fallback합니다.

## 🧠 전사가 돌아가는 원리

```
 마이크
    ↓ cpal — 16 kHz mono f32 샘플
 슬라이딩 윈도우  (5초 window, 2.5초 stride)
    ↓ VAD 체크 (RMS ≥ 0.01 — 침묵은 whisper에 안 보냄, hallucination 방지)
 Whisper 디코딩
    ↓ Greedy best_of=2, temperature=0, no_speech_thold=0.6
 후처리
    ↓ 메타토큰 제거, 대괄호 wrapper 제거, hallucination blocklist
 프론트엔드 중복 제거
    ↓ 정규화-비교 (공백 / 구두점 차이 무시)
 UI 렌더 + SQLite 저장

 (녹음 종료 시 옵션) 전체 WAV에 대해 2-pass 재디코딩
    — BeamSearch beam=5, condition_on_previous_text=true
    — 스트리밍 청크를 최종 고품질 전사로 교체
```

## 🧩 기술 스택

| 계층 | 선택 |
|------|------|
| 데스크톱 셸 | [Tauri 2](https://tauri.app) (Rust + OS webview) |
| 프론트엔드 | React 19 + TypeScript + Vite 6 |
| 상태 관리 | Zustand + 로컬 훅 |
| 오디오 | [cpal 0.15](https://github.com/rustaudio/cpal) |
| STT | [whisper-rs 0.16](https://github.com/tazz4843/whisper-rs) (whisper.cpp 바인딩) |
| 저장소 | SQLite — [rusqlite 0.31](https://github.com/rusqlite/rusqlite) (bundled 기능 사용) |
| HTTP | [reqwest 0.12](https://github.com/seanmonstar/reqwest) |
| 스타일링 | CSS 변수 사용, 플레인 CSS |

## 📂 프로젝트 구조

```
meetly/
├─ src/                       # React 프론트엔드
│  ├─ components/             #   UI 컴포넌트
│  ├─ stores/                 #   회의/설정 스토어
│  ├─ services/               #   Tauri 명령어 래퍼 (safeInvoke)
│  ├─ utils/                  #   중복 제거, safeInvoke 헬퍼
│  └─ i18n.ts                 #   번역 테이블
├─ src-tauri/                 # Rust 백엔드 (Tauri 2)
│  ├─ src/
│  │  ├─ audio/               #   마이크 캡처 + 슬라이딩 윈도우 파이프라인
│  │  ├─ stt/                 #   whisper.cpp 연동 (스트리밍 + 2-pass)
│  │  ├─ llm/                 #   LLM 어댑터
│  │  ├─ db.rs                #   SQLite 회의 테이블 + 마이그레이션
│  │  ├─ settings.rs          #   settings.json 영속화
│  │  ├─ logger.rs            #   구조화된 로깅 매크로
│  │  └─ lib.rs               #   Tauri 명령어 + 앱 초기화
│  ├─ icons/                  #   Meetly 아이콘 세트 (png, icns, ico)
│  └─ tauri.conf.json         #   productName, identifier, CSP
└─ scripts/
   ├─ fetch-models.sh         # 번들용 Whisper 모델 다운로드
   ├─ e2e-scenarios.mjs       # Playwright E2E 시나리오 러너
   └─ migrate-to-meetly.sh    # 구버전 데이터 이전 헬퍼
```

## 🧪 테스트

세 계층:

```bash
# 단위 테스트 — React 컴포넌트, 스토어, 서비스, 중복 제거 로직
npm test

# 단위 + Rust 통합 테스트
npm run test:integration
cargo test --manifest-path src-tauri/Cargo.toml

# Playwright E2E 시나리오
timeout 90 node scripts/e2e-scenarios.mjs
```

실제 Whisper 모델로 통합 테스트를 돌리려면:

```bash
curl -L -o .cache/whisper-tiny.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin
WHISPER_TEST_MODEL_PATH=.cache/whisper-tiny.bin \
  cargo test --manifest-path src-tauri/Cargo.toml
```

## 🪵 로깅

레벨 접두사 + ISO 타임스탬프 + `파일:줄번호`가 모두 들어간 구조화된 로그:

```
2026-05-12T05:50:50.500Z  INFO  src/llm/bedrock.rs:161  [bedrock] POST ...
2026-05-12T05:50:51.841Z  ERROR src/llm/bedrock.rs:194  [bedrock] HTTP 400 body: ...
```

로그 레벨 변경:

```bash
MA_LOG_LEVEL=debug npm run tauri dev
```

개발 중 로그 파일: `/tmp/tauri-dev.log`

## 🔐 보안 & 프라이버시

- **텔레메트리 없음, 애널리틱스 없음**
- 모든 데이터는 OS 앱 데이터 디렉토리(`com.meetly.app`) 안에만 저장
- 네트워크는 사용자가 선택한 LLM 제공자 + (최초 1회) HuggingFace 모델 다운로드만 사용
- CSP 적용됨, 외부 URL opener에 스킴 whitelist (http/https만)
- API 키는 현재 `settings.json`에 평문 저장(OS keychain 연동은 로드맵)

위협 모델 + 데이터 처리 상세는 [SECURITY.md](./SECURITY.md)에 있습니다.

## 🤝 기여

PR 환영합니다. 가이드라인 몇 가지:

1. 단일 파일 수정 이상의 변경은 먼저 이슈로 제안
2. 푸시 전 `npm test` + `cargo test` 필수
3. 로그 / 에러 처리 / 입력 검증은 최대한 추가
4. "로컬 우선" 원칙 유지 — 새 네트워크 호출은 충분한 명분이 없으면 피해주세요

## 📜 라이선스

MIT — [LICENSE](./LICENSE) 참고.

Whisper 가중치(HuggingFace `ggerganov/whisper.cpp`의 `ggml-*.bin`)는 OpenAI + whisper.cpp 저자가 MIT로 공개한 파일이므로 번들링에 문제없습니다.

## 🙏 감사의 말

- [OpenAI Whisper](https://github.com/openai/whisper) — STT 모델 원본
- [whisper.cpp](https://github.com/ggerganov/whisper.cpp) — Meetly가 쓰는 C++ 런타임
- [Tauri](https://tauri.app) — 크로스 플랫폼 데스크톱 셸
- Anthropic, OpenAI, Amazon — LLM 요약 제공자
- Ollama — 로컬 LLM을 간편하게 실행할 수 있게 해준 프로젝트
