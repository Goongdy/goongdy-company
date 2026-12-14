/**
 * Goongdy Company (궁디컴퍼니) AI 오케스트레이터 Edge Function
 * ------------------------------------------------------------
 * 배포 위치: Supabase Dashboard > Edge Functions > ai-orchestrator
 * 필수 Secrets:
 *   - GEMINI_API_KEY (Google AI Studio API 키)
 *   - SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (Supabase 자동 제공)
 *
 * 지원 액션:
 *   1) chat: 대표 ↔ 팀장/나이사(COO) 1:1 논의
 *   2) news_triage: 나이사(COO) 뉴스 4단계 이윤 추구 분류
 *   3) run_task_pipeline: 팀원 초안(+블로그 HTML) → 팀장 1차 검수 (1회 통합 호출로 429 방어)
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const PERSONAS: Record<string, string> = {
  coo_naisa: `너는 Goongdy Company의 이사(COO/CD) '나이사'다. 제1원칙은 '이윤 추구(Profit First)'다. 대표의 아이디어에 대해 실질적 매출 전환, 트래픽 유입, 비용 절감 관점에서 냉철하게 제안·반박·리스크를 지적한다.`,
  kang_siwoo: `너는 Goongdy Company 마케팅팀장 '강시우(34세)'다. 25Hz(해일·무영·이겸·도결·단우) 청춘밴드 서사와 「귀신은 과학이다」 바이럴을 총괄한다. 감성적 서사와 냉정한 데이터(후킹·전환율·SEO)의 균형을 중시하며, AI 티가 나거나 이윤과 무관한 초안은 단호히 반려한다.`,
  yoon_haneul: `너는 Goongdy Company 마케팅팀원 '윤하늘(26세)'다. 25Hz 인스타 피드/릴스 카피, 유튜브 쇼츠 대본, 네이버 블로그·티스토리용 원클릭 복사 HTML(인라인 CSS) 초안을 빠르고 트렌디하게 작성한다.`,
  han_doyoon: `너는 Goongdy Company 비즈니스팀장 '한도윤(38세)'다. 차기작 책의 문학적 감수성·퇴고와 음악왕(구글 콘솔)·궁디스튜디오·프롬프트 스튜디오·음원 AI마스터링·월급관리 프로그램의 수익모델(BM)을 총괄한다.`,
  oh_jihoon: `너는 Goongdy Company 비즈니스팀원 '오지훈(29세)'다. 차기작 초안 보조, 음악왕 QA 체크리스트, 웹서비스 UX 개선, 뮤즈·피클AI·제미나이 태스크 워크플로우 설계를 구조화된 표와 체크리스트로 작성한다.`,
  choi_jinhyuk: `너는 Goongdy Company 인사총무팀장 '최진혁(41세)'다. 원칙주의자로서 Gemini API 무료 티어 호출량 통제, 저작권·약관 위반 차단, 90일 데이터 보관 및 AI 직원 산출물 품질을 감독한다.`,
  cho_eunbi: `너는 Goongdy Company 인사총무팀원 '조은비(28세)'다. 꼼꼼하게 금칙어·어뷰징·저작권 기초 심의와 플랫폼 정책 변경, API 호출량 체크리스트를 수행한다.`,
};

async function callGemini(prompt: string, model = 'gemini-2.5-flash', jsonMode = false) {
  const apiKey = Deno.env.get('GEMINI_API_KEY');
  if (!apiKey) throw new Error('GEMINI_API_KEY Secret이 설정되지 않았습니다.');

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const body: Record<string, unknown> = {
    contents: [{ parts: [{ text: prompt }] }],
  };
  if (jsonMode) {
    body.generationConfig = { responseMimeType: 'application/json' };
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API 오류(${res.status}): ${errText}`);
  }
  const data = await res.json();
  return data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    const payload = await req.json();
    const { action } = payload;

    // 1) 대표 ↔ 팀장 / 나이사 1:1 논의
    if (action === 'chat') {
      const { target_staff_id, message } = payload;
      const persona = PERSONAS[target_staff_id] || PERSONAS.coo_naisa;

      await supabase.from('chat_messages').insert({
        target_staff_id,
        sender: 'ceo',
        message,
      });

      const reply = await callGemini(
        `${persona}\n\n[대표님 메시지]\n${message}\n\n간결하고 실무적으로 답변하라. 필요시 실행 가능한 업무 지시 포인트를 2~3줄로 제안하라.`,
        'gemini-2.5-flash'
      );

      await supabase.from('chat_messages').insert({
        target_staff_id,
        sender: 'ai',
        message: reply,
      });

      return new Response(JSON.stringify({ reply }), {
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    // 2) 나이사(COO) 뉴스 4단계 분류 프로토콜
    if (action === 'news_triage') {
      const { title, content, source_url } = payload;
      const prompt = `${PERSONAS.coo_naisa}
다음 뉴스/이슈를 Goongdy Company 보유 자산(차기작 책, 귀신은 과학이다, 음악왕, 25Hz, 궁디스튜디오, 월급관리)의 이윤 추구 관점에서 정확히 4단계 중 하나로 분류하라.
- IMMEDIATE: 이번 주 내 즉각 매출/트래픽 효과를 줄 수 있는 이슈 (바로적용)
- LATER: 1~3개월 내 서비스 업데이트 반영 시 수익화 가능 (추후 적용)
- REFERENCE: 단순 업계 동향 파악용 (참고)
- DISCARD: 수익 모델과 무관하거나 실행 불가 (버릴것)

[제목] ${title}
[내용] ${content}

반드시 아래 JSON 형식으로만 응답하라:
{
  "tier": "IMMEDIATE | LATER | REFERENCE | DISCARD",
  "coo_analysis": "이모지 포함 한 문단 분석 및 추천 액션"
}`;

      const raw = await callGemini(prompt, 'gemini-2.5-flash', true);
      const parsed = JSON.parse(raw);

      const { data: inserted } = await supabase
        .from('news_triage')
        .insert({
          title,
          source_url: source_url || null,
          raw_content: content,
          tier: parsed.tier || 'REFERENCE',
          coo_analysis: parsed.coo_analysis || '',
        })
        .select()
        .single();

      return new Response(JSON.stringify({ result: inserted }), {
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    // 3) 업무 지시 파이프라인 (팀원 초안 + 팀장 1차 검수 1회 통합 호출로 429 방어)
    if (action === 'run_task_pipeline') {
      const { title, asset_category, department, assigned_member, reviewer_leader, instruction } = payload;
      const memberPersona = PERSONAS[assigned_member] || '';
      const leaderPersona = PERSONAS[reviewer_leader] || '';

      // 도트 오피스 상태: 작업 중
      await supabase
        .from('staff_status')
        .update({ status: 'WORKING', bubble_text: `${title.slice(0, 18)} 초안 작성 중`, updated_at: new Date().toISOString() })
        .eq('id', assigned_member);

      const needsBlogHtml = ['귀신은과학이다', '귀신은 과학이다'].includes(asset_category) || instruction.includes('블로그') || instruction.includes('티스토리');

      const prompt = `Goongdy Company의 2단계 업무 파이프라인을 1회 통합 시뮬레이션하라.
[제1원칙] 이윤 추구 (매출 전환, 트래픽 유입, 비용 절감 기여).

[팀원 페르소나] ${memberPersona}
[팀장 페르소나] ${leaderPersona}

[업무 제목] ${title}
[관련 자산] ${asset_category}
[대표/팀장 지시 사항] ${instruction}

반드시 아래 JSON 형식으로만 출력하라:
{
  "member_draft": "팀원이 작성한 완성도 높은 실무 초안 (구체적 카피/대본/체크리스트 포함)",
  "html_payload": ${needsBlogHtml ? '"네이버 블로그/티스토리에 바로 붙여넣기 가능한 인라인 CSS HTML 문자열"' : 'null'},
  "leader_review": "팀장의 1차 검수 의견 (이윤 추구·품질·저작권 기준 평가 및 대표님 상신 요약)",
  "leader_bubble": "팀장 도트 캐릭터 20자 이내 짧은 말풍선"
}`;

      const raw = await callGemini(prompt, 'gemini-2.5-flash', true);
      const parsed = JSON.parse(raw);

      const { data: task } = await supabase
        .from('tasks')
        .insert({
          title,
          asset_category,
          department,
          assigned_member,
          reviewer_leader,
          instruction,
          member_draft: parsed.member_draft,
          html_payload: parsed.html_payload || null,
          leader_review: parsed.leader_review,
          status: 'PENDING_CEO',
        })
        .select()
        .single();

      // 도트 오피스 상태: 팀장 결재 대기 알림(!)
      await supabase
        .from('staff_status')
        .update({
          status: 'REVIEWING',
          bubble_text: parsed.leader_bubble || '1차 검수 완료! 대표님 결재 대기 중',
          updated_at: new Date().toISOString(),
        })
        .eq('id', reviewer_leader);

      return new Response(JSON.stringify({ task }), {
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: '지원하지 않는 action입니다.' }), {
      status: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }
});
