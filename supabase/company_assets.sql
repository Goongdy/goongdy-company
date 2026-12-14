-- ============================================================================
-- Goongdy Company (궁디컴퍼니) 2차 고도화 추가 SQL
-- 내용: 1) 사내 자산 마스터북(company_assets) 테이블 + RLS + 초기 6개 팩트 시드
--       2) tasks 테이블 산출물 컬럼 확장 (deliverable_type, media_urls, file_name)
-- 안내: Supabase 대시보드 > SQL Editor > New query에 붙여넣고 [Run] 실행하세요.
-- ============================================================================

-- 1. 사내 자산 마스터북 테이블
create table if not exists company_assets (
  id text primary key,
  name text not null,
  category text not null, -- '출판', '음악/SNS', '앱/SW', '웹서비스'
  priority text default '1군', -- '1군', '2군'
  status text not null, -- '운영중', '판매중(기출간)', '제작중(미발매)', '테스트중', '집필중', '운영/개발중'
  department text not null, -- '마케팅팀', '비즈니스팀'
  urls jsonb default '[]'::jsonb, -- [{ "label": "교보문고", "url": "https://..." }]
  core_facts text not null, -- 직원이 반드시 알아야 할 확정 팩트
  missing_info text, -- 아직 비어있어 대표에게 역질문해야 할 항목
  updated_at timestamptz default now()
);

-- RLS 보안 정책 (인증된 대표 계정만 읽기/수정 가능)
alter table company_assets enable row level security;

drop policy if exists "company_assets_ceo_only" on company_assets;
create policy "company_assets_ceo_only" on company_assets
  for all to authenticated using (true) with check (true);

-- 초기 팩트 시드 데이터 (대표님 & 나이사 확정 기준)
insert into company_assets (id, name, category, priority, status, department, core_facts, missing_info) values
(
  'ghost_is_science',
  '귀신은 과학이다',
  '출판',
  '1군',
  '판매중(기출간)',
  '마케팅팀',
  '기출간 완료. 종이책(부크크) 및 전자책(유페이퍼) 출간, ISBN 발급 완료. 교보문고, 예스24, 알라딘, 영풍문고, 쿠팡, 네이버 도서 등 주요 서점 유통 중. 미스터리와 과학을 결합한 흥미 요소로 바이럴 및 SEO 포스팅 진행.',
  '홍보 글에 삽입할 대표 판매처 직링크 URL 1~2개 미등록'
),
(
  'next_book',
  '불을 끄기 위해 불을 켠다 (차기작)',
  '출판',
  '1군',
  '집필중',
  '비즈니스팀',
  '철학 에세이 차기작. 1장 및 마지막 장 구조와 전체 흐름 트리 기획 완료. 흐름 트리를 기반으로 챕터별 초안 집필 -> 한도윤 팀장 문학 퇴고 -> 대표 승인 -> DB 누적 발간 목표.',
  '비즈니스팀이 집필에 참고할 전체 목차 및 흐름 트리 전문 미등록'
),
(
  'band_25hz',
  '25Hz (청춘밴드)',
  '음악/SNS',
  '1군',
  '제작중(미발매)',
  '마케팅팀',
  'AI 청춘밴드 프로젝트. 멤버 5인: 해일, 무영, 이겸, 도결, 단우. 남양주 합숙소 콘셉트, 국내 및 글로벌/일본 팬덤 타겟. 현재 Suno AI로 음원 제작 중이며 아직 정식 발매 전 상태임(가짜 발매/조회수 언급 절대 금지).',
  '멤버별 상세 프로필(포지션/성격/외형), 타이틀곡 제목 및 가사, 개설 예정 인스타그램 계정명 미등록'
),
(
  'music_king',
  '음악왕',
  '앱/SW',
  '1군',
  '테스트중',
  '비즈니스팀',
  '원스토어 출시 완료. 현재 구글 플레이 콘솔 비공개 테스트 및 정식 출시 준비 중. 사용자 경험을 해치는 전면광고 배제 원칙 고수.',
  '원스토어 다운로드 링크, 현재 구글 콘솔 테스터 피드백 원문 미등록'
),
(
  'web_services',
  '궁디스튜디오 / 프롬프트 스튜디오 / 음원 AI마스터링',
  '웹서비스',
  '2군',
  '운영/개발중',
  '비즈니스팀',
  '자사 웹서비스 라인업. 이미지/영상/유튜브 도구(궁디스튜디오), 프롬프트 패키지(프롬프트 스튜디오), 음원 마스터링 서비스. 외부 툴(뮤즈 등) 연계 및 수익화(BM) 개선 대상.',
  '각 웹서비스별 실제 접속 URL 및 현재 유료/무료 정책 미등록'
),
(
  'salary_app',
  '월급관리 (월.찍.가)',
  '앱/SW',
  '2군',
  '운영중',
  '비즈니스팀',
  '월급관리 프로그램. 사용자 가이드 제작 및 기능 개선 아이디어 제안 대상.',
  '실제 배포 링크 및 주요 기능 목록 미등록'
)
on conflict (id) do update set
  name = excluded.name,
  category = excluded.category,
  priority = excluded.priority,
  status = excluded.status,
  department = excluded.department,
  core_facts = excluded.core_facts,
  missing_info = excluded.missing_info;

-- 2. tasks 테이블 산출물 컬럼 확장 (글·HTML·이미지·복합 산출물 뷰어용)
alter table tasks
  add column if not exists deliverable_type text default 'TEXT', -- 'TEXT', 'HTML', 'IMAGE', 'MIXED'
  add column if not exists media_urls jsonb default '[]'::jsonb, -- [{ "url": "...", "caption": "...", "prompt": "..." }]
  add column if not exists file_name text; -- 권장 다운로드 파일명 (예: '25Hz_인스타_초안.md')
