/**
 * Goongdy Company (궁디컴퍼니) 24시간 무인 자율 운영 심장 Edge Function
 * ------------------------------------------------------------
 * 배포 위치: Supabase Dashboard > Edge Functions > company-heartbeat (Verify JWT: OFF)
 * 호출 주체: GitHub Actions (평일 KST 09:00, 11:00, 14:00, 16:00 자동 호출)
 *
 * 시간대별 자율 운영 사이클:
 *   - 09:00: 아침 브리핑 회의(morning-huddle) 자동 실행
 *   - 11:00: 대기 업무 실무 생산(task-worker) + 업무 0건 부서 '자발적 R&D 루틴' 자동 발동
 *   - 14:00: 팀장 1차 검수 & 자체 반려 루프 실행
 *   - 16:00: 검수 통과 및 잔여 안건 결재함(PENDING_CEO) 일괄 상신
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const DEPTS = [
  { dept: '마케팅팀', member: 'yoon_haneul', leader: 'kang_siwoo', leaderName: '강시우', defaultAsset: '25Hz' },
  { dept: '비즈니스팀', member: 'oh_jihoon', leader: 'han_doyoon', leaderName: '한도윤', defaultAsset: '차기작' },
  { dept: '인사총무팀', member: 'cho_eunbi', leader: 'choi_jinhyuk', leaderName: '최진혁', defaultAsset: '전사운영' },
];

function getKstHour(): number {
  return Number(
    new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul',
      hour: '2-digit',
      hour12: false,
    }).format(new Date())
  );
}

async function callGeminiJson(prompt: string) {
  const apiKey = Deno.env.get('GEMINI_API_KEY');
  if (!apiKey) throw new Error('GEMINI_API_KEY Secret이 설정되지 않았습니다.');
  const model = Deno.env.get('GEMINI_MODEL') || 'gemini-3.5-flash-lite';

  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json' },
    }),
  });
  if (!res.ok) throw new Error(`Gemini 오류(${res.status}): ${await res.text()}`);
  const data = await res.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  return JSON.parse(raw);
}

async function invokeInternalFunction(fnName: string, body: Record<string, unknown> = {}) {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const res = await fetch(`${supabaseUrl}/functions/v1/${fnName}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${serviceKey}`,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text.slice(0, 300) };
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

    let reqBody: { slot?: number; source?: string } = {};
    try {
      reqBody = await req.json();
    } catch {
      reqBody = {};
    }

    const kstHour = typeof reqBody.slot === 'number' ? reqBody.slot : getKstHour();
    const summary: Record<string, unknown> = { kstHour, source: reqBody.source || 'manual', actions: [] };
    const actions = summary.actions as Array<unknown>;

    // -------------------------------------------------------------------------
    // 09:00 슬롯 (08~10시): 자동 출근 & 아침 브리핑 회의
    // -------------------------------------------------------------------------
    if (kstHour >= 8 && kstHour <= 10) {
      const huddleRes = await invokeInternalFunction('morning-huddle', {});
      actions.push({ slot: '09:00_MORNING_HUDDLE', result: huddleRes });
      return new Response(JSON.stringify({ ok: true, summary }), {
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    // -------------------------------------------------------------------------
    // 11:00 슬롯 (11~12시): 실무 생산 + 업무 0건 부서 '자발적 R&D 루틴' 발동
    // -------------------------------------------------------------------------
    if (kstHour >= 11 && kstHour <= 12) {
      const { data: activeTasks } = await supabase
        .from('tasks')
        .select('id, department, status')
        .in('status', ['RESEARCHING', 'LEADER_REVIEW', 'REVISION_NEEDED']);

      const busyDepts = new Set((activeTasks || []).map((t) => t.department));
      const idleDepts = DEPTS.filter((d) => !busyDepts.has(d.dept));

      // 지시가 0건인 부서에 대해 자발적 R&D 과제 1건씩 자동 발굴 (1회 통합 호출)
      if (idleDepts.length > 0) {
        const { data: assets } = await supabase.from('company_assets').select('*').order('priority', { ascending: true });
        const assetsStr = (assets || [])
          .map((a) => `- [${a.department}/${a.priority}] ${a.name} (${a.status}): ${a.core_facts}`)
          .join('\n');

        const prompt = `Goongdy Company의 자발적 R&D 오케스트레이터다.
가짜 수치 창작 절대 금지. 25Hz는 제작중·미발매 상태 엄수.
현재 지시가 0건인 아래 유휴 부서들에 대해, 각 부서 소관 1군 자산의 실제 수익화·트래픽·완성도를 높일 수 있는 '[자발적 제안]' 실무 과제 1건씩을 발굴하라.

[유휴 부서 목록]
${idleDepts.map((d) => `- ${d.dept} (팀장: ${d.leaderName}, 담당자산 예시: ${d.defaultAsset})`).join('\n')}

[사내 자산 마스터북]
${assetsStr}

반드시 아래 JSON 형식으로만 응답하라:
{
  "rd_tasks": [
    {
      "department": "마케팅팀",
      "asset_category": "귀신은과학이다",
      "title": "[자발적 제안] 구체적 과제 제목",
      "instruction": "팀원이 웹 검색을 통해 조사하고 작성할 실물 산출물 지시"
    }
  ]
}`;

        const parsed = await callGeminiJson(prompt);
        const rdList = Array.isArray(parsed.rd_tasks) ? parsed.rd_tasks : [];

        for (const rd of rdList) {
          const meta = DEPTS.find((d) => d.dept === rd.department);
          if (!meta) continue;
          const title = String(rd.title || '').startsWith('[자발적 제안]')
            ? rd.title
            : `[자발적 제안] ${rd.title}`;

          const { data: created } = await supabase
            .from('tasks')
            .insert({
              title,
              asset_category: rd.asset_category || meta.defaultAsset,
              department: meta.dept,
              assigned_member: meta.member,
              reviewer_leader: meta.leader,
              instruction: rd.instruction,
              status: 'RESEARCHING',
              revision_count: 0,
            })
            .select()
            .single();

          if (created) {
            await supabase.from('department_logs').insert({
              department: meta.dept,
              task_id: created.id,
              sender_id: meta.leader,
              sender_name: meta.leaderName,
              sender_role: '팀장',
              message_type: 'RESEARCH',
              content: `💡 **[자발적 R&D 착수] ${title}**\n금일 신규 지시가 없어 1군 자산 점검 후 자발적 개선 과제를 선정했습니다. 바로 웹 자료조사 및 초안 작성 착수해 주세요.\n\n> 과제 내용: ${rd.instruction}`,
              is_read: false,
            });
            actions.push({ slot: '11:00_RD_CREATED', dept: meta.dept, task_id: created.id });
          }
        }
      }

      // 대기 중인 태스크 최대 3건에 대해 task-worker 순차 실행
      const { data: queued } = await supabase
        .from('tasks')
        .select('id')
        .in('status', ['RESEARCHING', 'REVISION_NEEDED'])
        .order('created_at', { ascending: true })
        .limit(3);

      for (const q of queued || []) {
        const wRes = await invokeInternalFunction('task-worker', { task_id: q.id });
        actions.push({ slot: '11:00_WORKER', task_id: q.id, status: wRes.status });
      }

      return new Response(JSON.stringify({ ok: true, summary }), {
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    // -------------------------------------------------------------------------
    // 14:00 & 16:00 슬롯 (및 기타 시간 수동 호출): 검수·수정·결재함 일괄 상신
    // -------------------------------------------------------------------------
    const { data: pendingTasks } = await supabase
      .from('tasks')
      .select('id, status')
      .in('status', ['RESEARCHING', 'REVISION_NEEDED', 'LEADER_REVIEW'])
      .order('updated_at', { ascending: true })
      .limit(4);

    for (const pt of pendingTasks || []) {
      const wRes = await invokeInternalFunction('task-worker', { task_id: pt.id });
      actions.push({ slot: `${kstHour}:00_WORKER`, task_id: pt.id, status: wRes.status });
    }

    return new Response(JSON.stringify({ ok: true, summary }), {
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }
});
