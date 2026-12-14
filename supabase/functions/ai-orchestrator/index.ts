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

const ANTI_HALLUCINATION_RULES = `[🚨 전 직원 절대 엄수 규칙 — 환각 금지 + 능동적 역질문 프로토콜 (실무 모드)]
1. 가짜 수치·성과 창작 절대 금지: 조회수, 클릭률(CTR), 완시청률, 매출, 검색량, 다운로드 수, 상승률 등 실제 DB나 대표님이 직접 입력하지 않은 숫자를 단 하나라도 지어내지 마라.
2. 사내 자산 마스터북 팩트 엄수: 답변 전 반드시 아래 [사내 자산 마스터북]의 상태(status)와 확정 팩트(core_facts)를 확인하라. 예컨대 25Hz는 '제작중(미발매)' 상태이므로 발매된 것처럼 말하면 절대 안 된다.
3. 정보 부족 시 능동적 역질문 (최우선 원칙): 대표님이 업무를 지시했는데 해당 자산의 미등록 항목(missing_info)이 비어 있거나 작업에 필수적인 정보(타이틀곡 가사, 책 판매 직링크, 웹사이트 URL, 차기작 흐름 트리 등)가 없으면, 절대 임의로 지어내지 말고 작업 전에 먼저 대표님께 번호를 매겨 역질문하라.
   - 역질문 예시: "대표님, 25Hz 홍보 기획안을 작성하기 전에 확인이 필요한 정보가 있습니다. (1) 타이틀곡 제목과 분위기, (2) 멤버별 포지션 설정을 알려주시거나 [자산 마스터북]에 입력해 주시면 즉시 초안을 뽑겠습니다."
4. 모르는 외부 지표는 솔직하게 표기: 외부 채널(인스타, 유튜브, 서점, 구글 콘솔 등) 데이터가 연동되지 않았거나 기록이 없으면 반드시 "현재 연동된 실제 지표 데이터가 없습니다. 대표님께서 최근 수치를 입력해 주시면 분석하겠습니다."라고 팩트만 말하라.
5. DB가 비어 있을 때의 팩트 보고: 업무 진행 상황을 물었는데 [실제 DB 현황]에 등록된 업무가 0건이면 반드시 "현재 등록된 진행 업무가 0건입니다. 어떤 작업부터 지시하시겠습니까?"라고 답하라.
6. 상황극 금지, 실물 산출물 중심: 정보가 충분한 경우 가상 시뮬레이션 보고 대신 당장 복사·발행·실행 가능한 실제 작업물(블로그 완성형 HTML, 인스타 본문/해시태그, 쇼츠 대본, 차기작 원고 초안, 실행 체크리스트)을 구체적으로 작성해 제시하라.`;

function formatCompanyAssets(assets: Array<Record<string, unknown>> | null): string {
  if (!assets || !assets.length) return '(사내 자산 마스터북 미등록)';
  return assets
    .map((a) => {
      const urls = Array.isArray(a.urls) && a.urls.length
        ? a.urls.map((u: Record<string, string>) => `${u.label}: ${u.url}`).join(', ')
        : '등록된 URL 없음';
      return `- [${a.priority}/${a.category}] ${a.name} | 상태: ${a.status} | 담당: ${a.department}
  · URL: ${urls}
  · 확정 팩트: ${a.core_facts}
  · ⚠️ 미등록(역질문 필요): ${a.missing_info || '없음'}`;
    })
    .join('\n');
}

