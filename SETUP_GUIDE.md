# 🚀 Goongdy Company 배포 및 연동 가이드 (브라우저 전용 · PowerShell 불필요)

회사 PC 보안 환경에서 **터미널이나 PowerShell을 전혀 쓰지 않고**, 웹 브라우저만으로 Goongdy Company를 오픈하는 순서입니다.

---

## 1단계: Supabase DB & 대표 계정 세팅 (약 3분)

1. [Supabase](https://supabase.com)에서 새 프로젝트(`goongdy-company`)를 생성합니다.
2. 좌측 메뉴 **SQL Editor** → **New query** 클릭 후, 로컬 폴더의 `supabase/schema.sql` 파일 내용을 전체 복사해 붙여넣고 **Run**을 누릅니다.
   * 8개 테이블, 보안 규칙(RLS), 손님 검증 RPC, Realtime, 8인 직원 초기 데이터가 한 번에 생성됩니다.
3. 좌측 메뉴 **Authentication → Users → Add user**에서 대표님 전용 이메일/비밀번호를 1개 생성합니다. (이 계정만 결재·지시 권한을 가집니다.)
4. 좌측 메뉴 **Project Settings → API**에서 아래 2가지 값을 메모해 둡니다.
   * `Project URL`
   * `anon / public` 키

---

## 2단계: Supabase Edge Functions & Gemini API 키 등록 (약 3분)

1. 좌측 메뉴 **Edge Functions → Secrets**에 아래 비밀 변수를 추가합니다.
   * `GEMINI_API_KEY`: Google AI Studio에서 발급받은 무료/종량제 API 키
   * `GITHUB_OWNER`: 대표님 GitHub 아이디
   * `GITHUB_REPO`: `goongdy-company`
   * *(추후 25Hz 인스타 자동 업로드 시 추가)* `META_IG_USER_ID`, `META_ACCESS_TOKEN`
2. **Edge Functions → Create a new function** (웹 에디터)으로 아래 3개 함수를 생성하고 각각의 `index.ts` 코드를 붙여넣어 배포합니다.
   * `ai-orchestrator` (`supabase/functions/ai-orchestrator/index.ts`)
   * `morning-huddle` (`supabase/functions/morning-huddle/index.ts`)
   * `execute-approved` (`supabase/functions/execute-approved/index.ts`)

---

## 3단계: `config.js` 입력 & GitHub Pages 직접 업로드 (약 2분)

1. 로컬 폴더의 `config.js` 파일을 메모장/에디터로 열어 1단계에서 메모한 값을 입력하고 저장합니다.
   ```js
   SUPABASE_URL: 'https://본인프로젝트.supabase.co',
   SUPABASE_ANON_KEY: 'eyJhbGciOi...',
   GITHUB_OWNER: '본인깃허브아이디',
   GITHUB_REPO: 'goongdy-company',
   ```
2. GitHub에서 `goongdy-company` 저장소(Public)를 만들고, 브라우저의 **Add file → Upload files**로 이 폴더의 파일들을 업로드합니다.
   * *업로드 필수 파일:* `index.html`, `style.css`, `config.js`, `supabase-client.js`, `office-canvas.js`, `app.js`, `briefing/` 폴더
3. 저장소 상단 **Settings → Pages → Branch: `main` / `/ (root)` → Save**를 누릅니다.
4. 약 1분 뒤 발급되는 `https://본인아이디.github.io/goongdy-company/` 주소로 **회사 PC와 스마트폰에서 동시에 접속**하시면 됩니다!

---

## 4단계: 손님(Guest) 초대 & Phase 4 인테리어 리모델링 안내

* **손님 초대:** 대표 로그인 후 `[🎟️ 손님 초대 링크]` 버튼으로 손님 이름을 등록하고 링크를 전달하세요. 손님은 경비원 이철수의 안내와 함께 **도트 사무실과 말풍선만 읽기 전용**으로 구경할 수 있습니다.
* **추후 도트 인테리어 리모델링(나노바나나):** `office-canvas.js`의 `setCustomSprites()` 훅이 이미 준비되어 있어, 추후 나노바나나로 제작한 8인 스프라이트 이미지를 연결하면 시멘트 벽 뼈대를 즉시 고퀄리티 오피스로 업그레이드할 수 있습니다.
