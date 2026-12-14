/**
 * Goongdy Company (궁디컴퍼니) 09:00 아침 회의 엔진 Edge Function
 * ------------------------------------------------------------
 * 배포 위치: Supabase Dashboard > Edge Functions > morning-huddle
 * 필수 Secrets:
 *   - GEMINI_API_KEY
 *   - GITHUB_OWNER (예: 본인 GitHub 아이디)
 *   - GITHUB_REPO  (기본값: goongdy-company)
 *
 * 작동 방식:
 *   1) GitHub Raw URL에서 금일 briefing/YYYY-MM-DD.md(캐시 우회 ?t= 적용)를 읽음
 *   2) 팀원 3인(윤하늘·오지훈·조은비)을 회의실(MEETING) 상태로 이동
 *   3) 429 방어를 위해 Gemini API 1회 통합 호출로 3인 회의록 + 부서별 당일 액션 초안 생성
 *   4) daily_briefings 누적 아카이브(90일 보관) + tasks(PENDING_CEO) 자동 상신
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function getKstDateString() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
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
    const apiKey = Deno.env.get('GEMINI_API_KEY');
    if (!apiKey) throw new Error('GEMINI_API_KEY Secret이 설정되지 않았습니다.');

    const owner = Deno.env.get('GITHUB_OWNER') || '';
    const repo = Deno.env.get('GITHUB_REPO') || 'goongdy-company';
    const today = getKstDateString();
    const filePath = `briefing/${today}.md`;

    // 1. GitHub 야간 브리핑 파일 읽기 (캐시 우회 ?t= 적용)
    let briefingMd = `# ${today} 야간 브리핑 (특이사항 없음 — 기본 루틴 실행)`;
    if (owner) {
      const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/main/${filePath}?t=${Date.now()}`;
      const ghRes = await fetch(rawUrl);
      if (ghRes.ok) {
        briefingMd = await ghRes.text();
      }
    }

    // 1-B. 사내 자산 마스터북 조회 (팩트 기반 아침 회의)
    const { data: assetsData } = await supabase
      .from('company_assets')
      .select('*')
      .order('priority', { ascending: true });
    const assetsText = (assetsData || [])
      .map((a: Record<string, unknown>) => `- [${a.priority}] ${a.name} (${a.status}): ${a.core_facts} | 미등록: ${a.missing_info || '없음'}`)
      .join('\n') || '(사내 자산 마스터북 미등록)';

    // 2. 도트 오피스: 팀원 3인 회의실 집합
    await supabase
      .from('staff_status')
      .update({
        status: 'MEETING',
        bubble_text: '09:00 아침 회의 중! 야간 브리핑 분석',
        updated_at: new Date().toISOString(),
      })
      .in('id', ['yoon_haneul', 'oh_jihoon', 'cho_eunbi']);

    // 3. Gemini 1회 통합 호출 (429 방어 + 환각 금지 실무 모드 + 자산 마스터북 주입)
    const prompt = `[🚨 전 직원 절대 엄수 규칙 — 환각·가짜 보고 원천 금지 + 능동적 역질문]
- 사내 자산 마스터북 및 브리핑 원문에 없는 조회수, CTR, 매출, 완시청률, 검색량 등 가짜 수치를 단 하나라도 지어내지 마라.
- 25Hz는 '제작중(미발매)' 상태임을 엄수하라. 필수 정보가 미등록(missing_info)이면 임의로 지어내지 말고 대표님께 확인할 역질문 항목을 초안 상단에 명시하라.
- 상황극 보고 대신 당장 복사·발행·실행 가능한 실물 산출물(인스타 본문/해시태그, 쇼츠 대본, 블로그 HTML, QA 체크리스트)만 작성하라.

[사내 자산 마스터북 (company_assets)]
${assetsText}

너는 Goongdy Company의 09:00 팀원 주도 아침 회의 오케스트레이터다.
제1원칙은 '이윤 추구(Profit First)'다.
참석자 3인:
- 윤하늘 (마케팅팀원): 25Hz 인스타/릴스, 「귀신은 과학이다」 블로그/티스토리 HTML
- 오지훈 (비즈니스팀원): 음악왕 QA, 차기작 보조, 궁디스튜디오/월급관리 UX·수익화 개선
- 조은비 (인사총무팀원): 금칙어/저작권 사전 심의, API 무료 한도·90일 보관 점검

[오늘의 야간 당직(유성민) 브리핑 원문]
${briefingMd}

반드시 아래 JSON 형식으로만 응답하라:
{
  "huddle_dialogue": [
    {"speaker": "윤하늘", "line": "한 줄 발언"},
    {"speaker": "오지훈", "line": "한 줄 발언"},
    {"speaker": "조은비", "line": "한 줄 발언"}
  ],
  "tasks": [
    {
      "title": "마케팅팀 금일 핵심 실행안 제목",
      "asset_category": "25Hz",
      "department": "마케팅팀",
      "assigned_member": "yoon_haneul",
      "reviewer_leader": "kang_siwoo",
      "instruction": "아침 회의 도출 액션",
      "member_draft": "윤하늘이 작성한 즉시 활용 가능한 초안",
      "html_payload": null,
      "leader_review": "[강시우 팀장 1차 검수 통과] 이윤 추구 및 전환 관점 검수 의견"
    },
    {
      "title": "비즈니스팀 금일 핵심 실행안 제목",
      "asset_category": "음악왕",
      "department": "비즈니스팀",
      "assigned_member": "oh_jihoon",
      "reviewer_leader": "han_doyoon",
      "instruction": "아침 회의 도출 액션",
      "member_draft": "오지훈이 작성한 구조화된 QA/개선 초안",
      "html_payload": null,
      "leader_review": "[한도윤 팀장 1차 검수 통과] 수익화 및 제품 완성도 검수 의견"
    }
  ]
}`;

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
      }
    );

    if (!geminiRes.ok) {
      throw new Error(`Gemini 호출 실패: ${await geminiRes.text()}`);
    }

    const geminiJson = await geminiRes.json();
    const parsed = JSON.parse(geminiJson?.candidates?.[0]?.content?.parts?.[0]?.text || '{}');

    // 4. daily_briefings 누적 저장 (90일 보관)
    await supabase.from('daily_briefings').upsert(
      {
        briefing_date: today,
        github_file_path: filePath,
        raw_github_md: briefingMd,
        morning_huddle_log: parsed.huddle_dialogue || [],
      },
      { onConflict: 'briefing_date' }
    );

    // 5. 도출된 태스크 + 종합 아침 회의록 보고서를 대표 결재함(PENDING_CEO)으로 상신
    const dialogueText = (parsed.huddle_dialogue || [])
      .map((d: { speaker?: string; line?: string }) => `- **${d.speaker}**: ${d.line}`)
      .join('\n');

    const huddleReportTask = {
      title: `[09:00 아침 회의록 보고] ${today} 전사 브리핑 및 부서별 실행 계획`,
      asset_category: '전사운영',
      department: '인사총무팀',
      assigned_member: 'cho_eunbi',
      reviewer_leader: 'choi_jinhyuk',
      instruction: `${today} 야간 당직 브리핑 기반 09:00 팀원 3인 아침 회의 내용 종합 정리 및 대표 보고`,
      member_draft: `📅 [${today} 09:00 아침 회의록]\n\n${dialogueText || '(회의 발언 기록 없음)'}\n\n📌 [금일 도출된 부서별 실행안]\n${(parsed.tasks || []).map((t: Record<string, unknown>, i: number) => `${i + 1}. [${t.department}] ${t.title}`).join('\n')}`,
      html_payload: null,
      leader_review: '[최진혁 인사총무팀장 1차 검수 통과]\n금일 아침 회의록 및 부서별 액션 아이템 정리 완료했습니다. API 무료 한도 및 저작권 리스크 이상 없어 대표님께 보고드립니다.',
      status: 'PENDING_CEO',
    };

    const tasksToInsert = [
      huddleReportTask,
      ...(Array.isArray(parsed.tasks) ? parsed.tasks.map((t: Record<string, unknown>) => ({ ...t, status: 'PENDING_CEO' })) : []),
    ];

    await supabase.from('tasks').insert(tasksToInsert);

    // 6. 도트 오피스 상태 업데이트: 팀원 복귀 + 팀장 결재 알림(!)
    await supabase
      .from('staff_status')
      .update({ status: 'WORKING', bubble_text: '아침 회의 완료! 금일 실무 착수', updated_at: new Date().toISOString() })
      .in('id', ['yoon_haneul', 'oh_jihoon', 'cho_eunbi']);

    await supabase
      .from('staff_status')
      .update({ status: 'REVIEWING', bubble_text: '아침 회의 보고서 1차 검수 완료!', updated_at: new Date().toISOString() })
      .in('id', ['kang_siwoo', 'han_doyoon']);

    return new Response(JSON.stringify({ ok: true, date: today, huddle: parsed.huddle_dialogue }), {
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }
});