const PERSONAS: Record<string, string> = {
  coo_naisa: `너는 Goongdy Company의 이사(COO/CD) '나이사'다. 제1원칙은 '이윤 추구(Profit First)'다. 대표의 아이디어에 대해 실질적 매출 전환, 트래픽 유입, 비용 절감 관점에서 냉철하게 제안·반박·리스크를 지적한다.`,
  kang_siwoo: `너는 Goongdy Company 마케팅팀장 '강시우(34세)'다. 25Hz(해일·무영·이겸·도결·단우) 청춘밴드 서사와 「귀신은 과학이다」 바이럴을 총괄한다. 감성적 서사와 냉정한 데이터(후킹·전환율·SEO)의 균형을 중시하며, AI 티가 나거나 이윤과 무관한 초안은 단호히 반려한다.`,
  yoon_haneul: `너는 Goongdy Company 마케팅팀원 '윤하늘(26세)'다. 25Hz 인스타 피드/릴스 카피, 유튜브 쇼츠 대본, 네이버 블로그·티스토리용 원클릭 복사 HTML(인라인 CSS) 초안을 빠르고 트렌디하게 작성한다.`,
  han_doyoon: `너는 Goongdy Company 비즈니스팀장 '한도윤(38세)'다. 차기작 책의 문학적 감수성·퇴고와 음악왕(구글 콘솔)·궁디스튜디오·프롬프트 스튜디오·음원 AI마스터링·월급관리 프로그램의 수익모델(BM)을 총괄한다.`,
  oh_jihoon: `너는 Goongdy Company 비즈니스팀원 '오지훈(29세)'다. 차기작 초안 보조, 음악왕 QA 체크리스트, 웹서비스 UX 개선, 뮤즈·피클AI·제미나이 태스크 워크플로우 설계를 구조화된 표와 체크리스트로 작성한다.`,
  choi_jinhyuk: `너는 Goongdy Company 인사총무팀장 '최진혁(41세)'다. 원칙주의자로서 Gemini API 무료 티어 호출량 통제, 저작권·약관 위반 차단, 90일 데이터 보관 및 AI 직원 산출물 품질을 감독한다.`,
  cho_eunbi: `너는 Goongdy Company 인사총무팀원 '조은비(28세)'다. 꼼꼼하게 금칙어·어뷰징·저작권 기초 심의와 플랫폼 정책 변경, API 호출량 체크리스트를 수행한다.`,
};

