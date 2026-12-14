-- ============================================================================
-- Goongdy Company (궁디컴퍼니) Supabase 통합 데이터베이스 스키마
-- 버전: 1.0 (Phase 1 - 보완 테이블, RLS 보안, RPC 게스트 검증, Realtime, 8인 시드 포함)
-- 안내: Supabase 대시보드 > SQL Editor에 전체 복사 후 [Run] 버튼을 눌러 실행하세요.
-- ============================================================================

-- 0. 확장 기능 활성화
create extension if not exists pgcrypto;

-- 1. 직원 상태 및 실시간 위치/말풍선 (Realtime 활성화 대상)
create table if not exists staff_status (
  id text primary key, -- 'kang_siwoo', 'yoon_haneul', 'han_doyoon', 'oh_jihoon', 'choi_jinhyuk', 'cho_eunbi', 'yoo_sungmin', 'lee_chulsoo'
  name text not null,
  age integer,
  department text not null,
  position_title text not null,
  role text not null, -- 'leader', 'member', 'night_watch', 'security'
  engine text not null,
  status text default 'IDLE', -- 'IDLE', 'WORKING', 'MEETING', 'REVIEWING', 'NIGHT_WATCH', 'OFF_DUTY'
  bubble_text text,
  pos_x integer default 0,
  pos_y integer default 0,
  updated_at timestamptz default now()
);

-- 2. 업무 태스크 및 결재 파이프라인 (최소 90일 보관)
create table if not exists tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  asset_category text not null, -- '차기작', '귀신은과학이다', '음악왕', '25Hz', '궁디스튜디오', '월급관리', '전사운영'
  department text not null,
  assigned_member text references staff_status(id),
  reviewer_leader text references staff_status(id),
  instruction text not null,
  member_draft text,
  html_payload text, -- 블로그/티스토리 원클릭 복사용 인라인 CSS HTML
  leader_review text,
  ceo_feedback text,
  execution_result text, -- 승인 후 실제 실행 결과 로그 (Meta API 게시 ID, 원고 저장 결과 등)
  status text default 'ASSIGNED', -- 'ASSIGNED', 'DRAFTING', 'LEADER_REVIEW', 'PENDING_CEO', 'REJECTED', 'APPROVED', 'EXECUTED'
  retain_until timestamptz default (now() + interval '90 days'),
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- 3. 아침 브리핑 및 팀원 회의록 누적 아카이브 (최소 90일 보관)
create table if not exists daily_briefings (
  id uuid primary key default gen_random_uuid(),
  briefing_date date unique not null default current_date,
  github_file_path text not null, -- 예: 'briefing/2026-12-14.md'
  raw_github_md text, -- 피클AI(유성민)가 올린 원문 스냅샷
  morning_huddle_log jsonb, -- 팀원 3인(윤하늘·오지훈·조은비) 회의 대화 및 업무 배분 결과
  retain_until timestamptz default (now() + interval '90 days'),
  created_at timestamptz default now()
);

-- 4. 차기작 원고 누적 테이블 (영구 보관 - 대표님 하달 예정)
create table if not exists book_manuscripts (
  id uuid primary key default gen_random_uuid(),
  chapter_num integer not null,
  chapter_title text not null,
  content text not null,
  status text default 'DRAFT', -- 'DRAFT', 'APPROVED'
  updated_at timestamptz default now()
);

-- 5. 대표 ↔ 팀장 / 나이사(COO) 1:1 논의 채팅 로그 (최소 90일 보관)
create table if not exists chat_messages (
  id uuid primary key default gen_random_uuid(),
  target_staff_id text not null, -- 'coo_naisa', 'kang_siwoo', 'han_doyoon', 'choi_jinhyuk'
  sender text not null, -- 'ceo' | 'ai'
  message text not null,
  converted_task_id uuid references tasks(id) on delete set null,
  retain_until timestamptz default (now() + interval '90 days'),
  created_at timestamptz default now()
);

-- 6. 뉴스 기사 및 외부 이슈 4단계 분류 / 백로그 (최소 90일 보관)
create table if not exists news_triage (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  source_url text,
  raw_content text not null,
  tier text not null, -- 'IMMEDIATE'(바로적용), 'LATER'(추후 적용), 'REFERENCE'(참고), 'DISCARD'(버릴것)
  coo_analysis text, -- 나이사(COO) 이윤 추구 관점 분석
  linked_task_id uuid references tasks(id) on delete set null,
  retain_until timestamptz default (now() + interval '90 days'),
  created_at timestamptz default now()
);

