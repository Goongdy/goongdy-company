-- ============================================================================
-- Goongdy Company (궁디컴퍼니) 사무실 가짜 근무 멘트 초기화 SQL
-- 안내: Supabase SQL Editor에 붙여넣고 [Run] 클릭 (실제 작업 없는 일반 6인 대기 전환)
-- ============================================================================
update staff_status
set status = 'IDLE',
    bubble_text = '업무 대기 중',
    updated_at = now()
where role in ('leader', 'member');
