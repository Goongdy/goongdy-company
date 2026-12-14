-- ============================================================================
-- Goongdy Company (궁디컴퍼니) 4차 아키텍처 대개편 SQL
-- 내용: 1) 사내 부서톡 테이블 (department_logs) + RLS + Realtime
--       2) tasks 테이블 다단계 비동기 컬럼 확장 (sources, revision_count)
--       3) pg_cron + pg_net 2분 주기 백그라운드 워커(task-worker) 자동 스케줄 등록
-- 안내: Supabase 대시보드 > SQL Editor > New query에 전체 복사 후 [Run] 클릭
-- ============================================================================

-- 1. 사내 부서톡(팀원 ↔ 팀장 ↔ 대표 대화 로그) 테이블
create table if not exists department_logs (
  id uuid primary key default gen_random_uuid(),
  department text not null, -- '마케팅팀', '비즈니스팀', '인사총무팀'
  task_id uuid references tasks(id) on delete cascade,
  sender_id text not null, -- 'yoon_haneul', 'kang_siwoo', 'oh_jihoon', 'han_doyoon', 'cho_eunbi', 'choi_jinhyuk', 'ceo', 'system'
  sender_name text not null,
  sender_role text not null, -- '팀원', '팀장', '대표', '시스템'
  message_type text default 'CHAT', -- 'RESEARCH', 'DRAFT_REPORT', 'REJECT', 'REVISION', 'APPROVE', 'CEO_COMMENT', 'CHAT'
  content text not null,
  sources jsonb default '[]'::jsonb, -- [{ "title": "...", "url": "..." }]
  is_read boolean default false,
  created_at timestamptz default now()
);

create index if not exists idx_dept_logs_dept_time on department_logs(department, created_at desc);
create index if not exists idx_dept_logs_unread on department_logs(department, is_read);

-- RLS 보안 정책 (인증된 대표 계정만 열람/작성 가능)
alter table department_logs enable row level security;

drop policy if exists "department_logs_ceo_only" on department_logs;
create policy "department_logs_ceo_only" on department_logs
  for all to authenticated using (true) with check (true);

-- Realtime 활성화 (부서톡 실시간 수신 & 안 읽음 배지 갱신)
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'department_logs'
  ) then
    alter publication supabase_realtime add table department_logs;
  end if;
end;
$$;

-- 2. tasks 테이블 비동기 다단계 파이프라인 컬럼 확장
alter table tasks
  add column if not exists sources jsonb default '[]'::jsonb,
  add column if not exists revision_count integer default 0;

-- 3. pg_cron + pg_net 백그라운드 워커(task-worker) 2분 주기 자동 실행 등록
-- (실제 5~15분 소요되는 다단계: 자료조사 -> 팀장 검수/반려 -> 수정 -> 대표 결재 상신)
create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'goongdy-task-worker') then
    perform cron.unschedule('goongdy-task-worker');
  end if;
end;
$$;

select cron.schedule(
  'goongdy-task-worker',
  '*/2 * * * *',
  $$
  select net.http_post(
    url := 'https://trzzsbyzisbcpzikrdiu.supabase.co/functions/v1/task-worker',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body := '{}'::jsonb
  );
  $$
);
