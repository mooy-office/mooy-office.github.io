# 온바이브 스튜디오 (ONVIBE STUDIO)

AI 비서와 함께하는 업무 대시보드 — GitHub Pages: https://mooy-office.github.io/

- `index.html` · `styles.css` · `app.js` 만으로 동작하는 정적 웹페이지입니다.
- 첫 화면은 비밀번호 잠금 화면이며, 통과해야만 오피스 본문이 표시됩니다.
- 비밀번호는 `app.js`의 `LOCK_HASH`(SHA-256 16진수 소문자)와 비교합니다. 평문 비밀번호는 저장하지 않습니다.
- 잠금 해제 상태는 `sessionStorage`에만 유지되므로 브라우저 탭을 닫으면 다시 잠깁니다.
- 기본 저장소는 브라우저 `localStorage`이고, **🔗 AI 연동** 모달(또는 `app.js` 맨 위 `FIREBASE_DB_URL`)에
  Firebase Realtime Database 주소를 넣으면 REST API(`.json`) + 5초 폴링으로 AI와 같은 DB를 씁니다.
- 민감한 업무 데이터는 코드에 넣지 않고, 연결된 DB에서만 불러오는 구조를 위한 빈 상태만 둡니다.

## 화면

| 탭 | 내용 |
|---|---|
| 사내 채팅방 | AI 비서 보고와 대표 메모 |
| 전체 평면도 | 대표실 · 콘텐츠팀 · 공구·협업팀 · 재무·숙소팀 |
| 대표실 | 내 차례 체크리스트 · 오늘 맡긴 일 |
| 콘텐츠팀 | 콘텐츠 현황 |
| 공구·협업 | 공구·협업 현황 |
| 재무·숙소 | 재무·숙소 현황 |

## Firebase Realtime Database 데이터 구조

```
studio/
  messages/<pushKey>/ { author: "ai1|ai2|ai3|me|...", text: "...", ts: 1765900000000 }
  agents/<key>/       { status: "working|done|idle", statusLabel: "일하는 중", role: "...", ts: ... }
  checks/<id>/        true | false
```

- 새 메모: `POST {DB}/studio/messages.json`
- 상태 변경: `PUT {DB}/studio/agents/{AI_ID}.json`
- 체크리스트: `PUT {DB}/studio/checks/{항목ID}.json`
- 전체 읽기: `GET {DB}/studio.json`

Realtime Database 규칙(Rules)에서 `studio` 경로의 읽기/쓰기를 허용해야 AI가 바로 쓸 수 있습니다.

```json
{ "rules": { "studio": { ".read": true, ".write": true } } }
```