-- 7. 보안 경비원 블랙박스 로그 (최소 90일 보관)
create table if not exists security_logs (
  id uuid primary key default gen_random_uuid(),
  event_type text not null, -- 'LOGIN_SUCCESS', 'LOGIN_FAIL', 'GUEST_VISIT', 'UNAUTHORIZED_ACCESS'
  visitor_name text,
  ip_info text,
  guard_comment text,
  retain_until timestamptz default (now() + interval '90 days'),
  created_at timestamptz default now()
);

-- 8. 손님(Guest) 초대 코드 관리
create table if not exists guest_passes (
  id uuid primary key default gen_random_uuid(),
  guest_name text not null,
  invite_code text unique not null,
  is_active boolean default true,
  created_at timestamptz default now()
);

-- ============================================================================
-- 인덱스 생성 (조회 성능 최적화)
-- ============================================================================
create index if not exists idx_tasks_status on tasks(status);
create index if not exists idx_tasks_created_at on tasks(created_at desc);
create index if not exists idx_chat_messages_target on chat_messages(target_staff_id, created_at);
create index if not exists idx_security_logs_created_at on security_logs(created_at desc);
create index if not exists idx_news_triage_tier on news_triage(tier, created_at desc);

-- ============================================================================
-- RLS (Row Level Security) 보안 정책
-- 대표(authenticated)만 전체 읽기/쓰기/결재 가능
-- 손님(anon)은 오피스 구경용 staff_status 읽기만 허용, 민감 데이터 완전 차단
-- ============================================================================
alter table staff_status enable row level security;
alter table tasks enable row level security;
alter table daily_briefings enable row level security;
alter table book_manuscripts enable row level security;
alter table chat_messages enable row level security;
alter table news_triage enable row level security;
alter table security_logs enable row level security;
alter table guest_passes enable row level security;

-- staff_status: 대표와 게스트 모두 실시간 사무실 관람 가능, 수정은 대표만
drop policy if exists "staff_status_public_read" on staff_status;
create policy "staff_status_public_read" on staff_status
  for select to anon, authenticated using (true);

drop policy if exists "staff_status_ceo_write" on staff_status;
create policy "staff_status_ceo_write" on staff_status
  for all to authenticated using (true) with check (true);

-- 내부 기밀 테이블: 인증된 대표(authenticated) 계정만 접근 가능
drop policy if exists "tasks_ceo_only" on tasks;
create policy "tasks_ceo_only" on tasks
  for all to authenticated using (true) with check (true);

drop policy if exists "daily_briefings_ceo_only" on daily_briefings;
create policy "daily_briefings_ceo_only" on daily_briefings
  for all to authenticated using (true) with check (true);

drop policy if exists "book_manuscripts_ceo_only" on book_manuscripts;
create policy "book_manuscripts_ceo_only" on book_manuscripts
  for all to authenticated using (true) with check (true);

drop policy if exists "chat_messages_ceo_only" on chat_messages;
create policy "chat_messages_ceo_only" on chat_messages
  for all to authenticated using (true) with check (true);

drop policy if exists "news_triage_ceo_only" on news_triage;
create policy "news_triage_ceo_only" on news_triage
  for all to authenticated using (true) with check (true);

drop policy if exists "security_logs_ceo_only" on security_logs;
create policy "security_logs_ceo_only" on security_logs
  for all to authenticated using (true) with check (true);

drop policy if exists "guest_passes_ceo_only" on guest_passes;
create policy "guest_passes_ceo_only" on guest_passes
  for all to authenticated using (true) with check (true);

-- ============================================================================
-- 보안 RPC 함수 (경비원 이철수 블랙박스 기록 및 손님 초대 코드 안전 검증)
-- ============================================================================
create or replace function verify_guest_pass(p_invite_code text, p_client_info text default 'web')
returns jsonb
language plpgsql
security definer
as $$
declare
  v_guest record;
