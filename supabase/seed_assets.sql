-- ============================================================================
-- Goongdy Company (궁디컴퍼니) 사내 자산 기초정보 PC 1클릭 일괄 등록 SQL
-- 안내: Supabase 대시보드 > SQL Editor > New query에 전체 복사 후 [Run] 클릭
-- ============================================================================

-- 1. 기초정보 수정 제안 자동 반영을 위한 tasks 컬럼 추가
alter table tasks
  add column if not exists proposed_asset_update jsonb;

-- 2. 사내 자산 6종 기초정보 일괄 UPSERT (기존 데이터 깔끔하게 최신화)
insert into company_assets (id, name, category, priority, status, department, core_facts, missing_info, updated_at) values
(
  'ghost_is_science',
  '귀신은 과학이다',
  '출판',
  '1군',
  '판매중',
  '마케팅팀',
  '종이책(부크크)·전자책(유페이퍼) 기출간, ISBN 보유. 교보문고·예스24·알라딘·영풍문고·쿠팡·네이버 도서 유통 중. 미스터리와 과학을 결합한 흥미 요소로 바이럴·SEO 포스팅 진행.',
  null,
  now()
),
(
  'next_book',
  '불을 끄기 위해 불을 켠다',
  '출판',
  '1군',
  '집필중',
  '비즈니스팀',
  '철학 에세이 차기작(두 딸 헌정). 핵심 테마: 행복을 쫓기보다 지금 이 순간에서 발견하는 삶. 초안 목차: 1장(불을 켜기 위해 불을 끈다) → 2장(내일을 위해 오늘을 저당 잡히는 삶) → 3장(어둠 속에서 보이는 작은 온도들) → 4장(흔들려도 꺼지지 않는 마음의 중심) → 최종장(불을 끄기 위해 불을 켠다).',
  null,
  now()
),
(
  'band_25hz',
  '25Hz',
  '음악/SNS',
  '1군',
  '제작중·미발매',
  '마케팅팀',
  '남양주 합숙소 콘셉트 5인조 청춘밴드(국내·일본/글로벌 타겟). Suno AI 제작 중(미발매). 멤버 초안: 해일(보컬·리더), 무영(일렉기타), 이겸(베이스), 도결(키보드·바이올린/피아노), 단우(드럼). 인스타 계정명 후보: @25hz.official, @band_25hz.',
  null,
  now()
),
(
  'music_king',
  '음악왕',
  '앱/SW',
  '1군',
  '출시준비',
  '비즈니스팀',
  '원스토어 출시 완료, 구글 플레이 콘솔 비공개 테스트 및 정식 출시 준비 중. 유저 경험을 해치는 전면광고 배제 원칙 고수.',
  null,
  now()
),
(
  'web_services',
  '궁디스튜디오 / 프롬프트·AI마스터링',
  '웹서비스',
  '2군',
  '운영·개선',
  '비즈니스팀',
  '이미지·영상·프롬프트·음원 마스터링 웹서비스군. UX 개선 및 수익화(BM) 아이디어 발굴 대상.',
  null,
  now()
),
(
  'salary_app',
  '월급관리 프로그램(월.찍.가)',
  '앱/SW',
  '2군',
  '운영·개선',
  '비즈니스팀',
  '가계부·월급관리 웹앱. 사용성 개선 및 가이드 정리 대상.',
  null,
  now()
)
on conflict (id) do update set
  name = excluded.name,
  category = excluded.category,
  priority = excluded.priority,
  status = excluded.status,
  department = excluded.department,
  core_facts = excluded.core_facts,
  missing_info = excluded.missing_info,
  updated_at = now();
