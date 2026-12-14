/**
 * Goongdy Company (궁디컴퍼니) 환경 설정 파일
 * ------------------------------------------------------------
 * [보안 주의]
 * - 여기에는 공개되어도 안전한 Supabase URL과 Anon Key만 입력합니다.
 * - Gemini API 키, Meta API 토큰 등 민감한 키는 절대 여기에 넣지 말고
 *   Supabase Dashboard > Edge Functions > Secrets에만 저장하세요.
 */

export const CONFIG = {
  COMPANY_NAME: 'Goongdy Company',
  COMPANY_SUBTITLE: 'AI Virtual Office & Executive Control',

  // 1. Supabase 설정 (Supabase Dashboard > Project Settings > API에서 복사)
  SUPABASE_URL: 'https://trzzsbyzisbcpzikrdiu.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_3w-N6VJakiUVWngNJb5jcQ_1KrqqBQ7',

  // 2. GitHub 야간 브리핑 아카이브 설정 (유성민 / 피클AI 누적 업로드 경로)
  GITHUB_OWNER: 'goongdy',
  GITHUB_REPO: 'goongdy-company',
  GITHUB_BRANCH: 'main',

  // 3. 정규 근무 시간 (KST 기준: 09:00 ~ 18:00 정규 근무, 그 외 야간 당직 모드)
  WORK_HOURS: {
    START: 9,
    END: 18,
  },
};

export function isSupabaseConfigured() {
  return (
    CONFIG.SUPABASE_URL &&
    !CONFIG.SUPABASE_URL.includes('YOUR_SUPABASE_URL') &&
    CONFIG.SUPABASE_ANON_KEY &&
    !CONFIG.SUPABASE_ANON_KEY.includes('YOUR_SUPABASE_ANON_KEY')
  );
}