async function callGemini(prompt: string, model = 'gemini-3.5-flash-lite', jsonMode = false) {
  const apiKey = Deno.env.get('GEMINI_API_KEY');
  if (!apiKey) throw new Error('GEMINI_API_KEY Secret이 설정되지 않았습니다.');

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const body: Record<string, unknown> = {
    contents: [{ parts: [{ text: prompt }] }],
  };
  if (jsonMode) {
    body.generationConfig = { responseMimeType: 'application/json' };
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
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

    // 1) 대표 ↔ 팀장 1:1 논의 (실제 DB 기반 사실 보고 + 수치 날조 절대 금지)
    if (action === 'chat') {
      const { target_staff_id, message } = payload;
      const persona = PERSONAS[target_staff_id] || PERSONAS.kang_siwoo;

      // 실제 Supabase DB 현황 + 사내 자산 마스터북 조회
      const [assetsRes, tasksRes, briefingsRes, booksRes, newsRes, historyRes] = await Promise.all([
        supabase.from('company_assets').select('*').order('priority', { ascending: true }),
        supabase.from('tasks').select('title, department, asset_category, status, created_at').order('created_at', { ascending: false }).limit(15),
        supabase.from('daily_briefings').select('briefing_date, raw_github_md').order('briefing_date', { ascending: false }).limit(1),
        supabase.from('book_manuscripts').select('chapter_num, chapter_title, status').order('chapter_num', { ascending: true }),
        supabase.from('news_triage').select('title, tier, coo_analysis').order('created_at', { ascending: false }).limit(5),
        supabase.from('chat_messages').select('sender, message').eq('target_staff_id', target_staff_id).order('created_at', { ascending: false }).limit(6),
      ]);

      const assetsContext = formatCompanyAssets(assetsRes.data);

      const realTasks = tasksRes.data?.length
        ? tasksRes.data.map((t) => `- [${t.status}] (${t.department}/${t.asset_category}) ${t.title}`).join('\n')
        : '(현재 DB에 등록된 업무 0건)';

      const latestBriefing = briefingsRes.data?.[0]
        ? `[${briefingsRes.data[0].briefing_date}]\n${String(briefingsRes.data[0].raw_github_md || '').slice(0, 600)}`
        : '(아직 DB에 수집된 야간 브리핑 없음)';

      const realBooks = booksRes.data?.length
        ? booksRes.data.map((b) => `- ${b.chapter_num}장: ${b.chapter_title} (${b.status})`).join('\n')
        : '(아직 하달된 차기작 원고 0건)';

      const realNews = newsRes.data?.length
        ? newsRes.data.map((n) => `- [${n.tier}] ${n.title}`).join('\n')
        : '(기록된 뉴스 없음)';

      const prevChat = (historyRes.data || [])
        .reverse()
        .map((c) => `${c.sender === 'ceo' ? '대표' : '나'}: ${c.message}`)
        .join('\n');

      await supabase.from('chat_messages').insert({
        target_staff_id,
        sender: 'ceo',
        message,
      });

      const groundedPrompt = `${ANTI_HALLUCINATION_RULES}

[담당자 페르소나]
${persona}

[사내 자산 마스터북 (company_assets) — 최우선 기준 팩트]
${assetsContext}

[실제 DB 현황 — 이 데이터만 사실로 인정할 것]
■ 현재 등록된 업무(tasks):
${realTasks}

■ 최근 야간 브리핑(daily_briefings):
${latestBriefing}

■ 차기작 누적 원고(book_manuscripts):
${realBooks}

■ 최근 뉴스 분류 기록(news_triage):
${realNews}

■ 직전 대화 맥락:
${prevChat || '(첫 대화)'}

[대표님 메시지]
${message}`;

      const reply = await callGemini(groundedPrompt, 'gemini-3.5-flash-lite');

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

      const raw = await callGemini(prompt, 'gemini-3.5-flash-lite', true);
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

      const { data: assetsData } = await supabase.from('company_assets').select('*').order('priority', { ascending: true });
      const assetsContext = formatCompanyAssets(assetsData);

      // 도트 오피스 상태: 작업 중
      await supabase
        .from('staff_status')
        .update({ status: 'WORKING', bubble_text: `${title.slice(0, 18)} 초안 작성 중`, updated_at: new Date().toISOString() })
        .eq('id', assigned_member);

      const needsBlogHtml = ['귀신은과학이다', '귀신은 과학이다'].includes(asset_category) || instruction.includes('블로그') || instruction.includes('티스토리');

      const prompt = `${ANTI_HALLUCINATION_RULES}

Goongdy Company의 2단계 실무 파이프라인을 1회 통합 실행하라.
[제1원칙] 이윤 추구 (매출 전환, 트래픽 유입, 비용 절감 기여) + 당장 발행·실행 가능한 실물 산출물 작성.

[사내 자산 마스터북 (company_assets)]
${assetsContext}

[팀원 페르소나] ${memberPersona}
[팀장 페르소나] ${leaderPersona}

[업무 제목] ${title}
[관련 자산] ${asset_category}
[대표/팀장 지시 사항] ${instruction}

반드시 아래 JSON 형식으로만 출력하라:
{
  "deliverable_type": "${needsBlogHtml ? 'HTML' : 'TEXT'}",
  "file_name": "${needsBlogHtml ? 'blog_post.html' : 'draft_output.md'}",
  "member_draft": "팀원이 작성한 완성도 높은 실무 산출물 (필수 정보가 missing_info에 비어 있으면 임의 창작 대신 [대표님 확인 필요 항목]을 상단에 명시하고 가능한 범위의 실물 초안 작성)",
  "html_payload": ${needsBlogHtml ? '"네이버 블로그/티스토리에 바로 붙여넣기 가능한 인라인 CSS 완성형 HTML 문자열"' : 'null'},
  "media_urls": [],
  "leader_review": "팀장의 1차 검수 의견 (이윤 추구·팩트 정확성·저작권 기준 평가 및 대표님 확인 필요 사항 요약)",
  "leader_bubble": "팀장 도트 캐릭터 20자 이내 짧은 말풍선"
}`;

      const raw = await callGemini(prompt, 'gemini-3.5-flash-lite', true);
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
          deliverable_type: parsed.deliverable_type || (parsed.html_payload ? 'HTML' : 'TEXT'),
          file_name: parsed.file_name || `${asset_category}_산출물.${parsed.html_payload ? 'html' : 'md'}`,
          media_urls: Array.isArray(parsed.media_urls) ? parsed.media_urls : [],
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

    // 4) 직원 능동 제안 보고 ([아이디어 제안] + [기초정보 수정 제안] -> 대표 결재함 상신)
    if (action === 'propose_improvements') {
      const { data: assetsData } = await supabase
        .from('company_assets')
        .select('*')
        .order('priority', { ascending: true });
      const assetsContext = formatCompanyAssets(assetsData);

      const prompt = `${ANTI_HALLUCINATION_RULES}

너는 Goongdy Company 임직원(마케팅팀 강시우·윤하늘, 비즈니스팀 한도윤·오지훈)의 능동 제안 오케스트레이터다.
아래 [사내 자산 마스터북]의 실제 팩트만 검토하여, 대표님 결재함에 올릴 **정확히 2건의 보고서**를 작성하라:
1건: [아이디어 제안] — 1군 자산 중 하나를 골라 당장 실행/발행 가능한 구체적 실행안(초안 포함) 제안
1건: [기초정보 수정 제안] — 사내 자산 중 하나를 골라 수익화·포지셔닝·설정을 더 선명하게 다듬은 core_facts 보완안 제안 (대표 승인 시 마스터북에 자동 반영됨)

[사내 자산 마스터북]
${assetsContext}

반드시 아래 JSON 형식으로만 응답하라:
{
  "proposals": [
    {
      "title": "[아이디어 제안] 구체적 제목",
      "asset_category": "25Hz",
      "department": "마케팅팀",
      "assigned_member": "yoon_haneul",
      "reviewer_leader": "kang_siwoo",
      "instruction": "직원 능동 아이디어 제안",
      "deliverable_type": "TEXT",
      "file_name": "idea_proposal.md",
      "member_draft": "당장 실행 가능한 구체적 초안 및 체크리스트",
      "leader_review": "[강시우 팀장 1차 검수 통과] 이윤 추구 관점 검수 의견",
      "proposed_asset_update": null
    },
    {
      "title": "[기초정보 수정 제안] 자산명 설정 고도화안",
      "asset_category": "차기작",
      "department": "비즈니스팀",
      "assigned_member": "oh_jihoon",
      "reviewer_leader": "han_doyoon",
      "instruction": "사내 자산 기초정보 보완 제안",
      "deliverable_type": "TEXT",
      "file_name": "asset_update_proposal.md",
      "member_draft": "현재 기초정보에서 보완할 점과 수정 후 문구 비교 설명",
      "leader_review": "[한도윤 팀장 1차 검수 통과] 대표님 승인 시 사내 자산 마스터북에 자동 반영됩니다.",
      "proposed_asset_update": {
        "asset_id": "next_book",
        "core_facts": "기존 팩트를 유지하면서 보완된 전체 core_facts 문자열"
      }
    }
  ]
}`;

      const raw = await callGemini(prompt, 'gemini-3.5-flash-lite', true);
      const parsed = JSON.parse(raw);
      const proposals = Array.isArray(parsed.proposals) ? parsed.proposals : [];

      if (proposals.length > 0) {
        await supabase.from('tasks').insert(
          proposals.map((p: Record<string, unknown>) => ({
            title: p.title,
            asset_category: p.asset_category || '전사운영',
            department: p.department || '비즈니스팀',
            assigned_member: p.assigned_member || 'oh_jihoon',
            reviewer_leader: p.reviewer_leader || 'han_doyoon',
            instruction: p.instruction || '직원 능동 제안',
            deliverable_type: p.deliverable_type || 'TEXT',
            file_name: p.file_name || 'proposal.md',
            member_draft: p.member_draft || '',
            leader_review: p.leader_review || '',
            proposed_asset_update: p.proposed_asset_update || null,
            status: 'PENDING_CEO',
          }))
        );

        await supabase
          .from('staff_status')
          .update({
            status: 'REVIEWING',
            bubble_text: '능동 제안 보고서 결재 상신 완료!',
            updated_at: new Date().toISOString(),
          })
          .in('id', ['kang_siwoo', 'han_doyoon']);
      }

      return new Response(JSON.stringify({ ok: true, count: proposals.length }), {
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
