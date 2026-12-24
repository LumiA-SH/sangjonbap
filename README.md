# 생존밥 초기 개발 프로젝트

React CRA + JavaScript → Express JavaScript API → Supabase PostgreSQL.
TypeScript나 Vite를 사용하지 않습니다. `react-scripts 5.0.1` 기반 CRA 프로젝트입니다.

## 빠른 실행 — Windows 11 / PowerShell

Node.js 22 및 npm이 필요합니다. ZIP을 풀고 `package.json`이 있는 `sangjonbap` 폴더를 IntelliJ에서 Open 하세요.
두 개의 IntelliJ Terminal 탭을 열어 실행합니다. PowerShell 실행 정책 문제를 피하도록 `npm.cmd`를 사용합니다.

```powershell
# 프로젝트 루트에서 한 번 실행
Copy-Item server/.env.example server/.env
Copy-Item frontend/.env.example frontend/.env
npm.cmd ci
```

`server/.env`의 `DEV_LOGIN_KEY=`에 본인만 사용할 16자 이상의 임의 문자열을 입력하고 저장하세요.
실제 비밀값은 ZIP에 없습니다. 이 키는 개발 화면에 직접 입력하는 임시 로그인 비밀번호이며 프론트 환경변수에 넣지 않습니다.

```powershell
# 터미널 1 — 프로젝트 루트
npm.cmd run dev:server
```

```powershell
# 터미널 2 — 같은 프로젝트 루트
npm.cmd run dev:frontend
```

브라우저에서 http://localhost:3000 을 열고 개발 로그인 키를 입력하세요.
기본 `DATA_MODE=memory`에서는 예제 계정과 캐릭터를 사용합니다. 조회·이름 저장·로그아웃을 바로 확인할 수 있습니다.
**메모리 데이터와 로그인 세션은 서버 재시작 시 없어집니다.** 화면 새로고침도 다시 로그인해야 합니다.
종료는 각 터미널에서 Ctrl+C입니다. `.env` 변경 후 서버를 재시작하세요.

## 러닝 서버와 로컬 개발 환경

