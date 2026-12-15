/**
 * Goongdy Company (궁디컴퍼니) 비동기 다단계 백그라운드 워커 Edge Function v2
 * ------------------------------------------------------------
 * 배포 위치: Supabase Dashboard > Edge Functions > task-worker (Verify JWT: OFF)
 * 호출 경로:
 *   1) 프론트엔드 즉시 비동기 기동 (지시 / 반려 / 대표 한마디 / ⚡ 독촉 버튼)
 *   2) pg_cron 2분 주기 자동 실행
 *
 * 작동 방식:
 *   - 1단계(팀원 Google Search 웹조사 & 초안/수정본 작성) 완료 즉시
 *     2단계(팀장 심층 검수 -> 반려 또는 대표 결재함 상신)까지 자연스럽게 연쇄 처리
 *   - 각 단계 완료 시 department_logs에 실시간 기록 & staff_status 동기화
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const STAFF_INFO: Record<string, { name: string; role: string; dept: string }> = {
  kang_siwoo:   { name: '강시우', role: '팀장', dept: '마케팅팀' },
  yoon_haneul:  { name: '윤하늘', role: '팀원', dept: '마케팅팀' },
  han_doyoon:   { name: '한도윤', role: '팀장', dept: '비즈니스팀' },
  oh_jihoon:    { name: '오지훈', role: '팀원', dept: '비즈니스팀' },
  choi_jinhyuk: { name: '최진혁', role: '팀장', dept: '인사총무팀' },
  cho_eunbi:    { name: '조은비', role: '팀원', dept: '인사총무팀' },
};

const DEPT_LEADER_ID: Record<string, string> = {
  마케팅팀: 'kang_siwoo',
  비즈니스팀: 'han_doyoon',
  인사총무팀: 'choi_jinhyuk',
};

const ANTI_HALLUCINATION = `[🚨 절대 엄수 규칙 — 환각 금지 · 실물 산출물 중심]
1. 실제 웹 검색 결과와 [소속 부서 사내 자산]에 없는 조회수, CTR, 매출, 완시청률, 가짜 성과를 단 하나라도 지어내지 마라.
2. 25Hz는 '제작중·미발매' 상태임을 엄수하라.
3. 상황극 보고 대신 당장 복사·발행·실행 가능한 실물 산출물(블로그 완성형 HTML, 인스타 본문/해시태그, 쇼츠 대본, 차기작 원고 초안, 실행 체크리스트)을 작성하라.`;

async function callGemini(prompt: string, opts: { useSearch?: boolean; jsonMode?: boolean } = {}) {
  const apiKey = Deno.env.get('GEMINI_API_KEY');
  if (!apiKey) throw new Error('GEMINI_API_KEY Secret이 설정되지 않았습니다.');

  const model = Deno.env.get('GEMINI_MODEL') || 'gemini-3.5-flash-lite';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  const body: Record<string, unknown> = {
    contents: [{ parts: [{ text: prompt }] }],
  };
  if (opts.useSearch) {
    body.tools = [{ google_search: {} }];
  }
  if (opts.jsonMode && !opts.useSearch) {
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
    throw new Error(`Gemini API 오류(${res.status}): ${await res.text()}`);
  }

  const data = await res.json();
  const candidate = data?.candidates?.[0];
  const text = candidate?.content?.parts?.map((p: { text?: string }) => p.text || '').join('') || '';

  const chunks = candidate?.groundingMetadata?.groundingChunks || [];
  const sources: Array<{ title: string; url: string }> = [];
  const seen = new Set<string>();
  for (const ch of chunks) {
    const uri = ch?.web?.uri;
    const title = ch?.web?.title || uri;
    if (uri && !seen.has(uri)) {
      seen.add(uri);
      sources.push({ title, url: uri });
    }
  }

  return { text, sources };
}

function parseJsonSafe(raw: string) {
  const cleaned = raw.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end !== -1) {
    return JSON.parse(cleaned.slice(start, end + 1));
  }
  return JSON.parse(cleaned);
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

    let reqBody: { task_id?: string; department?: string; ceo_comment?: string } = {};
    try {
      reqBody = await req.json();
    } catch {
      reqBody = {};
    }

    // 처리할 태스크 조회 (task_id 지정 우선 -> department 지정 -> 전체 대기 중 가장 오래된 건)
    let query = supabase
      .from('tasks')
      .select('*')
      .in('status', ['RESEARCHING', 'REVISION_NEEDED', 'LEADER_REVIEW'])
      .order('updated_at', { ascending: true })
      .limit(1);

    if (reqBody.task_id) {
      query = supabase.from('tasks').select('*').eq('id', reqBody.task_id).limit(1);
    } else if (reqBody.department) {
      query = supabase
        .from('tasks')
        .select('*')
        .eq('department', reqBody.department)
        .in('status', ['RESEARCHING', 'REVISION_NEEDED', 'LEADER_REVIEW'])
        .order('updated_at', { ascending: true })
        .limit(1);
    }

    const { data: tasks } = await query;

    // 진행 중인 태스크가 없는데 부서톡에 대표 한마디가 들어온 경우: 팀장이 바로 응답
    if ((!tasks || tasks.length === 0) && reqBody.department && reqBody.ceo_comment) {
      const leaderId = DEPT_LEADER_ID[reqBody.department] || 'kang_siwoo';
      const leader = STAFF_INFO[leaderId];
      const { text: reply } = await callGemini(
        `${ANTI_HALLUCINATION}\n너는 Goongdy Company ${reqBody.department} ${leader.name}(팀장)이다. 부서톡에서 대표님이 "${reqBody.ceo_comment}"라고 말씀하셨다. 2~3줄로 정중하고 실무적으로 답하라.`
      );
      await supabase.from('department_logs').insert({
        department: reqBody.department,
        sender_id: leaderId,
        sender_name: leader.name,
        sender_role: '팀장',
        message_type: 'CHAT',
        content: reply,
        is_read: false,
      });
      return new Response(JSON.stringify({ ok: true, step: 'CEO_COMMENT_REPLIED' }), {
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    if (!tasks || tasks.length === 0) {
      return new Response(JSON.stringify({ ok: true, status: 'IDLE', message: '처리할 대기 업무가 없습니다.' }), {
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    let task = tasks[0];
    const dept = task.department;
    const member = STAFF_INFO[task.assigned_member] || { name: '팀원', role: '팀원', dept };
    const leader = STAFF_INFO[task.reviewer_leader] || { name: '팀장', role: '팀장', dept };

    // 부서별 담당 자산 엄격 분리 조회
    let assetsText = '(인사총무팀: 전사 일정·API 한도·저작권·품질 통제 전담)';
    if (dept !== '인사총무팀') {
      const { data: deptAssets } = await supabase
        .from('company_assets')
        .select('*')
        .eq('department', dept);
      assetsText = (deptAssets || [])
        .map((a: Record<string, unknown>) => `- ${a.name} (${a.status}): ${a.core_facts}`)
        .join('\n') || '(해당 부서 등록 자산 없음)';
    }

    const needsHtml =
      task.asset_category === '귀신은과학이다' ||
      String(task.instruction || '').includes('블로그') ||
      String(task.instruction || '').includes('티스토리');

    // =========================================================================
    // STEP 1: 팀원 Google Search 웹 자료조사 & 초안(또는 반려 수정본) 작성
    // =========================================================================
    if (task.status === 'RESEARCHING' || task.status === 'REVISION_NEEDED') {
      const isRevision = task.status === 'REVISION_NEEDED';

      await supabase
        .from('staff_status')
        .update({
          status: 'WORKING',
          bubble_text: isRevision ? '반려 내용 수정 중...' : '웹 자료조사 중...',
          updated_at: new Date().toISOString(),
        })
        .eq('id', task.assigned_member);

      const feedbackBlock = isRevision
        ? `\n[🚨 반려 및 수정 지시 사항 — 반드시 모두 반영할 것]\n- 팀장 반려 의견: ${task.leader_review || '없음'}\n- 대표님 반려/피드백: ${task.ceo_feedback || '없음'}\n- 대표님 추가 한마디: ${reqBody.ceo_comment || '없음'}\n- 직전 초안:\n${task.member_draft || ''}\n`
        : (reqBody.ceo_comment ? `\n[대표님 추가 한마디]\n${reqBody.ceo_comment}\n` : '');

      const memberPrompt = `${ANTI_HALLUCINATION}

너는 Goongdy Company ${dept} ${member.name}(팀원)이다.
구글 웹 검색을 활용해 최신 트렌드·사례·실무 자료를 직접 조사하고, 대표님 지시에 대한 깊이 있는 실물 초안을 작성하라.

[${dept} 전담 사내 자산]
${assetsText}

[업무 제목] ${task.title}
[관련 자산] ${task.asset_category}
[업무 지시] ${task.instruction}
${feedbackBlock}

다음 2개 섹션을 명확히 구분해 작성하라:
### 1. 웹 자료조사 핵심 요약
(검색을 통해 확인한 실제 트렌드, 키워드, 벤치마킹 포인트 3~5줄 요약)

### 2. 실물 산출물 초안
(당장 복사·발행·실행 가능한 완성도 높은 실무 초안. 블로그/티스토리 요청 시 인라인 CSS가 포함된 \`\`\`html ... \`\`\` 블록 포함)`;

      const { text, sources } = await callGemini(memberPrompt, { useSearch: true });
      const htmlMatch = text.match(/```html\s*([\s\S]*?)```/i);
      const htmlPayload = htmlMatch ? htmlMatch[1].trim() : (needsHtml ? task.html_payload : null);

      // 부서톡에 팀원 조사·초안 보고 기록
      await supabase.from('department_logs').insert({
        department: dept,
        task_id: task.id,
        sender_id: task.assigned_member,
        sender_name: member.name,
        sender_role: '팀원',
        message_type: isRevision ? 'REVISION' : 'DRAFT_REPORT',
        content: `${isRevision ? `🔄 **[${task.title}] 수정본 보고드립니다!**` : `🔍 **[${task.title}] 웹 자료조사 및 1차 초안 보고드립니다!**`}\n\n${text}`,
        sources,
        is_read: false,
      });

      const nextRevCount = isRevision ? (task.revision_count || 0) + 1 : (task.revision_count || 0);
      await supabase
        .from('tasks')
        .update({
          member_draft: text,
          html_payload: htmlPayload,
          deliverable_type: htmlPayload ? 'HTML' : 'TEXT',
          file_name: `${task.asset_category || 'goongdy'}_산출물.${htmlPayload ? 'html' : 'md'}`,
          sources,
          status: 'LEADER_REVIEW',
          revision_count: nextRevCount,
          updated_at: new Date().toISOString(),
        })
        .eq('id', task.id);

      // 팀원 대기 전환 + 팀장 1차 초안 검수 중 표시
      await supabase
        .from('staff_status')
        .update({ status: 'IDLE', bubble_text: '업무 대기 중', updated_at: new Date().toISOString() })
        .eq('id', task.assigned_member);

      await supabase
        .from('staff_status')
        .update({ status: 'WORKING', bubble_text: '1차 초안 검수 중...', updated_at: new Date().toISOString() })
        .eq('id', task.reviewer_leader);

      // 메모리 상 task 상태 갱신 → 바로 2단계(팀장 검수)까지 자연스럽게 연쇄 실행!
      task = {
        ...task,
        member_draft: text,
        html_payload: htmlPayload,
        status: 'LEADER_REVIEW',
        revision_count: nextRevCount,
      };
    }

    // =========================================================================
    // STEP 2: 팀장 심층 감사(Audit) -> 미달 시 반려 / 통과 시 대표 결재함 상신
    // =========================================================================
    if (task.status === 'LEADER_REVIEW') {
      const revCount = task.revision_count || 0;
      const canReject = revCount < 1;

      const leaderPrompt = `${ANTI_HALLUCINATION}

너는 Goongdy Company ${dept} ${leader.name}(팀장)이다.
아래 팀원(${member.name})이 작성한 초안을 [소속 부서 사내 자산]과 '이윤 추구(Profit First)' 기준으로 냉철하게 감사(Audit)하라.
- 현재 수정 횟수: ${revCount}회 ${canReject ? '(초안이 추상적이거나 실물 완성도/이윤 포인트가 부족하면 REJECT하여 구체적 보완 지시를 내리고, 실무 수준을 충족하면 APPROVE하라.)' : '(이미 수정을 거쳤으므로 치명적 결함이 없다면 APPROVE하고 최종 보완 코멘트를 붙여 대표님께 상신하라.)'}

[${dept} 전담 사내 자산]
${assetsText}

[업무 제목] ${task.title}
[대표 지시] ${task.instruction}
[대표 이전 피드백] ${task.ceo_feedback || '없음'}
[팀원 초안]
${task.member_draft || ''}

반드시 아래 JSON 형식으로만 응답하라:
{
  "decision": "APPROVE 또는 REJECT",
  "review_comment": "팀장의 구체적 검수 의견 또는 반려 사유 및 수정 지시 (3~6줄)",
  "bubble_text": "20자 이내 짧은 상태 말풍선"
}`;

      const { text: raw } = await callGemini(leaderPrompt, { jsonMode: true });
      const parsed = parseJsonSafe(raw);
      const isReject = parsed.decision === 'REJECT' && canReject;

      if (isReject) {
        await supabase.from('department_logs').insert({
          department: dept,
          task_id: task.id,
          sender_id: task.reviewer_leader,
          sender_name: leader.name,
          sender_role: '팀장',
          message_type: 'REJECT',
          content: `🚨 **[${task.title}] 1차 검수 반려 — 재작업 지시**\n\n${parsed.review_comment}`,
          is_read: false,
        });

        await supabase
          .from('tasks')
          .update({
            leader_review: parsed.review_comment,
            status: 'REVISION_NEEDED',
            updated_at: new Date().toISOString(),
          })
          .eq('id', task.id);

        await supabase
          .from('staff_status')
          .update({ status: 'IDLE', bubble_text: '업무 대기 중', updated_at: new Date().toISOString() })
          .eq('id', task.reviewer_leader);

        return new Response(
          JSON.stringify({ ok: true, step: 'LEADER_REJECTED', task_id: task.id, next_status: 'REVISION_NEEDED' }),
          { headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
        );
      }

      // 팀장 검수 통과 -> 대표 결재함 상신!
      await supabase.from('department_logs').insert({
        department: dept,
        task_id: task.id,
        sender_id: task.reviewer_leader,
        sender_name: leader.name,
        sender_role: '팀장',
        message_type: 'APPROVE',
        content: `✅ **[${task.title}] 검수 통과 — 대표님 결재함 상신 완료**\n\n${parsed.review_comment}`,
        is_read: false,
      });

      await supabase
        .from('tasks')
        .update({
          leader_review: parsed.review_comment,
          status: 'PENDING_CEO',
          updated_at: new Date().toISOString(),
        })
        .eq('id', task.id);

      await supabase
        .from('staff_status')
        .update({ status: 'REVIEWING', bubble_text: '결재 대기 중!', updated_at: new Date().toISOString() })
        .eq('id', task.reviewer_leader);

      return new Response(
        JSON.stringify({ ok: true, step: 'SUBMITTED_TO_CEO', task_id: task.id, next_status: 'PENDING_CEO' }),
        { headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ ok: true, status: 'SKIPPED' }), {
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }
});
