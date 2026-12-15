/**
 * Goongdy Company (궁디컴퍼니) 👔 팀장 전용 회의실 Edge Function
 * ------------------------------------------------------------
 * 배포 위치: Supabase Dashboard > Edge Functions > executive-meeting (Verify JWT: OFF)
 * 참여 인원 (엄격 제한): 대표(CEO) + 강시우(마케팅팀장) + 한도윤(비즈니스팀장) + 최진혁(인사총무팀장)
 *
 * 3단계 자동 업무 분장 파이프라인:
 *   1) 대표 화두 입력 -> Gemini 1회 통합 호출로 팀장 3인 다자간 회의 + 부서별 실행 태스크 추출
 *   2) 회의 대화를 department_logs('팀장회의실')에 기록 + tasks(RESEARCHING) 자동 INSERT
 *      + 각 부서톡(마케팅/비즈니스/인사총무)에 팀장 지시 메시지 자동 발송
 *   3) 반환된 dispatched_tasks를 프론트엔드가 즉시 task-worker 비동기 가동
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const DEPT_MAP: Record<string, { member: string; leader: string; leaderName: string }> = {
  마케팅팀:   { member: 'yoon_haneul', leader: 'kang_siwoo',   leaderName: '강시우' },
  비즈니스팀: { member: 'oh_jihoon',   leader: 'han_doyoon',   leaderName: '한도윤' },
  인사총무팀: { member: 'cho_eunbi',   leader: 'choi_jinhyuk', leaderName: '최진혁' },
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );
    const apiKey = Deno.env.get('GEMINI_API_KEY');
    if (!apiKey) throw new Error('GEMINI_API_KEY Secret이 설정되지 않았습니다.');

    const { message } = await req.json();
    if (!message || !String(message).trim()) {
      return new Response(JSON.stringify({ error: '회의 화두를 입력해 주세요.' }), {
        status: 400,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    // 1. 대표 화두를 팀장회의실 로그에 저장
    await supabase.from('department_logs').insert({
      department: '팀장회의실',
      sender_id: 'ceo',
      sender_name: '대표',
      sender_role: '대표',
      message_type: 'CHAT',
      content: message.trim(),
      is_read: true,
    });

    // 2. 사내 자산 마스터북 + 최근 팀장회의실 대화 맥락 조회
    const [assetsRes, histRes] = await Promise.all([
      supabase.from('company_assets').select('*').order('priority', { ascending: true }),
      supabase.from('department_logs').select('sender_name, content').eq('department', '팀장회의실').order('created_at', { ascending: false }).limit(8),
    ]);

    const assetsText = (assetsRes.data || [])
      .map((a) => `- [${a.department}/${a.priority}] ${a.name} (${a.status}): ${a.core_facts}`)
      .join('\n') || '(등록된 자산 없음)';

    const prevHistory = (histRes.data || [])
      .reverse()
      .map((h) => `${h.sender_name}: ${h.content}`)
      .join('\n');

    // 3. 팀장 3인 다자간 회의 & 부서별 R&R 자동 분장 (1회 통합 호출)
    const prompt = `너는 Goongdy Company 임원·팀장 전용 회의실 오케스트레이터다.
참석자는 오직 대표 + 팀장 3인뿐이다 (팀원은 절대 발언하지 않는다):
- 강시우 (마케팅팀장): 25Hz(제작중·미발매), 귀신은 과학이다, SNS/블로그/유튜브 바이럴 전담
- 한도윤 (비즈니스팀장): 불을 끄기 위해 불을 켠다(차기작), 음악왕(출시준비), 궁디스튜디오/웹서비스, 월급관리 전담
- 최진혁 (인사총무팀장): 전사 일정, API 무료 한도, 저작권/약관/플랫폼 정책 심의, 품질 통제 전담

절대 규칙:
- 가짜 조회수·매출·CTR 등 허위 수치를 절대 지어내지 마라.
- 내부 지침 문구나 로봇식 방어 멘트를 절대 쓰지 말고, 실제 임원 회의처럼 자연스럽고 프로페셔널하게 각 2~3줄씩 발언하라.
- 대표님의 화두를 분석해 실제 실행이 필요한 부서만 골라(1~3개 부서) 구체적 실무 태스크(dispatched_tasks)를 자동 분장하라. (단순 안부 인사일 때만 빈 배열 [])

[사내 자산 마스터북]
${assetsText}

[최근 회의실 대화]
${prevHistory}

[대표님 화두]
${message.trim()}

반드시 아래 JSON 형식으로만 응답하라:
{
  "meeting_dialogue": [
    { "leader_id": "kang_siwoo", "leader_name": "강시우", "department": "마케팅팀", "line": "마케팅팀 관점의 구체적 의견과 맡을 역할 (2~3줄)" },
    { "leader_id": "han_doyoon", "leader_name": "한도윤", "department": "비즈니스팀", "line": "비즈니스팀 관점의 구체적 의견과 맡을 역할 (2~3줄)" },
    { "leader_id": "choi_jinhyuk", "leader_name": "최진혁", "department": "인사총무팀", "line": "인사총무팀 관점의 리스크·일정·저작권 의견 (2~3줄)" }
  ],
  "dispatched_tasks": [
    {
      "department": "마케팅팀",
      "asset_category": "음악왕",
      "title": "구체적 실행 태스크 제목",
      "instruction": "담당 팀원이 웹 자료조사 후 작성할 구체적 지시 사항"
    }
  ]
}`;

    const model = Deno.env.get('GEMINI_MODEL') || 'gemini-3.5-flash-lite';
    const geminiRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
    });

    if (!geminiRes.ok) {
      throw new Error(`Gemini 호출 오류(${geminiRes.status}): ${await geminiRes.text()}`);
    }

    const geminiJson = await geminiRes.json();
    const parsed = JSON.parse(geminiJson?.candidates?.[0]?.content?.parts?.[0]?.text || '{}');

    const dialogue = Array.isArray(parsed.meeting_dialogue) ? parsed.meeting_dialogue : [];
    const tasksToDispatch = Array.isArray(parsed.dispatched_tasks) ? parsed.dispatched_tasks : [];

    // 4. 팀장 3인 회의 발언을 '팀장회의실' 로그에 저장
    if (dialogue.length > 0) {
      await supabase.from('department_logs').insert(
        dialogue.map((d: Record<string, string>) => ({
          department: '팀장회의실',
          sender_id: d.leader_id || 'kang_siwoo',
          sender_name: `${d.leader_name || '팀장'} (${d.department || ''})`,
          sender_role: '팀장',
          message_type: 'CHAT',
          content: d.line || '',
          is_read: true,
        }))
      );
    }

    // 5. 합의된 부서별 태스크를 tasks(RESEARCHING)에 자동 INSERT + 각 부서톡에 지시 하달
    const createdTasks = [];
    for (const item of tasksToDispatch) {
      const meta = DEPT_MAP[item.department];
      if (!meta || !item.title) continue;

      const { data: created } = await supabase
        .from('tasks')
        .insert({
          title: item.title,
          asset_category: item.asset_category || '전사운영',
          department: item.department,
          assigned_member: meta.member,
          reviewer_leader: meta.leader,
          instruction: item.instruction || item.title,
          status: 'RESEARCHING',
          revision_count: 0,
        })
        .select()
        .single();

      if (created) {
        createdTasks.push(created);

        await supabase.from('department_logs').insert({
          department: item.department,
          task_id: created.id,
          sender_id: meta.leader,
          sender_name: meta.leaderName,
          sender_role: '팀장',
          message_type: 'RESEARCH',
          content: `👔 **[팀장 회의 결정 사항 하달] ${item.title}**\n방금 팀장 회의에서 결정된 건입니다. 바로 웹 자료조사 및 1차 초안 작성에 착수해 주세요.\n\n> 지시 내용: ${item.instruction}`,
          is_read: false,
        });

        await supabase
          .from('staff_status')
          .update({ status: 'WORKING', bubble_text: '웹 자료조사 중...', updated_at: new Date().toISOString() })
          .eq('id', meta.member);
      }
    }

    // 회의실에 분장 완료 시스템 요약 1줄 남기기
    if (createdTasks.length > 0) {
      const summaryLines = createdTasks.map((t) => `• [${t.department}] ${t.title}`).join('\n');
      await supabase.from('department_logs').insert({
        department: '팀장회의실',
        sender_id: 'system',
        sender_name: '회의록 자동 분장',
        sender_role: '시스템',
        message_type: 'APPROVE',
        content: `⚡ **부서별 자동 업무 하달 완료 (${createdTasks.length}건)**\n${summaryLines}\n\n각 부서톡에 지시가 전달되었으며, 담당 팀원이 즉시 웹 자료조사에 착수합니다.`,
        is_read: true,
      });
    }

    return new Response(JSON.stringify({ ok: true, dialogue, dispatched_tasks: createdTasks }), {
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }
});