- 운영 대상은 [생존밥 러닝 프로젝트](https://supabase.com/dashboard/project/jqlpjpixvxjmewwfidps) (`jqlpjpixvxjmewwfidps`)입니다.
- 웹 앱은 Cloudflare 프록시 `https://api.survivalbob.site/functions/v1/api`를 사용합니다. 최근 기록은 러닝 프로젝트의 Realtime에서 변경 신호만 받고, 본문은 로그인 세션으로 API에서 조회합니다.
- 운영 작업 전에 `supabase projects list`에서 연결된 프로젝트를 확인하세요. 연결이 필요하면 저장소 루트에서 `supabase link --project-ref jqlpjpixvxjmewwfidps`를 실행하고 다시 확인하세요. `supabase/.temp/`는 로컬에만 둡니다.
- 운영 DB 연결 문자열과 인증 정보는 서버에서만 관리합니다. 프론트엔드와 Git에 넣지 마세요.

### 로컬 DB 연동이 필요한 경우

기본 개발 환경은 `server/.env`에 `DATA_MODE=memory`, `DATABASE_URL=`을 사용합니다. 개발 로그인이나 테스트 계정 생성에 운영 DB를 사용하지 마세요.

1. 격리된 테스트 DB를 준비하고 `DATA_MODE=supabase`와 해당 DB의 `DATABASE_URL`을 설정하세요. TLS 검증을 유지하고, 필요한 경우 신뢰할 수 있는 CA 인증서 경로를 `DATABASE_CA_PATH`에 지정하세요.
2. 테스트 계정의 ID를 `DEV_AUTH_USER_ID`로 지정하세요. 계정이 없다면 테스트 DB에서만 `supabase/dev-account.sql`을 검토 후 실행하세요.
3. `npm.cmd run db:check`로 연결을 확인하고 `npm.cmd run dev:server`로 시작하세요.

## 포함 API

| 메서드 | 경로 | 동작 |
|---|---|---|
| GET | `/api/health` | 프로세스 상태와 데이터 모드 (DB 상태 점검은 db:check) |
| POST | `/api/auth/dev/login` | `{ "key": "로컬 개발키" }` → 세션 token, 사용자 |
| GET | `/api/auth/me` | 현재 사용자 |
| POST | `/api/auth/logout` | 현재 세션 즉시 폐기 |
| GET | `/api/characters/me` | DB의 auth_user.character_id로 내 캐릭터 조회 |
| PATCH | `/api/characters/me/profile` | `{ "name": "이름" }`, 1~40자 |

인증 요청은 `Authorization: Bearer <token>` 헤더를 사용합니다. 세션 유효기간은 1시간입니다.
이름 외의 HP/AP/재화/소유자 필드는 PATCH에서 거부합니다. 게임 상태 변경은 이후 개별 액션 API의 서버 규칙으로 구현합니다.
캐릭터 생성·삭제·전투·인벤토리·Mastodon OAuth는 이번 뼈대에 구현하지 않았습니다.

성공: `{ "ok": true, "data": {...}, "requestId": "..." }`

실패: `{ "ok": false, "error": { "code": "...", "message": "..." }, "requestId": "..." }`

인증 실패 401, 비활성 계정/출처 거부 403, 없는 캐릭터 404, 잘못된 입력 400, 로그인 속도 제한 429를 구분합니다.
내부 SQL·비밀번호·원시 오류는 응답에 노출하지 않습니다. bigint ID는 문자열로 유지합니다.

## 구조와 확장

```text
frontend/
  public/index.html
  src/App.js                 개발 로그인·캐릭터 확인 화면
  src/api/client.js          API 호출과 메모리 토큰
  src/features/             inventory/investigation/battle/cooking/shop/admin/mastodon
server/
  src/app.js                라우트·공통 미들웨어 조립
  src/config/env.js         설정 검증, dev 운영 차단
  src/db/                   Supabase PostgreSQL 풀 / 메모리 저장소
  src/modules/auth/         provider, 세션, 인증 라우트
  src/modules/character/    캐릭터 라우트·DB repository
  src/modules/              이후 게임 모듈별 확장 위치
  src/shared/http.js        공통 응답·오류
  scripts/check-db.js        읽기 전용 연결 확인
  test/api.test.js           API 및 인증 회귀 테스트
supabase/dev-account.sql    선택 실행 개발 계정 SQL
```

작은 코어는 route → repository이며, 게임 규칙이 들어갈 모듈은 route → service → repository로 확장합니다.
AP 차감·재료 소모·보상은 한 트랜잭션 안에서 행 잠금과 조건 검사로 처리하고 기존 `action_log.request_key`로 중복 요청을 제어하세요.
현재 이름 수정은 활성 사용자와 캐릭터 행을 잠근 다음 저장합니다.

Mastodon이 준비되면 `modules/auth/providers/`에 OAuth provider를 추가해 검증된 외부 계정을 기존 `auth_user`에 매핑하고 공통 세션을 발급합니다.
게임 API는 계속 `req.auth.user`만 받습니다. `AUTH_PROVIDER=mastodon`은 아직 구현되지 않아 즉시 실패합니다.
서로 다른 인스턴스의 계정 ID 충돌을 고려해 현재 mastodon_account_id 단독 UNIQUE 제약도 검토해야 합니다.

## 검증 및 IntelliJ

```powershell
npm.cmd test
npm.cmd run build
```

서버 테스트는 메모리 저장소로 인증, 만료/폐기, 권한, 입력 제한, 오류 응답을 검사하고 가짜 DB 연결로 커밋·롤백을 검사합니다.
CRA 빌드 결과는 `frontend/build`입니다. 빌드는 배포 승인이나 운영 준비 완료를 뜻하지 않습니다.
IntelliJ Run Configuration은 npm 유형으로 루트 package.json의 `dev:server`, `dev:frontend`를 각각 지정하거나 터미널을 그대로 사용하세요.

개발 전용: API는 loopback 주소만 허용하며 `NODE_ENV=production`이면 시작하지 않습니다. 세션은 서버 메모리, 프론트 토큰은 브라우저 메모리에만 있습니다.
CRA 프록시가 `/api`를 `127.0.0.1:4000`으로 전달합니다. 포트 변경 시 frontend/package.json의 proxy도 맞추세요.
프론트를 다른 origin으로 열면 `FRONTEND_ORIGIN`도 정확히 맞춰야 합니다. 직접 교차 출처 접속은 구현하지 않고 CRA 프록시를 사용합니다.

CRA는 유지보수 종료 도구이지만 요청한 구조를 유지했습니다. 오래된 빌드 의존성 경고가 있을 수 있으며 임의의 `npm audit fix --force`는 CRA를 깨뜨릴 수 있습니다.
빌드 도구 마이그레이션은 이 프로젝트 범위에 포함하지 않았습니다.

참고: [CRA 실행 문서](https://create-react-app.dev/docs/getting-started/), [Supabase PostgreSQL 연결](https://supabase.com/docs/guides/database/connecting-to-postgres), [node-postgres TLS](https://node-postgres.com/features/ssl).
