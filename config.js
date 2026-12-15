/**
 * Goongdy Company (궁디컴퍼니) 2.0 환경 설정 파일
 * - 단일 클라우드 백엔드: Google Apps Script Web App API
 */

export const CONFIG = {
  COMPANY_NAME: 'Goongdy Company',
  VERSION: '2.0',
  API_URL:
    'https://script.google.com/macros/s/AKfycbywu6SCWmaAAJlC1aJQZmBpTuJHr-0l-I-HP1B9KzJxNaK4wXWII2J-9TztygBsySQ6ww/exec',
  POLL_INTERVAL_MS: 5000,
};

/**
 * 4개 부서 (총 8명) 고정 조직도
 */
export const ORG_DEPARTMENTS = [
  {
    id: '도서팀',
    roomId: 'book',
    icon: '📚',
    accent: '#f59e0b',
    desc: '『불을 끄기 위해 불을 켠다』 집필, 「귀신은 과학이다」 SEO 마케팅·출판',
    leader: { id: 'han_doyoon', name: '한도윤', role: '팀장' },
    member: { id: 'oh_jihoon', name: '오지훈', role: '팀원' },
  },
  {
    id: '음악팀',
    roomId: 'music',
    icon: '🎸',
    accent: '#ec4899',
    desc: '가상 밴드 25Hz 세계관·가사·Suno 프롬프트, 일본·글로벌 바이럴',
    leader: { id: 'kang_siwoo', name: '강시우', role: '팀장' },
    member: { id: 'yoon_haneul', name: '윤하늘', role: '팀원' },
  },
  {
    id: '어플팀',
    roomId: 'app',
    icon: '📱',
    accent: '#3b82f6',
    desc: '음악왕(MUSICKING), 궁디 스튜디오, ASMR 랩스, Potalpage 기획·수익화',
    leader: { id: 'seo_jinwoo', name: '서진우', role: '팀장' },
    member: { id: 'cha_yujin', name: '차유진', role: '팀원' },
  },
  {
    id: '총무팀',
    roomId: 'ga',
    icon: '🛡️',
    accent: '#10b981',
    desc: '저작권·AI 기본법·스토어 심사 리스크 Red-Team 감사, 토큰·비용 및 룰북 관리',
    leader: { id: 'choi_jinhyuk', name: '최진혁', role: '팀장' },
    member: { id: 'cho_eunbi', name: '조은비', role: '팀원' },
  },
];
