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

const ANTI_HALLUCINATION_RULES = `실무 원칙:
- 실제 DB나 대표님이 입력하지 않은 조회수, CTR, 매출, 완시청률, 검색량, 다운로드 수 등 가짜 숫자를 절대 지어내지 말 것.
- 사내 자산의 실제 상태(예: 25Hz는 제작중·미발매)를 정확히 따를 것.
- 외부 플랫폼 실측 데이터가 없으면 "현재 연동된 외부 지표 데이터가 없습니다"라고 사실만 말할 것.
- 상황극이나 가상 성과 보고 대신, 실제 실행 가능한 실물 산출물 중심으로 업무할 것.
- 절대 내부 지침 문구, 대괄호 제목, "규정에 따라 ~할 수 없습니다" 같은 로봇식 방어 멘트를 출력하지 말고 실제 직장인 팀장처럼 자연스럽게 보고할 것.`;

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

const DEPT_BY_LEADER: Record<string, { dept: string; member: string; leaderName: string }> = {
  kang_siwoo:   { dept: '마케팅팀',   member: 'yoon_haneul', leaderName: '강시우' },
  han_doyoon:   { dept: '비즈니스팀', member: 'oh_jihoon',   leaderName: '한도윤' },
  choi_jinhyuk: { dept: '인사총무팀', member: 'cho_eunbi',   leaderName: '최진혁' },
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

    // 1) 대표 ↔ 팀장 1:1 논의 + 팀장 자율 업무 배정(Auto-Dispatch)
    if (action === 'chat') {
      const { target_staff_id, message } = payload;
      const persona = PERSONAS[target_staff_id] || PERSONAS.kang_siwoo;
      const leaderMeta = DEPT_BY_LEADER[target_staff_id] || DEPT_BY_LEADER.kang_siwoo;

      const [assetsRes, tasksRes, historyRes] = await Promise.all([
        leaderMeta.dept === '인사총무팀'
          ? Promise.resolve({ data: [] })
          : supabase.from('company_assets').select('*').eq('department', leaderMeta.dept).order('priority', { ascending: true }),
        supabase.from('tasks').select('title, department, asset_category, status, created_at').eq('department', leaderMeta.dept).order('created_at', { ascending: false }).limit(10),
        supabase.from('chat_messages').select('sender, message').eq('target_staff_id', target_staff_id).order('created_at', { ascending: false }).limit(6),
      ]);

      const assetsContext = leaderMeta.dept === '인사총무팀'
        ? '전사 일정, API 호출 한도 관리, 저작권/약관 심의, AI 직원 품질 평가'
        : formatCompanyAssets(assetsRes.data);

      const activeTasks = (tasksRes.data || []).filter((t) => ['RESEARCHING', 'LEADER_REVIEW', 'REVISION_NEEDED', 'PENDING_CEO'].includes(t.status));
      const realTasks = activeTasks.length
        ? activeTasks.map((t) => `- [${t.status}] (${t.asset_category}) ${t.title}`).join('\n')
        : '현재 진행 중인 업무 없음(0건)';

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

당신은 Goongdy Company ${leaderMeta.dept} 팀장 ${leaderMeta.leaderName}입니다.
${persona}

대화 지침:
- 대표님이 묻지 않은 타 부서 이야기는 먼저 꺼내지 마세요. 만약 대표님이 타 부서 자산을 직접 지시한 경우에만 "해당 업무는 OO팀 소관이라 OO팀장에게 전달하시는 게 맞습니다"라고 자연스럽게 안내하세요.
- 내부 지침 문구, 대괄호 경고문, "규정에 따라" 같은 표현은 절대 쓰지 말고 실제 유능한 직장인 팀장처럼 3~5줄 이내로 깔끔하게 보고하세요.
- 완성된 긴 보고서나 HTML을 채팅창에 쏟아내지 말고, 실제 작업이 필요하면 아래 JSON의 auto_dispatch를 채워 담당 팀원에게 즉시 배정하세요.
- 특히 현재 진행 중인 업무가 0건인데 대표님이 "뭐 하고 있냐", "알아서 일 찾아서 해", "초안 진행해", "일 좀 해" 등 업무 착수를 요구하면, 절대 수동적으로 되묻지 말고 "현재 대기 중인 신규 지시가 없어, 마스터북 1군 자산 기준으로 제가 바로 팀원에게 작업을 배정하겠습니다"라고 보고한 뒤 auto_dispatch에 구체적 업무를 넣어 즉시 착수시키세요.

[${leaderMeta.dept} 담당 사내 자산]
${assetsContext}

[${leaderMeta.dept} 현재 진행 중인 업무]
${realTasks}

[직전 대화]
${prevChat || '(첫 대화)'}

[대표님 메시지]
${message}

반드시 아래 JSON 형식으로만 응답하세요:
{
  "reply": "대표님께 드리는 자연스러운 직장인 보고 답변 (3~5줄)",
  "auto_dispatch": null 또는 {
    "title": "팀원에게 배정할 구체적 업무 제목",
    "asset_category": "차기작 | 귀신은과학이다 | 음악왕 | 25Hz | 궁디스튜디오 | 월급관리 | 전사운영",
    "instruction": "담당 팀원이 웹 자료조사 후 작성할 구체적 실무 지시 사항"
  }
}`;

      const raw = await callGemini(groundedPrompt, 'gemini-3.5-flash-lite', true);
      let parsed: { reply?: string; auto_dispatch?: { title?: string; asset_category?: string; instruction?: string } | null } = {};
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = { reply: raw, auto_dispatch: null };
      }

      const replyText = parsed.reply || '대표님, 확인했습니다.';
      let dispatchedTask = null;

      // 팀장 자율 업무 생성 및 하달(Auto-Dispatch)
      if (parsed.auto_dispatch && parsed.auto_dispatch.title && parsed.auto_dispatch.instruction) {
        const ad = parsed.auto_dispatch;
        const { data: newTask } = await supabase
          .from('tasks')
          .insert({
            title: ad.title,
            asset_category: ad.asset_category || '전사운영',
            department: leaderMeta.dept,
            assigned_member: leaderMeta.member,
            reviewer_leader: target_staff_id,
            instruction: ad.instruction,
            status: 'RESEARCHING',
            revision_count: 0,
          })
          .select()
          .single();

        if (newTask) {
          dispatchedTask = newTask;
          await supabase.from('department_logs').insert({
            department: leaderMeta.dept,
            task_id: newTask.id,
            sender_id: target_staff_id,
            sender_name: leaderMeta.leaderName,
            sender_role: '팀장',
            message_type: 'RESEARCH',
            content: `⚡ **[자율 업무 배정] ${ad.title}**\n대표님과 논의 완료했습니다. 바로 웹 자료조사 및 1차 초안 작성에 착수해 주세요.\n\n> 지시 내용: ${ad.instruction}`,
            is_read: false,
          });

          await supabase
            .from('staff_status')
            .update({ status: 'WORKING', bubble_text: '웹 자료조사 중...', updated_at: new Date().toISOString() })
            .eq('id', leaderMeta.member);
        }
      }

      await supabase.from('chat_messages').insert({
        target_staff_id,
        sender: 'ai',
        message: replyText,
        converted_task_id: dispatchedTask?.id || null,
      });

      return new Response(JSON.stringify({ reply: replyText, dispatched_task: dispatchedTask }), {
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

    // 3) 비동기 업무 지시 하달 (즉석 결과 생성 폐기 -> RESEARCHING 등록 후 백그라운드 워커 처리)
    if (action === 'run_task_pipeline' || action === 'queue_task') {
      const { title, asset_category, department, assigned_member, reviewer_leader, instruction } = payload;

      const { data: task, error: insertErr } = await supabase
        .from('tasks')
        .insert({
          title,
          asset_category,
          department,
          assigned_member,
          reviewer_leader,
          instruction,
          status: 'RESEARCHING',
          revision_count: 0,
        })
        .select()
        .single();

      if (insertErr) throw insertErr;

      // 부서톡에 팀장 즉시 접수(Ack) 메시지 기록
      const leaderMeta = DEPT_BY_LEADER[reviewer_leader] || { leaderName: '팀장' };
      await supabase.from('department_logs').insert({
        department,
        task_id: task.id,
        sender_id: reviewer_leader,
        sender_name: leaderMeta.leaderName,
        sender_role: '팀장',
        message_type: 'RESEARCH',
        content: `네, 대표님! **[${title}]** 지시 내용 확인했습니다. 담당 팀원과 바로 웹 자료 조사 및 초안 작업에 착수하겠습니다.\n\n> 지시 내용: ${instruction}`,
        is_read: false,
      });

      // 도트 오피스 상태: 팀원 웹 자료조사 중
      await supabase
        .from('staff_status')
        .update({
          status: 'WORKING',
          bubble_text: '웹 자료조사 중...',
          updated_at: new Date().toISOString(),
        })
        .eq('id', assigned_member);

      return new Response(
        JSON.stringify({
          task,
          message: '업무가 하달되었습니다. 담당 팀원이 자료조사에 착수합니다 (예상 소요: 5~15분). 진행 과정은 [부서톡]에서 실시간 확인하실 수 있습니다.',
        }),
        { headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
      );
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

    // 5) 전 부서 자율업무 일괄 가동 (마케팅·비즈니스·인사총무 각 1건씩 스스로 기안 -> 팀원 하달)
    if (action === 'auto_dispatch_all') {
      const { data: assetsData } = await supabase
        .from('company_assets')
        .select('*')
        .order('priority', { ascending: true });
      const assetsContext = formatCompanyAssets(assetsData);

      const prompt = `${ANTI_HALLUCINATION_RULES}

Goongdy Company의 3개 부서 팀장(마케팅팀 강시우, 비즈니스팀 한도윤, 인사총무팀 최진혁)이 각자 자기 소관 1군 자산을 점검해 오늘 당장 팀원에게 시킬 실무 작업 1건씩(총 3건)을 기안하라.
- 마케팅팀 (강시우→윤하늘): 25Hz(제작중·미발매) 또는 귀신은 과학이다 중 1건
- 비즈니스팀 (한도윤→오지훈): 불을 끄기 위해 불을 켠다(차기작) 또는 음악왕(출시준비) 중 1건
- 인사총무팀 (최진혁→조은비): 전사 저작권/약관 심의 또는 API 무료 한도/일정 점검 1건

[사내 자산 마스터북]
${assetsContext}

반드시 아래 JSON 형식으로만 응답하라:
{
  "dispatches": [
    {
      "department": "마케팅팀",
      "assigned_member": "yoon_haneul",
      "reviewer_leader": "kang_siwoo",
      "leader_name": "강시우",
      "asset_category": "25Hz",
      "title": "구체적 실무 제목",
      "instruction": "팀원이 웹 자료조사 후 작성할 구체적 지시 사항"
    },
    {
      "department": "비즈니스팀",
      "assigned_member": "oh_jihoon",
      "reviewer_leader": "han_doyoon",
      "leader_name": "한도윤",
      "asset_category": "차기작",
      "title": "구체적 실무 제목",
      "instruction": "팀원이 웹 자료조사 후 작성할 구체적 지시 사항"
    },
    {
      "department": "인사총무팀",
      "assigned_member": "cho_eunbi",
      "reviewer_leader": "choi_jinhyuk",
      "leader_name": "최진혁",
      "asset_category": "전사운영",
      "title": "구체적 실무 제목",
      "instruction": "팀원이 점검·작성할 구체적 지시 사항"
    }
  ]
}`;

      const raw = await callGemini(prompt, 'gemini-3.5-flash-lite', true);
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed.dispatches) ? parsed.dispatches : [];
      const createdTasks = [];

      for (const item of list) {
        const { data: newTask } = await supabase
          .from('tasks')
          .insert({
            title: item.title,
            asset_category: item.asset_category || '전사운영',
            department: item.department,
            assigned_member: item.assigned_member,
            reviewer_leader: item.reviewer_leader,
            instruction: item.instruction,
            status: 'RESEARCHING',
            revision_count: 0,
          })
          .select()
          .single();

        if (newTask) {
          createdTasks.push(newTask);
          await supabase.from('department_logs').insert({
            department: item.department,
            task_id: newTask.id,
            sender_id: item.reviewer_leader,
            sender_name: item.leader_name || '팀장',
            sender_role: '팀장',
            message_type: 'RESEARCH',
            content: `⚡ **[전 부서 자율업무 가동] ${item.title}**\n1군 자산 점검 결과 금일 최우선 과제로 선정했습니다. 바로 웹 자료조사 및 초안 작성에 착수해 주세요.\n\n> 지시 내용: ${item.instruction}`,
            is_read: false,
          });
          await supabase
            .from('staff_status')
            .update({ status: 'WORKING', bubble_text: '웹 자료조사 중...', updated_at: new Date().toISOString() })
            .eq('id', item.assigned_member);
        }
      }

      return new Response(JSON.stringify({ ok: true, tasks: createdTasks }), {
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
