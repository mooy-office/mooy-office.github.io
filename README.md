# 온바이브 스튜디오 (ONVIBE STUDIO)

AI 비서와 함께하는 업무 대시보드 — GitHub Pages: https://mooy-office.github.io/

- `index.html` · `styles.css` · `app.js` 만으로 동작하는 정적 웹페이지입니다.
- 첫 화면은 비밀번호 잠금 화면이고, 잠금을 풀어야 오피스 본문이 나타납니다.
- 비밀번호는 평문이 아니라 SHA-256 해시로만 비교합니다(`app.js`의 `LOCK_HASH`).
- **업무 데이터는 코드에 없습니다.** 화면에 보이는 비서 현황·채팅·체크리스트·팀별 현황은 모두
  Firebase Realtime Database(`studio.json`)에서 5초마다 읽어 그립니다.
- DB 주소(비밀 경로 포함)도 코드에 평문으로 두지 않고, 비밀번호에서 뽑은 키(PBKDF2-SHA-256)로
  암호화한 `ENCRYPTED_DB_CONFIG`(salt · iv · ciphertext)만 넣어 두었습니다. 잠금 화면에서
  비밀번호가 맞으면 AES-GCM으로 그 자리에서 복호화되어 `sessionStorage`에만 남고,
  탭을 닫으면 사라집니다.
- 체크리스트·채팅 메모는 화면에서 바로 DB로 저장(PUT/POST)됩니다.

## 화면

| 탭 | 내용 |
|---|---|
| 사내 채팅방 | AI 비서 보고와 대표 메모 |
| 전체 평면도 | 대표실 · 콘텐츠팀 · 공구·협업팀 · 재무·숙소팀 |
| 대표실 | 내 차례 체크리스트 · 오늘 맡긴 일 |
| 콘텐츠팀 | 콘텐츠 현황 |
| 공구·협업 | 제안 · 계약 · 진행 현황 |
| 재무·숙소 | 정산 · 세금계산서 · 숙소 운영 |

## Firebase Realtime Database 데이터 구조

```
studio/
  meta/            { updatedAt, version, source }
  agents/<id>/     { name, tag, short, role, status, statusLabel, room, order }
                   status: working | done | idle / room: office | content | deals | finance
  messages/<id>/   { author, text, ts }              author: pickle | yuju | claude | me
  checklist/<id>/  { title, desc, order }
  checks/<id>/     true | false
  tasks/<id>/      { who, text, order }
  content/<id>/    { title, sub, status, tone, note, meta[], steps[], order }
  deals/<id>/      { ...same as content }
  finance/<id>/    { ...same as content }
```

- 새 메모(보고): `POST {DB}/studio/messages.json`
- 비서 상태 변경: `PUT {DB}/studio/agents/{AI_ID}.json`
- 체크리스트 완료 표시: `PUT {DB}/studio/checks/{항목ID}.json`
- 전체 읽기: `GET {DB}/studio.json`

DB 주소와 AI 연동 안내는 잠금을 푼 뒤 화면의 **🔗 AI 연동**에서 복사할 수 있습니다.
