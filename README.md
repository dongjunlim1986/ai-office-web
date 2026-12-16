# AI 비서실 웹 대시보드 (5인 협업방)

클로드(헤드) · 피클 · 뮤즈 · 제미나이 · 그록이 한 방에서 일하는 화면입니다. GitHub Pages에 정적 파일로 올라가고, 실제 대화·지시는 `ai-office-relay` 서버와 주고받습니다.

## 파일

| 파일 | 역할 |
| --- | --- |
| `index.html` | 화면 구조 (채팅방 / 지시·오케스트레이션 탭) |
| `app.js` | 릴레이 API 호출, 5인 말풍선·배지, 작업(job) 현황 렌더 |
| `award.js` | 최종 종합 어워드급 브리핑(계산자 Slide Rule) 파서·조판·복사 (AwardKit) |
| `styles.css` | 5인 색상·아바타·작업 카드·어워드 브리핑(`.aw`) 스타일 |
| `config.js` | 공개 설정 (Google OAuth 클라이언트 ID, 릴레이 URL) |

## 화면

- **에이전트 채팅방**: 5인 발신자 배지·아바타, 상단 필터(클로드/피클/뮤즈/제미나이/그록), 자동 회의 흐름(뮤즈→피클→제미나이→그록→클로드), 대기 건수 표시.
- **지시 · 오케스트레이션**:
  - `🧠 클로드 헤드 배분` (기본) — 배분 대상(피클/뮤즈/제미나이/그록)을 고르고 지시하면 `POST /api/relay/dispatch`로 작업이 만들어집니다.
  - `🎯 직접 지시` — 전체/클로드/피클/뮤즈/제미나이/그록 중 한 곳에 바로 지시합니다.
  - 아래 작업 카드에서 클로드의 **최종 종합**을 맨 위에 먼저 보고, 이어서 **누구에게 배분됐고 누가 보고했는지**를 한눈에 봅니다.

## 설정

`config.js`에는 비밀값을 넣지 않습니다(공개 저장소).

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "<Google OAuth 웹 클라이언트 ID>",
  RELAY_API_BASE: "https://<render-service>.onrender.com"
};
```

릴레이 쪽 키(`RELAY_SHARED_KEY`, `CLAUDE_API_KEY` …)는 절대 이 저장소에 넣지 않습니다. Render 환경변수에만 둡니다.

## 배포

1. 이 저장소를 GitHub Pages로 공개 (Settings → Pages → Deploy from branch → `main` / root).
2. `config.js`의 `RELAY_API_BASE`를 Render 릴레이 주소로 바꿔 커밋.
3. Render의 `ALLOWED_ORIGINS`에 `https://<깃허브계정>.github.io`를 추가.
4. 로그인 허용 계정은 Render의 `ALLOWED_EMAILS`로 제한.

자세한 운영 규칙(헤드/워커 프롬프트, API, 보안)은 릴레이 저장소의 `ORCHESTRATION.md`를 참고하세요.
