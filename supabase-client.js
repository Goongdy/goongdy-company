/**
 * Goongdy Company (궁디컴퍼니) Supabase 클라이언트 & 데모 폴백 레이어
 * - Supabase 키가 입력되면 실제 DB + Realtime + Edge Functions와 연동됩니다.
 * - 키가 아직 비어있으면 자동으로 '미리보기(Demo) 모드'로 동작해 즉시 UI와 도트 오피스를 테스트할 수 있습니다.
 */

import { CONFIG, isSupabaseConfigured } from './config.js';

let supabaseInstance = null;

export async function getSupabase() {
  if (!isSupabaseConfigured()) return null;
  if (supabaseInstance) return supabaseInstance;

  const { createClient } = await import(
    'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm'
  );
  supabaseInstance = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
  return supabaseInstance;
}

/**
 * 데모 모드(Supabase 연결 전 UI 테스트용) 초기 데이터
 */
export const DEMO_DATA = {
  staff: [
    { id: 'kang_siwoo', name: '강시우', age: 34, department: '마케팅팀', position_title: '마케팅팀장', role: 'leader', engine: 'Gemini Pro', status: 'WORKING', bubble_text: '25Hz 서사·전환율 기획안 검수 대기 중', pos_x: 110, pos_y: 355 },
    { id: 'yoon_haneul', name: '윤하늘', age: 26, department: '마케팅팀', position_title: '마케팅팀원', role: 'member', engine: 'Gemini Flash', status: 'WORKING', bubble_text: '귀신은 과학이다 티스토리 HTML 초안 작업 중', pos_x: 210, pos_y: 355 },
    { id: 'han_doyoon', name: '한도윤', age: 38, department: '비즈니스팀', position_title: '비즈니스팀장', role: 'leader', engine: 'Gemini Pro', status: 'REVIEWING', bubble_text: '음악왕 수익화 구조 1차 검수 완료!', pos_x: 410, pos_y: 355 },
    { id: 'oh_jihoon', name: '오지훈', age: 29, department: '비즈니스팀', position_title: '비즈니스팀원', role: 'member', engine: 'Gemini Flash', status: 'WORKING', bubble_text: '구글 콘솔 해외 피드백 QA 정리 중', pos_x: 510, pos_y: 355 },
    { id: 'choi_jinhyuk', name: '최진혁', age: 41, department: '인사총무팀', position_title: '인사총무팀장', role: 'leader', engine: 'Gemini Pro', status: 'WORKING', bubble_text: 'Gemini API 무료 한도 정상(18% 사용)', pos_x: 700, pos_y: 355 },
    { id: 'cho_eunbi', name: '조은비', age: 28, department: '인사총무팀', position_title: '인사총무팀원', role: 'member', engine: 'Gemini Flash', status: 'IDLE', bubble_text: '금칙어 심의 완료! 잠시 커피 타임', pos_x: 800, pos_y: 355 },
    { id: 'yoo_sungmin', name: '유성민', age: 31, department: '야간당직', position_title: '야간 당직 관제관', role: 'night_watch', engine: '피클AI', status: 'OFF_DUTY', bubble_text: '18:00 야간 당직 및 해외 피드백 관제 대기', pos_x: 750, pos_y: 445 },
    { id: 'lee_chulsoo', name: '이철수', age: 52, department: '보안/로비', position_title: '보안 경비반장', role: 'security', engine: 'Gemini Flash', status: 'WORKING', bubble_text: '충성! Goongdy Company 블랙박스 감시 중', pos_x: 460, pos_y: 520 },
  ],
  tasks: [
    {
      id: 'demo-task-1',
      title: '[25Hz] 청춘밴드 멤버 소개 릴스 대본 및 인스타 게시안',
      asset_category: '25Hz',
      department: '마케팅팀',
      assigned_member: 'yoon_haneul',
      reviewer_leader: 'kang_siwoo',
      instruction: '아침 브리핑 해외 #KIndieBand 상승세 반영, 해일·무영·이겸·도결·단우 5인 캐릭터 릴스 대본 및 인스타 캡션 작성',
      member_draft: '🎬 [25Hz 릴스 30초 대본]\n- 0~3초(후킹): "새벽 2시 합주실, 다섯 청춘의 주파수가 25Hz에 맞춰지는 순간."\n- 4~18초: 해일(보컬/기타) → 무영(리드기타) → 이겸(베이스) → 도결(키보드) → 단우(드럼) 컷 전환 + 영문 1줄 자막 병기.\n- 19~30초: 신곡 티저 사운드 + "당신의 청춘은 몇 Hz인가요? / What frequency is your youth?"\n\n📝 [인스타 캡션]\n새벽 공기를 가르는 다섯 개의 진동, 25Hz.\n오늘도 합주실 불은 꺼지지 않습니다. 🎸✨\n#25Hz #청춘밴드 #KIndieBand #YouthBand #GoongdyCompany',
      html_payload: null,
      leader_review: '[강시우 팀장 1차 검수 통과]\n- 3초 후킹 문구가 명확하고 해외 팬덤 유입용 영문 자막 병기 전략이 우수함.\n- 대표님 최종 승인 시 Meta Graph API를 통해 25Hz 프로페셔널 계정에 즉시 예약/게시 가능합니다.',
      status: 'PENDING_CEO',
      created_at: new Date().toISOString(),
    },
    {
      id: 'demo-task-2',
      title: '[귀신은 과학이다] 티스토리·네이버 블로그 SEO 포스팅 (HTML 완성본)',
      asset_category: '귀신은 과학이다',
      department: '마케팅팀',
      assigned_member: 'yoon_haneul',
      reviewer_leader: 'kang_siwoo',
      instruction: '가위눌림과 초저주파(18~25Hz)의 과학적 상관관계를 주제로 도서 구매 전환 유도 블로그 HTML 작성',
      member_draft: '초저주파가 인간에게 공포감과 시각적 착시를 일으키는 과학적 원리를 풀어내며 「귀신은 과학이다」 도서 구매 링크로 자연스럽게 연결하는 SEO 포스팅 초안입니다.',
      html_payload: `<div style="font-family:'Pretendard',sans-serif;line-height:1.85;color:#1e293b;max-width:740px;margin:0 auto;">
  <h2 style="font-size:24px;border-left:5px solid #6366f1;padding-left:14px;color:#0f172a;">귀신을 봤다는 사람들의 착각, 사실은 '초저주파' 때문일까?</h2>
  <p style="margin-top:16px;">밤늦게 혼자 방에 있을 때 이유 없이 등골이 서늘해지거나, 시야 끝에서 무언가 스쳐 지나가는 기분을 느껴본 적이 있으신가요? 많은 사람들이 이를 초자연적 현상으로 여기지만, 물리학과 뇌과학은 전혀 다른 답을 내놓습니다.</p>
  <blockquote style="background:#f8fafc;border-left:4px solid #94a3b8;padding:14px 18px;margin:20px 0;color:#334155;">💡 <strong>핵심 포인트:</strong> 인간이 귀로 듣지 못하는 18~20Hz 대역의 초저주파는 안구의 공명 주파수와 일치해, 실제로 없는 그림자를 본 듯한 착시를 유발합니다.</blockquote>
  <h3 style="font-size:19px;margin-top:26px;color:#1e293b;">공포를 과학으로 해부하다, 《귀신은 과학이다》</h3>
  <p>우리가 두려워하는 수많은 괴담 속에는 놀라울 정도로 정교한 뇌의 착각과 물리 법칙이 숨어 있습니다. <strong>《귀신은 과학이다》</strong>에서는 가위눌림, 흉가의 소름, 심령 사진의 비밀까지 과학적 근거로 흥미롭게 풀어냅니다.</p>
  <div style="background:#eef2ff;border-radius:10px;padding:18px;margin-top:24px;text-align:center;">
    <p style="margin:0;font-weight:700;color:#3730a3;">📚 미스터리와 과학의 완벽한 만남 — 《귀신은 과학이다》 지금 만나보세요!</p>
  </div>
</div>`,
      leader_review: '[강시우 팀장 1차 검수 통과]\n- 호기심 유발형 도입부와 도서 전환 CTA가 자연스럽고 금칙어 위반 없음.\n- 대표님 승인 후 [HTML 원클릭 복사]로 티스토리/블로그에 바로 붙여넣기 하시면 됩니다.',
      status: 'PENDING_CEO',
      created_at: new Date().toISOString(),
    },
  ],
  securityLogs: [
    {
      id: 'sec-1',
      event_type: 'LOGIN_SUCCESS',
      visitor_name: '대표 (CEO)',
      ip_info: '회사 PC 브라우저',
      guard_comment: '충성! 대표님 출근 확인되었습니다. 오늘도 Goongdy Company 정상 가동 중입니다.',
      created_at: new Date().toISOString(),
    },
  ],
  guestPasses: [
    { id: 'gp-1', guest_name: '테스트 손님', invite_code: 'GOONGDY-VIP', is_active: true },
  ],
  newsTriage: [
    {
      id: 'nt-1',
      title: '인스타그램 릴스 3초 이탈률 알고리즘 개편',
      tier: 'IMMEDIATE',
      coo_analysis: '[나이사 COO 분석] 🟢 바로적용 — 25Hz 릴스 초반 3초 후킹 자막 및 사운드 임팩트 강화 시 즉시 도달률 상승 기대.',
      created_at: new Date().toISOString(),
    },
  ],
  companyAssets: [
    {
      id: 'ghost_is_science',
      name: '귀신은 과학이다',
      category: '출판',
      priority: '1군',
      status: '판매중(기출간)',
      department: '마케팅팀',
      urls: [],
      core_facts: '기출간 완료. 종이책(부크크) 및 전자책(유페이퍼) 출간, ISBN 발급 완료. 교보문고, 예스24, 알라딘, 영풍문고, 쿠팡, 네이버 도서 등 주요 서점 유통 중.',
      missing_info: '홍보 글에 삽입할 대표 판매처 직링크 URL 1~2개 미등록',
    },
    {
      id: 'next_book',
      name: '불을 끄기 위해 불을 켠다 (차기작)',
      category: '출판',
      priority: '1군',
      status: '집필중',
      department: '비즈니스팀',
      urls: [],
      core_facts: '철학 에세이 차기작. 1장 및 마지막 장 구조와 전체 흐름 트리 기획 완료.',
      missing_info: '비즈니스팀이 집필에 참고할 전체 목차 및 흐름 트리 전문 미등록',
    },
    {
      id: 'band_25hz',
      name: '25Hz (청춘밴드)',
      category: '음악/SNS',
      priority: '1군',
      status: '제작중(미발매)',
      department: '마케팅팀',
      urls: [],
      core_facts: 'AI 청춘밴드 프로젝트. 멤버 5인: 해일, 무영, 이겸, 도결, 단우. 남양주 합숙소 콘셉트, 국내 및 글로벌/일본 팬덤 타겟. 현재 Suno AI로 음원 제작 중이며 미발매 상태.',
      missing_info: '멤버별 상세 프로필(포지션/성격/외형), 타이틀곡 제목 및 가사, 개설 예정 인스타그램 계정명 미등록',
    },
    {
      id: 'music_king',
      name: '음악왕',
      category: '앱/SW',
      priority: '1군',
      status: '테스트중',
      department: '비즈니스팀',
      urls: [],
      core_facts: '원스토어 출시 완료. 현재 구글 플레이 콘솔 비공개 테스트 및 정식 출시 준비 중. 전면광고 배제 원칙 고수.',
      missing_info: '원스토어 다운로드 링크, 현재 구글 콘솔 테스터 피드백 원문 미등록',
    },
    {
      id: 'web_services',
      name: '궁디스튜디오 / 프롬프트 스튜디오 / 음원 AI마스터링',
      category: '웹서비스',
      priority: '2군',
      status: '운영/개발중',
      department: '비즈니스팀',
      urls: [],
      core_facts: '이미지/영상/유튜브 도구(궁디스튜디오), 프롬프트 패키지, 음원 마스터링 서비스.',
      missing_info: '각 웹서비스별 실제 접속 URL 및 현재 유료/무료 정책 미등록',
    },
    {
      id: 'salary_app',
      name: '월급관리 (월.찍.가)',
      category: '앱/SW',
      priority: '2군',
      status: '운영중',
      department: '비즈니스팀',
      urls: [],
      core_facts: '월급관리 프로그램. 사용자 가이드 제작 및 기능 개선 아이디어 제안 대상.',
      missing_info: '실제 배포 링크 및 주요 기능 목록 미등록',
    },
  ],
};
