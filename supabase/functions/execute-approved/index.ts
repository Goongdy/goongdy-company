/**
 * Goongdy Company (궁디컴퍼니) 대표 최종 승인 후 실행 파이프라인 Edge Function
 * ------------------------------------------------------------
 * 배포 위치: Supabase Dashboard > Edge Functions > execute-approved
 * 원칙: 반드시 대표가 최종 승인(status === 'APPROVED')한 태스크만 실행한다.
 *
 * 선택 Secrets (25Hz 인스타 자동 게시 연동 시):
 *   - META_IG_USER_ID (25Hz 인스타그램 프로페셔널 계정 ID)
 *   - META_ACCESS_TOKEN (Meta Graph API 장기 액세스 토큰)
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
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

    const { task_id, media_url } = await req.json();
    const { data: task, error } = await supabase
      .from('tasks')
      .select('*')
      .eq('id', task_id)
      .single();

    if (error || !task) {
      return new Response(JSON.stringify({ error: '태스크를 찾을 수 없습니다.' }), {
        status: 404,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    // 대표 최종 승인 검증 (Human-in-the-Loop 절대 원칙)
    if (task.status !== 'APPROVED') {
      return new Response(JSON.stringify({ error: '대표 최종 승인(APPROVED) 상태가 아니므로 실행을 차단했습니다.' }), {
        status: 403,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    let executionResult = '대표님 최종 승인 완료 — 실행 기록 저장됨.';

    // 0) [기초정보 수정 제안] 승인 시 company_assets 마스터북에 자동 반영
    if (task.proposed_asset_update && task.proposed_asset_update.asset_id) {
      const upd = task.proposed_asset_update;
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (upd.core_facts) patch.core_facts = upd.core_facts;
      if (upd.status) patch.status = upd.status;
      if (Array.isArray(upd.urls)) patch.urls = upd.urls;
      if (upd.missing_info !== undefined) patch.missing_info = upd.missing_info;

      const { error: assetErr } = await supabase
        .from('company_assets')
        .update(patch)
        .eq('id', upd.asset_id);

      executionResult = assetErr
        ? `⚠️ 사내 자산 자동 반영 오류: ${assetErr.message}`
        : `✅ 대표님 승인 완료 — 사내 자산(${upd.asset_id}) 정보가 자동 업데이트되었습니다.`;
    }

    // 1) 차기작 책: book_manuscripts 영구 보관 테이블에 자동 누적
    else if (task.asset_category === '차기작') {
      const { count } = await supabase
        .from('book_manuscripts')
        .select('*', { count: 'exact', head: true });

      const nextChapter = (count || 0) + 1;
      await supabase.from('book_manuscripts').insert({
        chapter_num: nextChapter,
        chapter_title: task.title,
        content: task.member_draft || '',
        status: 'APPROVED',
      });
      executionResult = `📚 차기작 원고 제${nextChapter}장("${task.title}")이 영구 보관 DB(book_manuscripts)에 누적 저장되었습니다.`;
    }

    // 2) 25Hz 인스타그램: Meta Graph API 연동 (Secrets 등록 시 실제 게시)
    else if (task.asset_category === '25Hz') {
      const igUserId = Deno.env.get('META_IG_USER_ID');
      const accessToken = Deno.env.get('META_ACCESS_TOKEN');

      if (igUserId && accessToken && media_url) {
        // Step A: 미디어 컨테이너 생성
        const createRes = await fetch(`https://graph.facebook.com/v21.0/${igUserId}/media`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            image_url: media_url,
            caption: task.member_draft || task.title,
            access_token: accessToken,
          }),
        });
        const createData = await createRes.json();

        if (createData.id) {
          // Step B: 실제 게시(Publish)
          const pubRes = await fetch(`https://graph.facebook.com/v21.0/${igUserId}/media_publish`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              creation_id: createData.id,
              access_token: accessToken,
            }),
          });
          const pubData = await pubRes.json();
          executionResult = pubData.id
            ? `🎸 25Hz 인스타그램 자동 게시 성공! (Media ID: ${pubData.id})`
            : `⚠️ Meta API 게시 응답 확인 필요: ${JSON.stringify(pubData)}`;
        } else {
          executionResult = `⚠️ Meta API 컨테이너 생성 확인 필요: ${JSON.stringify(createData)}`;
        }
      } else {
        executionResult =
          '🎸 25Hz 인스타 최종 승인 완료! (Meta API 자동 게시를 켜려면 Supabase Secrets에 META_IG_USER_ID, META_ACCESS_TOKEN을 등록하세요)';
      }
    }

    // 3) 블로그 / 티스토리 HTML 원클릭 복사 안내
    else if (task.html_payload) {
      executionResult =
        '📋 최종 승인 완료! [보고 & 결재] 탭의 [HTML 원클릭 복사] 버튼으로 네이버 블로그·티스토리에 바로 붙여넣기 하세요.';
    }

    // 태스크 상태 EXECUTED로 완료 처리
    await supabase
      .from('tasks')
      .update({
        status: 'EXECUTED',
        execution_result: executionResult,
        updated_at: new Date().toISOString(),
      })
      .eq('id', task_id);

    // 담당 팀장 말풍선 업데이트
    if (task.reviewer_leader) {
      await supabase
        .from('staff_status')
        .update({
          status: 'WORKING',
          bubble_text: '대표님 승인 건 실행 완료!',
          updated_at: new Date().toISOString(),
        })
        .eq('id', task.reviewer_leader);
    }

    return new Response(JSON.stringify({ ok: true, execution_result: executionResult }), {
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }
});