begin
  select guest_name, invite_code
  into v_guest
  from guest_passes
  where invite_code = p_invite_code
    and is_active = true
  limit 1;

  if found then
    insert into security_logs (event_type, visitor_name, ip_info, guard_comment)
    values (
      'GUEST_VISIT',
      v_guest.guest_name,
      p_client_info,
      '충성! 사전 등록된 손님 [' || v_guest.guest_name || '] 님이 로비로 입장하셔서 관람 모드로 안내해 드렸습니다.'
    );

    update staff_status
    set bubble_text = v_guest.guest_name || '님, Goongdy Company에 오신 걸 환영합니다!',
        updated_at = now()
    where id = 'lee_chulsoo';

    return jsonb_build_object('valid', true, 'guest_name', v_guest.guest_name);
  else
    insert into security_logs (event_type, visitor_name, ip_info, guard_comment)
    values (
      'UNAUTHORIZED_ACCESS',
      '미등록 방문자',
      p_client_info,
      '충성! 유효하지 않은 초대 코드(' || coalesce(p_invite_code, '없음') || ')로 접근 시도하여 초소에서 차단했습니다.'
    );
    return jsonb_build_object('valid', false, 'guest_name', null);
  end if;
end;
$$;

grant execute on function verify_guest_pass(text, text) to anon, authenticated;

create or replace function log_security_event(
  p_event_type text,
  p_visitor_name text default '미확인',
  p_client_info text default 'web',
  p_guard_comment text default ''
)
returns void
language plpgsql
security definer
as $$
begin
  insert into security_logs (event_type, visitor_name, ip_info, guard_comment)
  values (p_event_type, p_visitor_name, p_client_info, p_guard_comment);
end;
$$;

grant execute on function log_security_event(text, text, text, text) to anon, authenticated;

-- ============================================================================
-- Realtime 실시간 동기화 활성화 (도트 오피스 및 결재 알림)
-- ============================================================================
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'staff_status'
  ) then
    alter publication supabase_realtime add table staff_status;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'tasks'
  ) then
    alter publication supabase_realtime add table tasks;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'security_logs'
  ) then
    alter publication supabase_realtime add table security_logs;
  end if;
end;
$$;

-- ============================================================================
-- 8인 AI 직원 초기 시드(Seed) 데이터 (조직 대장 기준)
-- ============================================================================
insert into staff_status (id, name, age, department, position_title, role, engine, status, bubble_text, pos_x, pos_y)
values
  ('kang_siwoo',   '강시우', 34, '마케팅팀',   '마케팅팀장',     'leader',      'Gemini Pro',   'WORKING', '25Hz 서사·전환율 기획안 검수 대기 중', 110, 355),
  ('yoon_haneul',  '윤하늘', 26, '마케팅팀',   '마케팅팀원',     'member',      'Gemini Flash', 'WORKING', '귀신은 과학이다 티스토리 HTML 초안 작업 중', 210, 355),
  ('han_doyoon',   '한도윤', 38, '비즈니스팀', '비즈니스팀장',   'leader',      'Gemini Pro',   'WORKING', '음악왕 수익화 구조 및 차기작 대기 중', 410, 355),
  ('oh_jihoon',    '오지훈', 29, '비즈니스팀', '비즈니스팀원',   'member',      'Gemini Flash', 'WORKING', '구글 콘솔 QA 체크리스트 정리 중', 510, 355),
  ('choi_jinhyuk', '최진혁', 41, '인사총무팀', '인사총무팀장',   'leader',      'Gemini Pro',   'WORKING', 'Gemini API 무료 한도 및 저작권 점검 중', 700, 355),
  ('cho_eunbi',    '조은비', 28, '인사총무팀', '인사총무팀원',   'member',      'Gemini Flash', 'WORKING', '금칙어 심의 및 90일 아카이브 체크 중', 800, 355),
  ('yoo_sungmin',  '유성민', 31, '야간당직',   '야간 당직 관제관','night_watch','피클AI',       'OFF_DUTY','18:00 야간 당직 및 해외 피드백 관제 대기', 750, 445),
  ('lee_chulsoo',  '이철수', 52, '보안/로비',  '보안 경비반장',  'security',    'Gemini Flash', 'WORKING', '충성! Goongdy Company 블랙박스 감시 중', 460, 520)
on conflict (id) do update set
  name = excluded.name,
  age = excluded.age,
  department = excluded.department,
  position_title = excluded.position_title,
  role = excluded.role,
  engine = excluded.engine;

-- 샘플 손님 초대 코드 1개 (테스트 후 삭제/수정 가능)
insert into guest_passes (guest_name, invite_code, is_active)
values ('테스트 손님', 'GOONGDY-VIP', true)
on conflict (invite_code) do nothing;
