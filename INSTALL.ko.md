# Meetly 설치 가이드

> [English install guide](./INSTALL.md)

## 요구 사항

- **macOS** 11 Big Sur 이상 (Apple Silicon 또는 Intel)
- **Windows** 10 이상 (x64) — *지원 예정*
- 디스크 여유 공간 약 1 GB (466 MB Whisper 모델이 함께 번들링됨)
- 마이크 접근 권한

## macOS

### 1. 다운로드

[Releases 페이지](https://github.com/YOUR_USERNAME/meetly/releases/latest)에서 최신 `Meetly_*.dmg`를 받습니다.

| 파일 | 대상 |
|------|------|
| `Meetly_0.1.0_aarch64.dmg` | Apple Silicon (M1 / M2 / M3 / M4) |
| `Meetly_0.1.0_x64.dmg`     | Intel Mac |

### 2. 설치

1. `.dmg` 더블클릭 → 마운트
2. **Meetly** 앱을 **응용 프로그램** 폴더로 드래그
3. 디스크 이미지 꺼내기

### 3. 처음 실행 — Gatekeeper 우회

아직 **Apple Developer ID로 서명되지 않았기 때문에**, macOS가 "손상된 앱" 또는 "확인되지 않은 개발자" 경고를 띄우고 실행을 막습니다. Apple 유료 개발자 계정 없이 배포되는 오픈소스 앱에서 흔히 생기는 문제이며, 아래 방법으로 해결할 수 있습니다.

#### 방법 A — 터미널 (추천)

```bash
xattr -dr com.apple.quarantine /Applications/Meetly.app
open /Applications/Meetly.app
```

다운로드 시 macOS가 붙이는 격리(quarantine) 플래그를 제거하는 명령입니다. 이후에는 다른 앱처럼 그냥 열립니다.

#### 방법 B — 시스템 설정 이용

1. `/Applications/Meetly.app`을 열어보세요 → macOS가 차단
2. **시스템 설정 → 개인정보 보호 및 보안** 이동
3. 아래로 스크롤하면 *"Meetly이(가) 차단되었습니다"* 알림이 있음
4. **그래도 열기** 클릭
5. 팝업 확인

### 4. 마이크 권한 허용

처음 녹음을 시작하면 macOS가 마이크 접근 허용을 묻습니다. **허용**을 누르세요.

나중에 변경하려면: **시스템 설정 → 개인정보 보호 및 보안 → 마이크**

### 5. 요약용 LLM 제공자 선택

Meetly의 **⚙️ 설정**에서 선택합니다.

- **Ollama** (초보자 추천) — 100% 로컬, 무료.
  [ollama.com/download](https://ollama.com/download)에서 설치 후:
  ```bash
  ollama pull llama3.2
  ```
- **Amazon Bedrock** — 유료, AWS 계정 + bearer token 필요
- **OpenAI** — 유료, `sk-...` API 키 필요
- **Anthropic** — 유료, API 키 필요

전사는 완전히 오프라인으로 동작합니다. 네트워크가 필요한 건 **요약 단계**뿐이에요.

---

## Windows

*차기 릴리즈 지원 예정입니다. 지금 Windows에서 써보고 싶다면, 리포를 클론한 뒤 Rust + Node가 설치된 Windows 머신에서 `npm run tauri:build`로 직접 빌드하세요.*

---

## 제거

1. Meetly 종료 (⌘Q)
2. `/Applications/Meetly.app`을 휴지통으로 이동
3. 사용자 데이터 삭제:
   ```bash
   rm -rf ~/Library/Application\ Support/com.meetly.app
   ```
   회의 DB, 녹음 파일, 캐시된 Whisper 모델, 설정이 모두 지워집니다.

---

## 문제 해결

### "Meetly 앱이 손상되어 열 수 없습니다"

서명되지 않은 앱에 대한 Gatekeeper 경고입니다. [§3](#3-처음-실행--gatekeeper-우회)의 `xattr` 명령을 실행하세요.

### 마이크가 인식되지 않음

1. Meetly 재시작
2. 그래도 안 되면 **시스템 설정 → 개인정보 보호 및 보안 → 마이크**에서 **Meetly**가 목록에 있고 켜져 있는지 확인

### 전사가 "모델 로드 중..."에서 멈춤

- 첫 실행 시 모델 다운로드가 이루어집니다. 번들링된 DMG 대신 소스에서 설치한 경우, 466 MB 다운로드에 수 분이 걸릴 수 있어요
- `~/Library/Application Support/com.meetly.app/models/`를 확인하세요. `ggml-small.bin`이 466 MB 근처여야 합니다. 훨씬 작다면 삭제 후 재실행해 재다운로드

### 로그는 어디서 봅니까?

릴리즈 빌드의 경우 macOS Console.app에서 확인:

1. **Console.app** 실행 (응용 프로그램 → 유틸리티)
2. 사이드바에서 현재 Mac 선택
3. 프로세스 필터: `Meetly`

좀 더 자세한 로그가 필요하면 터미널에서 직접 실행:

```bash
MA_LOG_LEVEL=debug /Applications/Meetly.app/Contents/MacOS/meetly
```

---

## 프라이버시

Meetly는 로컬 우선 앱입니다:

- 오디오는 내 기기를 벗어나지 않음
- 전사는 로컬 Whisper로 수행
- **요약 단계**만 네트워크를 사용하며, 이때도 사용자가 직접 선택한 LLM 제공자에게만 호출
- 텔레메트리, 크래시 리포팅, 애널리틱스 모두 **없음**

자세한 위협 모델은 [SECURITY.md](./SECURITY.md) 참고.
