/**
 * Goongdy Company (궁디컴퍼니) 메인 컨트롤러 (Vanilla JS ES Module)
 * - PC/모바일 4대 탭 제어, 대표 Auth, 게스트 모드(?guest=CODE), Realtime 동기화
 * - 09:00 아침 회의 트리거, 보고서 최종 승인/반려, HTML 원클릭 복사, 뉴스 4단계 분류
 */

import { CONFIG, isSupabaseConfigured } from './config.js';
import { getSupabase, DEMO_DATA } from './supabase-client.js';
import { GoongdyOfficeCanvas } from './office-canvas.js';

const state = {
  supabase: null,
  isDemo: true,
  user: null,
  guestName: null,
  isNightMode: false,
  staff: [],
  tasks: [],
  securityLogs: [],
  guestPasses: [],
  newsTriage: [],
  companyAssets: [],
  departmentLogs: [],
  activeDeptRoom: null,
  activeReportFilter: 'PENDING_CEO',
  activeChatTarget: 'kang_siwoo',
  huddleLogs: [],
  chatHistory: {
    kang_siwoo: [{ sender: 'ai', message: '대표님, 마케팅팀장 강시우입니다. 25Hz와 「귀신은 과학이다」 유입·전환 기획 논의를 시작할까요?' }],
    han_doyoon: [{ sender: 'ai', message: '대표님, 비즈니스팀장 한도윤입니다. 음악왕 출시 및 차기작/웹서비스 수익화 방향을 말씀해 주세요.' }],
    choi_jinhyuk: [{ sender: 'ai', message: '대표님, 인사총무팀장 최진혁입니다. API 무료 한도, 저작권, 일정 통제 현황 보고드릴 준비가 되어 있습니다.' }],
  },
};

const TARGET_LABELS = {
  kang_siwoo: '강시우 (마케팅팀장)',
  han_doyoon: '한도윤 (비즈니스팀장)',
  choi_jinhyuk: '최진혁 (인사총무팀장)',
};

const TARGET_AVATARS = {
  kang_siwoo: '📣',
  han_doyoon: '💼',
  choi_jinhyuk: '🛡️',
};

let officeCanvas = null;
let cctvCanvas = null;

// ============================================================================
// 초기화
// ============================================================================
async function init() {
  initTheme();

  officeCanvas = new GoongdyOfficeCanvas(document.getElementById('officeCanvas'), {
    onSelectStaff: (staff) => {
      showToast(`${staff.name} (${staff.position_title}): "${staff.bubble_text || '대기 중'}"`);
    },
    onRoomClick: (room) => {
      openCctvPopup(room.id);
    },
  });
  officeCanvas.start();

  cctvCanvas = new GoongdyOfficeCanvas(document.getElementById('cctvCanvas'), {
    isPopup: true,
    onSelectStaff: (staff) => {
      showToast(`${staff.name} (${staff.position_title}): "${staff.bubble_text || '대기 중'}"`);
    },
  });

  // 현재 KST 시간 기준 주간/야간 모드 자동 판별
  const kstHour = Number(
    new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', hour12: false }).format(new Date())
  );
  state.isNightMode = kstHour < CONFIG.WORK_HOURS.START || kstHour >= CONFIG.WORK_HOURS.END;
  officeCanvas.setNightMode(state.isNightMode);
  updateNightButtonLabel();
  startClock();

  bindNavigation();
  bindModals();
  bindActions();

  // URL 게스트 초대 코드 확인 (?guest=GOONGDY-VIP)
  const params = new URLSearchParams(window.location.search);
  const guestCode = params.get('guest');

  state.supabase = await getSupabase();
  state.isDemo = !state.supabase;

  if (state.isDemo) {
    document.getElementById('modeBadge').textContent = '🧪 미리보기 모드 (config.js에 Supabase 연결 전)';
    state.staff = structuredClone(DEMO_DATA.staff);
    state.tasks = structuredClone(DEMO_DATA.tasks);
    state.securityLogs = structuredClone(DEMO_DATA.securityLogs);
    state.guestPasses = structuredClone(DEMO_DATA.guestPasses);
    state.newsTriage = structuredClone(DEMO_DATA.newsTriage);
    state.companyAssets = structuredClone(DEMO_DATA.companyAssets);

    if (guestCode) {
      activateGuestMode(guestCode === 'GOONGDY-VIP' ? '테스트 손님' : `방문자(${guestCode})`);
    }
    renderAll();
    loadBriefingArchive();
    return;
  }

  // 실제 Supabase 모드
  document.getElementById('modeBadge').textContent = '🟢 실시간 운영 중';

  if (guestCode) {
    const { data, error } = await state.supabase.rpc('verify_guest_pass', {
      p_invite_code: guestCode,
      p_client_info: navigator.userAgent.slice(0, 80),
    });
    if (!error && data?.valid) {
      activateGuestMode(data.guest_name);
    } else {
      showToast('⚠️ 유효하지 않은 손님 초대 코드입니다. 경비 초소에서 차단되었습니다.');
      activateGuestMode(null, true);
    }
  } else {
    const { data: { session } } = await state.supabase.auth.getSession();
    state.user = session?.user || null;
    updateAuthUi();
  }

  await fetchLiveData();
  subscribeRealtime();
  loadBriefingArchive();
}

function activateGuestMode(guestName, blocked = false) {
  state.guestName = guestName;
  document.querySelectorAll('.ceo-only').forEach((el) => el.classList.add('hidden'));
  document.getElementById('authBtn').classList.add('hidden');

  const banner = document.getElementById('guestBanner');
  banner.classList.remove('hidden');

  if (blocked) {
    document.getElementById('guestWelcomeText').textContent = '미등록 방문자 접근이 차단되었습니다.';
  } else {
    document.getElementById('guestWelcomeText').textContent = `${guestName}님, Goongdy Company에 오신 걸 환영합니다!`;
    officeCanvas.setGuestMode(guestName);
  }
}

// ============================================================================
// 데이터 조회 & 실시간 구독
// ============================================================================
async function fetchLiveData() {
  if (!state.supabase) return;

  const { data: staff } = await state.supabase.from('staff_status').select('*').order('id');
  if (staff) state.staff = staff;

  if (state.user && !state.guestName) {
    const [tasksRes, logsRes, passesRes, newsRes, booksRes, briefingsRes, chatsRes, assetsRes, deptLogsRes] = await Promise.all([
      state.supabase.from('tasks').select('*').order('created_at', { ascending: false }).limit(50),
      state.supabase.from('security_logs').select('*').order('created_at', { ascending: false }).limit(30),
      state.supabase.from('guest_passes').select('*').order('created_at', { ascending: false }),
      state.supabase.from('news_triage').select('*').order('created_at', { ascending: false }).limit(20),
      state.supabase.from('book_manuscripts').select('*').order('chapter_num', { ascending: true }),
      state.supabase.from('daily_briefings').select('*').order('briefing_date', { ascending: false }).limit(5),
      state.supabase.from('chat_messages').select('target_staff_id, sender, message, created_at').order('created_at', { ascending: true }).limit(150),
      state.supabase.from('company_assets').select('*').order('priority', { ascending: true }),
      state.supabase.from('department_logs').select('*').order('created_at', { ascending: true }).limit(200),
    ]);

    if (tasksRes.data) state.tasks = tasksRes.data;
    if (logsRes.data) state.securityLogs = logsRes.data;
    if (passesRes.data) state.guestPasses = passesRes.data;
    if (newsRes.data) state.newsTriage = newsRes.data;
    if (booksRes.data) renderManuscripts(booksRes.data);
    if (assetsRes.data) state.companyAssets = assetsRes.data;
    if (deptLogsRes.data) state.departmentLogs = deptLogsRes.data;
    if (briefingsRes.data) {
      state.huddleLogs = briefingsRes.data;
      renderHuddleLogs();
    }
    if (chatsRes.data && chatsRes.data.length > 0) {
      const grouped = { kang_siwoo: [], han_doyoon: [], choi_jinhyuk: [] };
      for (const row of chatsRes.data) {
        if (grouped[row.target_staff_id]) {
          grouped[row.target_staff_id].push({ sender: row.sender, message: row.message, created_at: row.created_at });
        }
      }
      for (const key of Object.keys(grouped)) {
        if (grouped[key].length > 0) {
          state.chatHistory[key] = grouped[key];
        }
      }
    }
  }

  renderAll();
}

function subscribeRealtime() {
  if (!state.supabase) return;

  state.supabase
    .channel('goongdy-live')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'staff_status' }, () => fetchLiveData())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, () => fetchLiveData())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'department_logs' }, () => fetchLiveData())
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'security_logs' }, () => fetchLiveData())
    .subscribe();
}

// ============================================================================
// UI 렌더링
// ============================================================================
function getEffectiveStaffList() {
  return state.staff.map((s) => {
    // 경비원·야간당직은 상시 역할 유지
    if (s.role === 'security' || s.role === 'night_watch') return s;

    // 실제 진행 중인 태스크와 연결된 직원만 근무 상태 표시 (가짜 시드 멘트 원천 차단)
    const memberResearch = state.tasks.find(
      (t) => t.assigned_member === s.id && ['RESEARCHING', 'DRAFTING'].includes(t.status)
    );
    if (memberResearch) {
      return { ...s, status: 'WORKING', bubble_text: '웹 자료조사 중...' };
    }

    const memberRevision = state.tasks.find(
      (t) => t.assigned_member === s.id && t.status === 'REVISION_NEEDED'
    );
    if (memberRevision) {
      return { ...s, status: 'WORKING', bubble_text: '반려 내용 수정 중...' };
    }

    const leaderReview = state.tasks.find(
      (t) => t.reviewer_leader === s.id && t.status === 'LEADER_REVIEW'
    );
    if (leaderReview) {
      return { ...s, status: 'WORKING', bubble_text: '1차 초안 검수 중...' };
    }

    const leaderPending = state.tasks.find(
      (t) => t.reviewer_leader === s.id && t.status === 'PENDING_CEO'
    );
    if (leaderPending) {
      return { ...s, status: 'REVIEWING', bubble_text: '결재 대기 중!' };
    }

    if (s.status === 'MEETING') return s;
    return { ...s, status: 'IDLE', bubble_text: '업무 대기 중' };
  });
}

function triggerWorkerAsync(payload = {}) {
  if (state.isDemo || !state.supabase) return;
  state.supabase.functions
    .invoke('task-worker', { body: payload })
    .then(() => fetchLiveData())
    .catch((err) => console.warn('task-worker async trigger:', err));
}

function renderAll() {
  const effectiveStaff = getEffectiveStaffList();
  officeCanvas.setStaffData(effectiveStaff);
  if (cctvCanvas) {
    cctvCanvas.setStaffData(effectiveStaff);
    cctvCanvas.setNightMode(state.isNightMode);
    cctvCanvas.setGuestMode(state.guestName);
  }
  renderStaffGrid(effectiveStaff);
  renderSecurityLogs();
  renderReports();
  renderChatMessages();
  renderNewsTriage();
  renderGuestPasses();
  renderCompanyAssets();
  renderDeptChatList();
  if (state.activeDeptRoom) renderDeptRoomMessages();
}

function renderStaffGrid(staffSource = getEffectiveStaffList()) {
  const container = document.getElementById('staffGrid');
  const groups = [
    { title: '📣 마케팅팀', roomId: 'marketing', match: (s) => s.department === '마케팅팀' },
    { title: '💼 비즈니스팀', roomId: 'business', match: (s) => s.department === '비즈니스팀' },
    { title: '🛡️ 인사총무팀', roomId: 'hr', match: (s) => s.department === '인사총무팀' },
    { title: '🌙 특수 운영 (야간당직 · 보안)', roomId: 'lobby', match: (s) => s.role === 'night_watch' || s.role === 'security' },
  ];

  container.innerHTML = groups
    .map((g) => {
      const members = staffSource.filter(g.match);
      return `
      <div class="dept-box">
        <div class="dept-box-header">
          <span>${g.title} (${members.length}명)</span>
          <button class="btn btn-sm btn-outline dept-zoom-btn" data-room="${g.roomId}">📹 CCTV 확대</button>
        </div>
        <div class="dept-box-members">
          ${members
            .map(
              (s) => `
              <div class="staff-card">
                <div class="staff-card-top">
                  <strong>${s.name} <small style="color:#94a3b8">${s.position_title}</small></strong>
                  <span class="status-pill status-${s.status}">${formatStatusKr(s.status)}</span>
                </div>
                <div style="font-size:11px;color:#94a3b8;">${s.engine}</div>
                <div class="staff-bubble-preview">💬 ${escapeHtml(s.bubble_text || '대기 중')}</div>
              </div>`
            )
            .join('')}
        </div>
      </div>`;
    })
    .join('');

  container.querySelectorAll('.dept-zoom-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      openCctvPopup(btn.dataset.room);
    });
  });
}

function renderHuddleLogs() {
  const el = document.getElementById('huddleLogView');
  if (!el) return;
  if (!state.huddleLogs.length) return;

  el.innerHTML = state.huddleLogs
    .map((b) => {
      const lines = Array.isArray(b.morning_huddle_log)
        ? b.morning_huddle_log.map((d) => `• <strong>${escapeHtml(d.speaker)}</strong>: ${escapeHtml(d.line)}`).join('<br/>')
        : '회의록 없음';
      return `<div class="log-item"><strong>📅 ${b.briefing_date} 아침 회의록</strong><br/>${lines}</div>`;
    })
    .join('');
}

function renderSecurityLogs() {
  const el = document.getElementById('securityLogList');
  if (!el) return;
  if (!state.securityLogs.length) {
    el.innerHTML = '<p class="hint">기록된 보안 로그가 없습니다.</p>';
    return;
  }
  el.innerHTML = state.securityLogs
    .map(
      (l) => `
      <div class="log-item ${l.event_type}">
        <strong>[${l.event_type}]</strong> ${escapeHtml(l.visitor_name || '')}
        <span style="color:#94a3b8">(${formatDateTime(l.created_at)})</span><br/>
        ${escapeHtml(l.guard_comment || '')}
      </div>`
    )
    .join('');
}

function renderReports() {
  const pendingCount = state.tasks.filter((t) => t.status === 'PENDING_CEO').length;
  const badge = document.getElementById('pendingBadge');
  badge.textContent = String(pendingCount);
  badge.classList.toggle('hidden', pendingCount === 0);
  const mobPending = document.getElementById('mobilePendingBadge');
  if (mobPending) {
    mobPending.textContent = String(pendingCount);
    mobPending.classList.toggle('hidden', pendingCount === 0);
  }

  const filtered = state.tasks.filter((t) => {
    if (state.activeReportFilter === 'PENDING_CEO') return t.status === 'PENDING_CEO';
    if (state.activeReportFilter === 'IN_PROGRESS') return ['ASSIGNED', 'RESEARCHING', 'DRAFTING', 'LEADER_REVIEW', 'REVISION_NEEDED'].includes(t.status);
    if (state.activeReportFilter === 'APPROVED') return ['APPROVED', 'EXECUTED'].includes(t.status);
    return t.status === 'REJECTED';
  });

  const container = document.getElementById('reportList');
  if (!filtered.length) {
    container.innerHTML = '<div class="k-row"><div class="k-avatar">📋</div><div class="k-col"><span class="k-sender">결재 안내</span><div class="k-bubble other">해당 상태의 보고서가 없습니다.</div></div></div>';
    return;
  }

  container.innerHTML = filtered
    .map((t) => {
      const leaderId = t.reviewer_leader || 'kang_siwoo';
      const avatar = TARGET_AVATARS[leaderId] || '📋';
      const leaderName = TARGET_LABELS[leaderId] || t.department;
      const ceoReply =
        t.status === 'APPROVED' || t.status === 'EXECUTED'
          ? `<div class="k-row me">
              <div class="k-col">
                <div class="k-bubble-wrap">
                  <div class="k-bubble me">✅ 최종 승인했습니다.${t.execution_result ? `<br/><small>${escapeHtml(t.execution_result)}</small>` : ''}</div>
                  <span class="k-time">${formatTimeShort(t.updated_at || t.created_at)}</span>
                </div>
              </div>
            </div>`
          : t.status === 'REJECTED'
          ? `<div class="k-row me">
              <div class="k-col">
                <div class="k-bubble-wrap">
                  <div class="k-bubble me">↩️ 반려했습니다.${t.ceo_feedback ? `<br/><small>사유: ${escapeHtml(t.ceo_feedback)}</small>` : ''}</div>
                  <span class="k-time">${formatTimeShort(t.updated_at || t.created_at)}</span>
                </div>
              </div>
            </div>`
          : '';

      return `
      <div class="k-row" data-id="${t.id}">
        <div class="k-avatar">${avatar}</div>
        <div class="k-col" style="max-width:86%;">
          <span class="k-sender">${escapeHtml(leaderName)}</span>
          <div class="k-bubble-wrap">
            <div class="k-bubble other k-report-card">
              <div class="k-report-title">${escapeHtml(t.title)}</div>
              <div class="k-report-tags">
                <span class="tag-pill">${escapeHtml(t.asset_category)}</span>
                <span class="status-pill status-${t.status === 'PENDING_CEO' ? 'REVIEWING' : 'WORKING'}">${formatStatusKr(t.status)}</span>
                ${t.proposed_asset_update?.asset_id ? `<span class="auto-apply-badge">🔄 승인 시 자산 자동 반영</span>` : ''}
              </div>
              <div class="k-report-snippet">${renderMarkdown(t.member_draft || '초안 작성 중...')}</div>
              ${t.leader_review ? `<div class="k-report-review"><strong>1차 검수:</strong> ${renderMarkdown(t.leader_review)}</div>` : ''}
              <div class="k-bubble-actions">
                <button class="btn btn-sm btn-primary open-artifact-btn" data-id="${t.id}">📄 크게 보기</button>
                ${t.html_payload ? `<button class="btn btn-sm btn-outline copy-html-btn" data-id="${t.id}">📋 HTML 복사</button>` : ''}
                ${
                  t.status === 'PENDING_CEO'
                    ? `<button class="btn btn-sm btn-success approve-btn" data-id="${t.id}">✅ 승인</button>
                       <button class="btn btn-sm btn-danger reject-btn" data-id="${t.id}">↩️ 반려</button>`
                    : ''
                }
              </div>
            </div>
            <span class="k-time">${formatTimeShort(t.created_at)}</span>
          </div>
        </div>
      </div>
      ${ceoReply}`;
    })
    .join('');

  container.querySelectorAll('.open-artifact-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const task = state.tasks.find((t) => t.id === btn.dataset.id);
      if (task) openArtifactViewerFromTask(task);
    });
  });

  container.querySelectorAll('.copy-html-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const task = state.tasks.find((t) => t.id === btn.dataset.id);
      if (task?.html_payload) {
        navigator.clipboard.writeText(task.html_payload);
        showToast('📋 인라인 CSS 블로그 HTML이 클립보드에 복사되었습니다!');
      }
    });
  });

  container.querySelectorAll('.approve-btn').forEach((btn) => {
    btn.addEventListener('click', () => handleDecision(btn.dataset.id, 'APPROVED'));
  });

  container.querySelectorAll('.reject-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const reason = prompt('반려 사유 및 수정 지시 사항을 입력하세요:');
      if (reason !== null) handleDecision(btn.dataset.id, 'REJECTED', reason);
    });
  });
}

async function handleDecision(taskId, decision, feedback = '') {
  const taskObj = state.tasks.find((item) => item.id === taskId);

  if (state.isDemo) {
    if (!taskObj) return;
    taskObj.status = decision === 'APPROVED' ? 'EXECUTED' : 'REVISION_NEEDED';
    taskObj.ceo_feedback = feedback;
    renderReports();
    showToast(decision === 'APPROVED' ? '✅ 최종 승인 및 실행 완료!' : '↩️ 반려 지시가 부서톡에 전달되었습니다.');
    return;
  }

  // 반려 시: REVISION_NEEDED 전환 + 부서톡에 [대표 반려 지시] 자동 등록 -> 다음 워커 주기에 팀원 재수정
  if (decision === 'REJECTED') {
    await state.supabase
      .from('tasks')
      .update({
        status: 'REVISION_NEEDED',
        ceo_feedback: feedback || '대표님 반려 — 내용 보완 후 재상신 바랍니다.',
        updated_at: new Date().toISOString(),
      })
      .eq('id', taskId);

    if (taskObj?.department) {
      const deptLeaders = {
        마케팅팀: { id: 'kang_siwoo', name: '강시우' },
        비즈니스팀: { id: 'han_doyoon', name: '한도윤' },
        인사총무팀: { id: 'choi_jinhyuk', name: '최진혁' },
      };
      const leader = deptLeaders[taskObj.department] || { id: 'kang_siwoo', name: '팀장' };

      await state.supabase.from('department_logs').insert([
        {
          department: taskObj.department,
          task_id: taskId,
          sender_id: 'ceo',
          sender_name: '대표',
          sender_role: '대표',
          message_type: 'REJECT',
          content: `🚨 **[대표 반려 지시] ${taskObj.title}**\n${feedback || '내용을 보완하여 재상신해 주세요.'}`,
          is_read: true,
        },
        {
          department: taskObj.department,
          task_id: taskId,
          sender_id: leader.id,
          sender_name: leader.name,
          sender_role: '팀장',
          message_type: 'REVISION',
          content: '네, 대표님! 반려 내용 확인했습니다. 담당 팀원과 바로 자료 조사 및 보완 작업에 착수하겠습니다.',
          is_read: false,
        },
      ]);
    }
    // 백그라운드 워커 즉시 비동기 기동 (await 없이 실행)
    triggerWorkerAsync({ task_id: taskId });
    showToast('↩️ 반려 접수 완료! 담당 팀원이 즉시 보완 작업에 착수했습니다. [부서톡]에서 확인하세요.');
    await fetchLiveData();
    return;
  }

  await state.supabase
    .from('tasks')
    .update({ status: 'APPROVED', ceo_feedback: feedback, updated_at: new Date().toISOString() })
    .eq('id', taskId);

  showToast('✅ 최종 승인 완료! 실행 파이프라인을 호출합니다...');
  await state.supabase.functions.invoke('execute-approved', { body: { task_id: taskId } });
  await fetchLiveData();
}

// ============================================================================
// 채팅 & 뉴스 4단계 분류
// ============================================================================
function renderChatMessages() {
  const list = state.chatHistory[state.activeChatTarget] || [];
  const box = document.getElementById('chatMessages');
  const avatar = TARGET_AVATARS[state.activeChatTarget] || '💬';
  const senderName = TARGET_LABELS[state.activeChatTarget] || '팀장';

  box.innerHTML = list
    .map((m, idx) => {
      if (m.sender === 'ai') {
        return `
        <div class="k-row">
          <div class="k-avatar">${avatar}</div>
          <div class="k-col">
            <span class="k-sender">${escapeHtml(senderName)}</span>
            <div class="k-bubble-wrap">
              <div class="k-bubble other">
                <div>${renderMarkdown(m.message)}</div>
                <div class="msg-actions">
                  <button type="button" class="btn btn-sm btn-outline open-chat-artifact-btn" data-idx="${idx}">📄 크게 보기</button>
                </div>
              </div>
              <span class="k-time">${formatTimeShort(m.created_at)}</span>
            </div>
          </div>
        </div>`;
      }
      return `
      <div class="k-row me">
        <div class="k-col">
          <div class="k-bubble-wrap">
            <div class="k-bubble me">${escapeHtml(m.message)}</div>
            <span class="k-time">${formatTimeShort(m.created_at)}</span>
          </div>
        </div>
      </div>`;
    })
    .join('');

  box.querySelectorAll('.open-chat-artifact-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = list[Number(btn.dataset.idx)];
      if (!item) return;
      const htmlMatch = item.message.match(/```html\s*([\s\S]*?)```/i);
      const extractedHtml = htmlMatch ? htmlMatch[1].trim() : null;
      openArtifactViewer({
        title: `${TARGET_LABELS[state.activeChatTarget] || 'AI'} 답변 산출물`,
        deliverable_type: extractedHtml ? 'HTML' : 'TEXT',
        text: item.message,
        html: extractedHtml,
        media_urls: [],
        file_name: `${state.activeChatTarget}_산출물.${extractedHtml ? 'html' : 'md'}`,
      });
    });
  });
  box.scrollTop = box.scrollHeight;
}

function renderNewsTriage() {
  const el = document.getElementById('newsTriageList');
  if (!el) return;
  el.innerHTML = state.newsTriage
    .map(
      (n) => `
      <div class="triage-item">
        <strong>${escapeHtml(n.title)}</strong><br/>
        <span>${escapeHtml(n.coo_analysis || n.tier)}</span>
      </div>`
    )
    .join('');
}

function renderGuestPasses() {
  const el = document.getElementById('guestPassList');
  if (!el) return;
  const baseUrl = `${window.location.origin}${window.location.pathname}`;
  el.innerHTML = state.guestPasses
    .map(
      (g) => `
      <div class="guest-pass-item">
        <div><strong>${escapeHtml(g.guest_name)}</strong><br/><code>${g.invite_code}</code></div>
        <button class="btn btn-sm btn-outline copy-guest-btn" data-url="${baseUrl}?guest=${g.invite_code}">링크 복사</button>
      </div>`
    )
    .join('');

  el.querySelectorAll('.copy-guest-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigator.clipboard.writeText(btn.dataset.url);
      showToast('🎟️ 손님 초대 링크가 복사되었습니다!');
    });
  });
}

function renderManuscripts(rows) {
  const el = document.getElementById('manuscriptList');
  if (!el || !rows?.length) return;
  el.innerHTML = rows
    .map(
      (r) => `
      <div class="asset-item tier1">
        <span class="tag">${r.chapter_num}장</span>
        <strong>${escapeHtml(r.chapter_title)}</strong>
        <span>${r.status} · ${r.content.length}자</span>
      </div>`
    )
    .join('');
}

// ============================================================================
// GitHub 야간 브리핑 아카이브 (캐시 우회 ?t= 적용)
// ============================================================================
async function loadBriefingArchive() {
  const select = document.getElementById('briefingDateSelect');
  const viewer = document.getElementById('briefingContentView');
  const ts = Date.now();

  try {
    const isGitHubConfigured =
      CONFIG.GITHUB_OWNER && !CONFIG.GITHUB_OWNER.includes('YOUR_GITHUB');
    const indexUrl = isGitHubConfigured
      ? `https://raw.githubusercontent.com/${CONFIG.GITHUB_OWNER}/${CONFIG.GITHUB_REPO}/${CONFIG.GITHUB_BRANCH}/briefing/index.json?t=${ts}`
      : `./briefing/index.json?t=${ts}`;

    const res = await fetch(indexUrl);
    if (!res.ok) throw new Error('index.json 로드 실패');
    const indexData = await res.json();
    const list = indexData.briefings || [];

    select.innerHTML = list
      .map((b) => `<option value="${b.file}">${b.date} — ${b.summary || b.file}</option>`)
      .join('');

    const loadFile = async (filePath) => {
      const mdUrl = isGitHubConfigured
        ? `https://raw.githubusercontent.com/${CONFIG.GITHUB_OWNER}/${CONFIG.GITHUB_REPO}/${CONFIG.GITHUB_BRANCH}/${filePath}?t=${Date.now()}`
        : `./${filePath}?t=${Date.now()}`;
      const mdRes = await fetch(mdUrl);
      viewer.textContent = mdRes.ok ? await mdRes.text() : '파일을 불러올 수 없습니다.';
    };

    if (list.length) {
      await loadFile(list[0].file);
      select.onchange = () => loadFile(select.value);
    } else {
      viewer.textContent = '아직 누적된 야간 브리핑이 없습니다.';
    }
  } catch {
    viewer.textContent =
      '🌙 야간 브리핑(briefing/2026-12-14.md)을 GitHub Pages에 업로드하면 날짜별 누적 아카이브가 자동 표시됩니다.';
  }
}

// ============================================================================
// 이벤트 바인딩
// ============================================================================
function bindNavigation() {
  document.querySelectorAll('.nav-btn[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      document.querySelectorAll('.nav-btn[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tab}`));
    });
  });

  document.querySelectorAll('#reportFilters .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('#reportFilters .chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      state.activeReportFilter = chip.dataset.filter;
      renderReports();
    });
  });

  document.querySelectorAll('#cctvBar .cctv-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      openCctvPopup(btn.dataset.room);
    });
  });

  document.querySelectorAll('#cctvModalSwitcher .cctv-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      openCctvPopup(btn.dataset.room);
    });
  });

  document.querySelectorAll('#chatTargets .target-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#chatTargets .target-pill').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.activeChatTarget = btn.dataset.target;
      document.getElementById('activeChatTitle').textContent = TARGET_LABELS[state.activeChatTarget];
      document.getElementById('activeChatAvatar').textContent = TARGET_AVATARS[state.activeChatTarget] || '💬';
      renderChatMessages();
    });
  });
}

function bindModals() {
  document.querySelectorAll('.close-modal').forEach((btn) => {
    btn.addEventListener('click', () => {
      const modal = btn.closest('.modal');
      modal.classList.add('hidden');
      if (modal.id === 'cctvModal' && cctvCanvas) {
        cctvCanvas.stop();
      }
    });
  });

  document.getElementById('themeToggleBtn').addEventListener('click', toggleTheme);

  document.getElementById('authBtn').addEventListener('click', async () => {
    if (state.user && state.supabase) {
      await state.supabase.auth.signOut();
      state.user = null;
      updateAuthUi();
      showToast('로그아웃 되었습니다.');
      return;
    }
    document.getElementById('loginModal').classList.remove('hidden');
  });

  document.getElementById('guestModalBtn').addEventListener('click', () => {
    document.getElementById('guestModal').classList.remove('hidden');
  });

  document.getElementById('convertTaskBtn').addEventListener('click', () => {
    document.getElementById('taskModal').classList.remove('hidden');
  });
}

function bindActions() {
  // 야간 당직 모드 수동 전환 테스트
  document.getElementById('toggleNightBtn').addEventListener('click', () => {
    state.isNightMode = !state.isNightMode;
    officeCanvas.setNightMode(state.isNightMode);
    if (state.isDemo) {
      state.staff.forEach((s) => {
        if (s.role === 'night_watch') {
          s.status = state.isNightMode ? 'NIGHT_WATCH' : 'OFF_DUTY';
          s.bubble_text = state.isNightMode
            ? '야간 당직 가동! 해외 피드백 실시간 관제 중'
            : '18:00 야간 당직 대기 중';
        }
      });
      renderStaffGrid();
    }
    updateNightButtonLabel();
  });

  // 사무실 상단 [⚡ 전 부서 자율업무 가동] 버튼
  document.getElementById('autoDispatchAllBtn').addEventListener('click', async () => {
    if (state.isDemo) return showToast('실시간 연결 후 전 부서 자율업무가 가동됩니다.');
    showToast('⚡ 마케팅·비즈니스·인사총무 팀장이 1군 자산을 점검해 금일 과제를 자율 배정 중입니다...');
    const { data, error } = await state.supabase.functions.invoke('ai-orchestrator', {
      body: { action: 'auto_dispatch_all' },
    });
    if (error || data?.error) {
      showToast(`⚠️ 자율업무 가동 실패: ${await extractFunctionError(data, error)}`);
      return;
    }
    const created = data?.tasks || [];
    created.forEach((t, idx) => {
      setTimeout(() => triggerWorkerAsync({ task_id: t.id }), idx * 2000);
    });
    showToast(`✅ 전 부서 자율업무 ${created.length}건 착수 완료! [사무실]과 [부서톡]에서 실시간 확인하세요.`);
    await fetchLiveData();
  });

  // 09:00 아침 회의 실행 (팀원 3인 회의실 집합 + 1회 통합 호출)
  document.getElementById('runHuddleBtn').addEventListener('click', async () => {
    if (state.isDemo) {
      state.isNightMode = false;
      officeCanvas.setNightMode(false);
      updateNightButtonLabel();
      ['yoon_haneul', 'oh_jihoon', 'cho_eunbi'].forEach((id) => {
        const s = state.staff.find((x) => x.id === id);
        if (s) {
          s.status = 'MEETING';
          s.bubble_text = '09:00 아침 회의 중! 오늘 브리핑 반영 액션 도출';
        }
      });
      renderAll();
      showToast('☀️ 팀원 3인(윤하늘·오지훈·조은비)이 회의실에 모여 아침 회의를 시작했습니다!');
      return;
    }

    showToast('☀️ 아침 회의 Edge Function(1회 통합 호출)을 실행 중입니다...');
    const { data, error } = await state.supabase.functions.invoke('morning-huddle', { body: {} });
    if (error || data?.error) {
      const detail = await extractFunctionError(data, error);
      showToast(`⚠️ 아침 회의 실패: ${detail}`);
    } else {
      showToast('✅ 아침 회의 완료! 회의록 및 부서별 보고서가 [보고 & 결재] 탭에 상신되었습니다.');
      await fetchLiveData();
    }
  });

  // 대표 로그인
  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.isDemo) {
      document.getElementById('loginModal').classList.add('hidden');
      showToast('🧪 현재 미리보기 모드입니다. config.js 연결 후 실제 로그인이 작동합니다.');
      return;
    }
    const email = document.getElementById('loginEmail').value;
    const password = document.getElementById('loginPassword').value;
    const { data, error } = await state.supabase.auth.signInWithPassword({ email, password });
    if (error) {
      await state.supabase.rpc('log_security_event', {
        p_event_type: 'LOGIN_FAIL',
        p_visitor_name: email,
        p_client_info: navigator.userAgent.slice(0, 80),
        p_guard_comment: `충성! 미확인 로그인 실패(${email})가 감지되어 차단했습니다.`,
      });
      showToast('⚠️ 로그인 실패! 경비원 이철수가 보안 로그에 기록했습니다.');
      return;
    }
    state.user = data.user;
    await state.supabase.rpc('log_security_event', {
      p_event_type: 'LOGIN_SUCCESS',
      p_visitor_name: '대표 (CEO)',
      p_client_info: navigator.userAgent.slice(0, 80),
      p_guard_comment: '충성! 대표님 출근 확인되었습니다.',
    });
    updateAuthUi();
    document.getElementById('loginModal').classList.add('hidden');
    showToast('✅ 대표님 출근 완료!');
    await fetchLiveData();
  });

  // 1:1 채팅 전송
  document.getElementById('chatForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('chatInput');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';

    const target = state.activeChatTarget;
    state.chatHistory[target] = state.chatHistory[target] || [];
    state.chatHistory[target].push({ sender: 'ceo', message: text });
    renderChatMessages();

    if (state.isDemo) {
      state.chatHistory[target].push({
        sender: 'ai',
        message: `[미리보기 응답] "${text}" 내용을 이윤 추구 관점에서 검토했습니다. 상단의 [📌 업무 지시로 전환] 버튼을 눌러 팀원에게 바로 하달하시겠습니까?`,
      });
      renderChatMessages();
      return;
    }

    const { data, error } = await state.supabase.functions.invoke('ai-orchestrator', {
      body: { action: 'chat', target_staff_id: target, message: text },
    });
    if (error || data?.error) {
      const detail = await extractFunctionError(data, error);
      state.chatHistory[target].push({
        sender: 'ai',
        message: `⚠️ AI 응답 호출 실패\n[상세 원인] ${detail}`,
      });
    } else {
      state.chatHistory[target].push({
        sender: 'ai',
        message: data.reply,
        created_at: new Date().toISOString(),
      });
      if (data.dispatched_task?.id) {
        triggerWorkerAsync({ task_id: data.dispatched_task.id });
        showToast(`⚡ 팀장이 [${data.dispatched_task.title}] 업무를 자율 배정하고 즉시 착수했습니다! ([부서톡] 확인)`);
        fetchLiveData();
      }
    }
    renderChatMessages();
  });

  // 뉴스·이슈 기록 저장 (나이사 논의 결과 수동 기록 — API 미소모)
  document.getElementById('triageNewsBtn').addEventListener('click', async () => {
    const title = document.getElementById('newsTitleInput').value.trim();
    const tier = document.getElementById('newsTierSelect').value;
    const content = document.getElementById('newsContentInput').value.trim();
    if (!title || !content) return showToast('뉴스 제목과 내용을 입력해 주세요.');

    const tierPrefix = {
      IMMEDIATE: '🟢 바로적용',
      LATER: '🟡 추후 적용',
      REFERENCE: '⚪ 참고',
      DISCARD: '🔴 버릴것',
    }[tier];
    const analysis = `[나이사 논의 기록] ${tierPrefix} — ${content}`;

    if (state.isDemo) {
      state.newsTriage.unshift({ id: 'nt-' + Date.now(), title, tier, coo_analysis: analysis });
      renderNewsTriage();
    } else {
      await state.supabase.from('news_triage').insert({
        title,
        raw_content: content,
        tier,
        coo_analysis: analysis,
      });
      await fetchLiveData();
    }
    document.getElementById('newsTitleInput').value = '';
    document.getElementById('newsContentInput').value = '';
    showToast(`💾 뉴스가 [${tierPrefix}] 등급으로 저장되었습니다!`);
  });

  // 신규 업무 지시 하달
  document.getElementById('taskForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = document.getElementById('taskTitle').value.trim();
    const asset_category = document.getElementById('taskAsset').value;
    const department = document.getElementById('taskDept').value;
    const instruction = document.getElementById('taskInstruction').value.trim();

    const deptMap = {
      마케팅팀: { member: 'yoon_haneul', leader: 'kang_siwoo' },
      비즈니스팀: { member: 'oh_jihoon', leader: 'han_doyoon' },
      인사총무팀: { member: 'cho_eunbi', leader: 'choi_jinhyuk' },
    };
    const { member, leader } = deptMap[department];

    if (state.isDemo) {
      state.tasks.unshift({
        id: 'demo-' + Date.now(),
        title,
        asset_category,
        department,
        assigned_member: member,
        reviewer_leader: leader,
        instruction,
        member_draft: `[${member} 초안] 대표님 지시("${instruction}")에 따른 수익화 초안 작성 완료.`,
        leader_review: `[${leader} 1차 검수 통과] 이윤 추구 기준 충족. 대표님 최종 결재 상신합니다.`,
        status: 'PENDING_CEO',
        created_at: new Date().toISOString(),
      });
      document.getElementById('taskModal').classList.add('hidden');
      e.target.reset();
      renderReports();
      showToast('📌 업무 하달 → 팀원 초안 → 팀장 1차 검수 완료! [보고 & 결재] 탭을 확인하세요.');
      return;
    }

    document.getElementById('taskModal').classList.add('hidden');
    const { data, error } = await state.supabase.functions.invoke('ai-orchestrator', {
      body: { action: 'queue_task', title, asset_category, department, assigned_member: member, reviewer_leader: leader, instruction },
    });
    e.target.reset();
    if (error || data?.error) {
      showToast(`⚠️ 업무 하달 실패: ${await extractFunctionError(data, error)}`);
    } else {
      // 백그라운드 워커 즉시 비동기 기동 (await 없이 실행)
      triggerWorkerAsync({ task_id: data?.task?.id });
      showToast('📌 업무 하달 완료! 팀장 접수 후 담당 팀원이 웹 자료조사에 착수했습니다. ([부서톡] 확인)');
    }
    await fetchLiveData();
  });

  // 손님 초대 링크 발급
  document.getElementById('guestForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('guestNameInput').value.trim();
    if (!name) return;
    const code = 'GD-' + Math.random().toString(36).substring(2, 7).toUpperCase();

    if (state.isDemo) {
      state.guestPasses.unshift({ id: 'gp-' + Date.now(), guest_name: name, invite_code: code, is_active: true });
      renderGuestPasses();
    } else {
      await state.supabase.from('guest_passes').insert({ guest_name: name, invite_code: code });
      await fetchLiveData();
    }
    document.getElementById('guestNameInput').value = '';
    showToast(`🎟️ ${name}님 초대 코드(${code})가 발급되었습니다!`);
  });

  document.getElementById('refreshBriefingsBtn').addEventListener('click', loadBriefingArchive);

  // 부서톡 뒤로가기 / 대표 한마디 / 워커 수동 1단계 실행
  document.getElementById('deptBackBtn').addEventListener('click', () => {
    state.activeDeptRoom = null;
    document.getElementById('deptChatRoomView').classList.add('hidden');
    document.getElementById('deptChatListView').classList.remove('hidden');
    renderDeptChatList();
  });

  document.getElementById('deptCommentForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('deptCommentInput');
    const text = input.value.trim();
    if (!text || !state.activeDeptRoom) return;
    input.value = '';

    const msgObj = {
      department: state.activeDeptRoom,
      sender_id: 'ceo',
      sender_name: '대표',
      sender_role: '대표',
      message_type: 'CEO_COMMENT',
      content: text,
      is_read: true,
      created_at: new Date().toISOString(),
    };

    if (state.isDemo) {
      state.departmentLogs.push(msgObj);
      renderDeptRoomMessages();
      return;
    }

    await state.supabase.from('department_logs').insert(msgObj);
    const activeDeptTask = state.tasks.find(
      (t) => t.department === state.activeDeptRoom && ['RESEARCHING', 'REVISION_NEEDED', 'LEADER_REVIEW'].includes(t.status)
    );
    // 대표 한마디 입력 시 백그라운드 워커 즉시 비동기 기동
    triggerWorkerAsync({
      task_id: activeDeptTask?.id,
      department: state.activeDeptRoom,
      ceo_comment: text,
    });
    await fetchLiveData();
  });

  // 부서톡 방 상단 [⚡ 독촉] 버튼
  document.getElementById('deptNudgeBtn').addEventListener('click', async () => {
    if (state.isDemo) return showToast('실시간 연결 후 워커 독촉이 작동합니다.');
    const deptId = state.activeDeptRoom;
    const activeTask = state.tasks.find(
      (t) => t.department === deptId && ['RESEARCHING', 'REVISION_NEEDED', 'LEADER_REVIEW'].includes(t.status)
    );
    if (!activeTask) {
      showToast(`☕ ${deptId}에 현재 진행 중인 미완료 업무가 없습니다.`);
      return;
    }
    showToast(`⚡ ${deptId} [${activeTask.title}] 작업을 즉시 독촉했습니다! 잠시 후 부서톡에 보고가 올라옵니다.`);
    triggerWorkerAsync({ task_id: activeTask.id, department: deptId });
  });

  document.getElementById('runWorkerNowBtn').addEventListener('click', async () => {
    if (state.isDemo) return showToast('실시간 연결 후 백그라운드 워커가 동작합니다.');
    showToast('⚡ 백그라운드 워커 1단계를 수동 실행 중입니다...');
    const { data, error } = await state.supabase.functions.invoke('task-worker', { body: {} });
    if (error || data?.error) {
      showToast(`⚠️ 워커 실행 오류: ${await extractFunctionError(data, error)}`);
    } else if (data?.status === 'IDLE') {
      showToast('☕ 현재 처리 대기 중인 업무가 없습니다.');
    } else {
      showToast(`✅ 워커 1단계 완료 (${data?.step})! [부서톡] 또는 [결재] 탭을 확인하세요.`);
      await fetchLiveData();
    }
  });

  // 직원 능동 제안 받기 ([아이디어 제안] + [기초정보 수정 제안] -> 결재함 상신)
  document.getElementById('proposeBtn').addEventListener('click', async () => {
    if (state.isDemo) {
      showToast('💡 실시간 연결 후 직원 능동 제안 보고가 결재함에 올라옵니다.');
      return;
    }
    showToast('💡 임직원들이 사내 자산을 검토해 제안서를 작성 중입니다...');
    const { data, error } = await state.supabase.functions.invoke('ai-orchestrator', {
      body: { action: 'propose_improvements' },
    });
    if (error || data?.error) {
      const detail = await extractFunctionError(data, error);
      showToast(`⚠️ 제안 요청 실패: ${detail}`);
      return;
    }
    showToast(`✅ 능동 제안 ${data.count || 2}건이 [결재] 탭에 상신되었습니다!`);
    await fetchLiveData();
  });

  // 사내 자산 마스터북 URL 행 추가 및 저장
  document.getElementById('addAssetUrlBtn').addEventListener('click', () => {
    appendAssetUrlRow('', '');
  });

  document.getElementById('assetForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('assetEditId').value;
    const status = document.getElementById('assetEditStatus').value;
    const core_facts = document.getElementById('assetEditFacts').value.trim();
    const missing_info = document.getElementById('assetEditMissing').value.trim() || null;

    const urls = [];
    document.querySelectorAll('#assetUrlRows .url-row').forEach((row) => {
      const label = row.querySelector('.url-label').value.trim();
      const url = row.querySelector('.url-href').value.trim();
      if (url) urls.push({ label: label || '링크', url });
    });

    if (state.isDemo) {
      const target = state.companyAssets.find((a) => a.id === id);
      if (target) Object.assign(target, { status, core_facts, missing_info, urls });
      renderCompanyAssets();
    } else {
      const { error } = await state.supabase
        .from('company_assets')
        .update({ status, core_facts, missing_info, urls, updated_at: new Date().toISOString() })
        .eq('id', id);
      if (error) {
        showToast(`⚠️ 저장 실패: ${error.message}`);
        return;
      }
      await fetchLiveData();
    }

    document.getElementById('assetModal').classList.add('hidden');
    showToast('💾 사내 자산 마스터북이 저장되었습니다! 이제 모든 AI 직원이 즉시 반영합니다.');
  });
}

// ============================================================================
// 사내 자산 UI (1줄 요약 깔끔한 카드 + 클릭 시 상세/수정 모달)
// ============================================================================
function renderCompanyAssets() {
  const el = document.getElementById('assetMasterbookList');
  if (!el) return;
  if (!state.companyAssets.length) {
    el.innerHTML = '<p class="hint">등록된 사내 자산이 없습니다.</p>';
    return;
  }

  el.innerHTML = state.companyAssets
    .map((a) => {
      const firstLine = String(a.core_facts || '').split('.')[0] || '';
      return `
      <div class="asset-card" data-asset-id="${a.id}">
        <div class="asset-card-top">
          <div>
            <span class="tag-pill">${escapeHtml(a.priority)}</span>
            <strong>${escapeHtml(a.name)}</strong>
          </div>
          <span class="status-pill status-WORKING">${escapeHtml(a.department)} · ${escapeHtml(a.status)}</span>
        </div>
        <div class="asset-summary-line">${escapeHtml(firstLine)}</div>
      </div>`;
    })
    .join('');

  el.querySelectorAll('.asset-card').forEach((card) => {
    card.addEventListener('click', () => {
      const asset = state.companyAssets.find((x) => x.id === card.dataset.assetId);
      if (asset) openAssetModal(asset);
    });
  });
}

function openAssetModal(asset) {
  document.getElementById('assetModalTitle').textContent = `🗂️ ${asset.name}`;
  document.getElementById('assetEditId').value = asset.id;
  const statusSelect = document.getElementById('assetEditStatus');
  if (![...statusSelect.options].some((o) => o.value === asset.status)) {
    const opt = document.createElement('option');
    opt.value = asset.status;
    opt.textContent = asset.status;
    statusSelect.appendChild(opt);
  }
  statusSelect.value = asset.status;
  document.getElementById('assetEditFacts').value = asset.core_facts || '';
  document.getElementById('assetEditMissing').value = asset.missing_info || '';

  const rowsEl = document.getElementById('assetUrlRows');
  rowsEl.innerHTML = '';
  const urls = Array.isArray(asset.urls) ? asset.urls : [];
  if (urls.length) {
    urls.forEach((u) => appendAssetUrlRow(u.label, u.url));
  } else {
    appendAssetUrlRow('', '');
  }
  document.getElementById('assetModal').classList.remove('hidden');
}

function appendAssetUrlRow(label = '', url = '') {
  const rowsEl = document.getElementById('assetUrlRows');
  const row = document.createElement('div');
  row.className = 'url-row';
  row.innerHTML = `
    <input type="text" class="url-label" placeholder="이름(예: 교보문고)" value="${escapeHtml(label)}" />
    <input type="url" class="url-href" placeholder="https://..." value="${escapeHtml(url)}" />
    <button type="button" class="btn btn-sm btn-danger remove-url-btn">✕</button>
  `;
  row.querySelector('.remove-url-btn').addEventListener('click', () => row.remove());
  rowsEl.appendChild(row);
}

// ============================================================================
// 산출물 전용 상세 뷰어 모달 (TEXT / HTML / IMAGE / MIXED)
// ============================================================================
function openArtifactViewerFromTask(task) {
  const hasHtml = Boolean(task.html_payload);
  const media = Array.isArray(task.media_urls) ? task.media_urls : [];
  let type = task.deliverable_type || 'TEXT';
  if (media.length && (hasHtml || task.member_draft)) type = 'MIXED';
  else if (media.length) type = 'IMAGE';
  else if (hasHtml) type = 'HTML';

  openArtifactViewer({
    taskId: task.id,
    taskStatus: task.status,
    title: task.title,
    deliverable_type: type,
    text: task.member_draft || '',
    leaderReview: task.leader_review || '',
    html: task.html_payload || null,
    media_urls: media,
    file_name: task.file_name || `${task.asset_category || 'goongdy'}_산출물.${hasHtml ? 'html' : 'md'}`,
  });
}

function openArtifactViewer(artifact) {
  const modal = document.getElementById('artifactModal');
  const badge = document.getElementById('artifactTypeBadge');
  const titleEl = document.getElementById('artifactTitle');
  const subTabs = document.getElementById('artifactSubTabs');
  const bodyEl = document.getElementById('artifactBody');
  const footerEl = document.getElementById('artifactFooter');

  const type = artifact.deliverable_type || 'TEXT';
  badge.textContent = type;
  titleEl.textContent = artifact.title || '산출물 상세 뷰어';

  const hasHtml = Boolean(artifact.html);
  const media = Array.isArray(artifact.media_urls) ? artifact.media_urls : [];

  subTabs.classList.toggle('hidden', !hasHtml);
  let activeView = hasHtml ? 'preview' : 'text';

  const renderBody = () => {
    let mediaHtml = '';
    if (media.length > 0) {
      mediaHtml = `<div class="media-grid">
        ${media
          .map(
            (m, i) => `
          <div class="media-card">
            <img src="${escapeHtml(m.url)}" alt="${escapeHtml(m.caption || '이미지')}" data-media-idx="${i}" />
            <div class="media-card-body">
              <strong>${escapeHtml(m.caption || `이미지 #${i + 1}`)}</strong>
              ${m.prompt ? `<p class="hint">프롬프트: ${escapeHtml(m.prompt)}</p>` : ''}
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <a class="btn btn-sm btn-outline" href="${escapeHtml(m.url)}" download="goongdy_image_${i + 1}.png" target="_blank" rel="noopener">⬇️ 이미지 저장</a>
                ${m.prompt ? `<button type="button" class="btn btn-sm btn-outline copy-prompt-btn" data-idx="${i}">📋 프롬프트 복사</button>` : ''}
              </div>
            </div>
          </div>`
          )
          .join('')}
      </div>`;
    }

    let mainContent = '';
    if (hasHtml && activeView === 'preview') {
      mainContent = `<div class="html-preview-frame">${artifact.html}</div>`;
    } else if (hasHtml && activeView === 'html') {
      mainContent = `<pre class="md-pre"><code>${escapeHtml(artifact.html)}</code></pre>`;
    } else {
      const reviewText = String(artifact.leaderReview || '').trim();
      const reviewBlock = reviewText
        ? `<div class="md-quote"><strong>✅ 팀장 1차 검수 의견</strong><br/>${renderMarkdown(reviewText)}</div>`
        : '';
      mainContent = `${reviewBlock}<div>${renderMarkdown(artifact.text || '(본문 없음)')}</div>`;
    }

    bodyEl.innerHTML = mediaHtml + mainContent;

    bodyEl.querySelectorAll('.media-card img').forEach((img) => {
      img.addEventListener('click', () => {
        const m = media[Number(img.dataset.mediaIdx)];
        if (!m) return;
        document.getElementById('lightboxImg').src = m.url;
        document.getElementById('lightboxCaption').textContent = m.caption || m.prompt || '';
        document.getElementById('imageLightbox').classList.remove('hidden');
      });
    });

    bodyEl.querySelectorAll('.copy-prompt-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = media[Number(btn.dataset.idx)];
        if (m?.prompt) {
          navigator.clipboard.writeText(m.prompt);
          showToast('📋 이미지 프롬프트가 복사되었습니다!');
        }
      });
    });
  };

  subTabs.querySelectorAll('.chip').forEach((chip) => {
    chip.classList.toggle('active', chip.dataset.view === activeView);
    chip.onclick = () => {
      activeView = chip.dataset.view;
      subTabs.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c.dataset.view === activeView));
      renderBody();
    };
  });

  // 대표 피드백 입력창 표시 (결재 대기 건일 때만)
  const feedbackWrap = document.getElementById('artFeedbackWrap');
  const feedbackInput = document.getElementById('artCeoFeedback');
  const isPendingApproval = Boolean(artifact.taskId && artifact.taskStatus === 'PENDING_CEO');
  feedbackWrap.classList.toggle('hidden', !isPendingApproval);
  feedbackInput.value = '';

  // 하단 1클릭 액션 버튼 구성
  const buttons = [];
  if (artifact.text) {
    buttons.push(`<button type="button" class="btn btn-sm btn-outline" id="artCopyText">📋 텍스트 복사</button>`);
    buttons.push(`<button type="button" class="btn btn-sm btn-outline" id="artDownloadMd">⬇️ .md 다운로드</button>`);
  }
  if (hasHtml) {
    buttons.push(`<button type="button" class="btn btn-sm btn-primary" id="artCopyHtml">📋 완성형 HTML 복사</button>`);
    buttons.push(`<button type="button" class="btn btn-sm btn-outline" id="artDownloadHtml">⬇️ .html 다운로드</button>`);
  }
  if (isPendingApproval) {
    buttons.push(`<button type="button" class="btn btn-sm btn-success" id="artApprove">✅ 최종 승인 및 실행</button>`);
    buttons.push(`<button type="button" class="btn btn-sm btn-danger" id="artReject">↩️ 반려</button>`);
  }
  footerEl.innerHTML = buttons.join('');

  footerEl.querySelector('#artCopyText')?.addEventListener('click', () => {
    navigator.clipboard.writeText(artifact.text);
    showToast('📋 텍스트가 클립보드에 복사되었습니다!');
  });
  footerEl.querySelector('#artDownloadMd')?.addEventListener('click', () => {
    const fname = (artifact.file_name || 'goongdy_output.md').replace(/\.html$/i, '.md');
    downloadTextFile(fname, artifact.text, 'text/markdown;charset=utf-8');
  });
  footerEl.querySelector('#artCopyHtml')?.addEventListener('click', () => {
    navigator.clipboard.writeText(artifact.html);
    showToast('📋 완성형 HTML이 클립보드에 복사되었습니다!');
  });
  footerEl.querySelector('#artDownloadHtml')?.addEventListener('click', () => {
    const fname = (artifact.file_name || 'goongdy_post.html').replace(/\.md$/i, '.html');
    downloadTextFile(fname, artifact.html, 'text/html;charset=utf-8');
  });
  footerEl.querySelector('#artApprove')?.addEventListener('click', async () => {
    const comment = feedbackInput.value.trim();
    modal.classList.add('hidden');
    await handleDecision(artifact.taskId, 'APPROVED', comment);
  });
  footerEl.querySelector('#artReject')?.addEventListener('click', async () => {
    const reason = feedbackInput.value.trim();
    if (!reason) {
      feedbackInput.focus();
      showToast('⚠️ 반려 사유나 수정 지시사항을 입력창에 적어주세요.');
      return;
    }
    modal.classList.add('hidden');
    await handleDecision(artifact.taskId, 'REJECTED', reason);
  });

  renderBody();
  modal.classList.remove('hidden');
}

function downloadTextFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast(`⬇️ ${filename} 다운로드 시작!`);
}

// ============================================================================
// [🗨️ 부서톡] 카카오톡 채팅목록 -> 대화방 입장 시스템
// ============================================================================
const DEPT_ROOMS = [
  { id: '마케팅팀', title: '마케팅팀 업무방', icon: '📢', members: '강시우 팀장 · 윤하늘 팀원' },
  { id: '비즈니스팀', title: '비즈니스팀 업무방', icon: '💼', members: '한도윤 팀장 · 오지훈 팀원' },
  { id: '인사총무팀', title: '인사총무팀 업무방', icon: '🛡️', members: '최진혁 팀장 · 조은비 팀원' },
];

const MSG_TYPE_LABELS = {
  RESEARCH: '🔍 자료조사 착수',
  DRAFT_REPORT: '📝 1차 초안 보고',
  REJECT: '🚨 반려 지시',
  REVISION: '🔄 수정본 보고',
  APPROVE: '✅ 결재함 상신',
  CEO_COMMENT: '👑 대표 코멘트',
};

function renderDeptChatList() {
  const listEl = document.getElementById('deptRoomList');
  if (!listEl) return;

  let totalUnread = 0;

  listEl.innerHTML = DEPT_ROOMS.map((room) => {
    const logs = state.departmentLogs.filter((l) => l.department === room.id);
    const unread = logs.filter((l) => !l.is_read).length;
    totalUnread += unread;
    const latest = logs[logs.length - 1];
    const preview = latest
      ? `${latest.sender_name}: ${String(latest.content || '').replace(/[#*>`\n]/g, ' ').trim()}`
      : '아직 대화가 없습니다. 업무를 지시하면 실시간으로 기록됩니다.';
    const timeStr = latest ? formatTimeShort(latest.created_at) : '';

    return `
      <div class="dept-room-item" data-dept="${room.id}">
        <div class="dept-room-icon">${room.icon}</div>
        <div class="dept-room-mid">
          <div class="dept-room-title-row">
            <strong>${room.title}</strong>
            <span class="dept-member-cnt">2</span>
          </div>
          <div class="dept-room-preview">${escapeHtml(preview)}</div>
        </div>
        <div class="dept-room-right">
          <span class="k-time">${timeStr}</span>
          ${unread > 0 ? `<span class="dept-unread-pill">${unread}</span>` : ''}
        </div>
      </div>`;
  }).join('');

  // 상단/하단 안읽음 총 카운트 배지 갱신
  const deskBadge = document.getElementById('deptUnreadBadge');
  const mobBadge = document.getElementById('mobileDeptBadge');
  if (deskBadge) {
    deskBadge.textContent = String(totalUnread);
    deskBadge.classList.toggle('hidden', totalUnread === 0);
  }
  if (mobBadge) {
    mobBadge.textContent = String(totalUnread);
    mobBadge.classList.toggle('hidden', totalUnread === 0);
  }

  listEl.querySelectorAll('.dept-room-item').forEach((item) => {
    item.addEventListener('click', () => openDeptRoom(item.dataset.dept));
  });
}

async function openDeptRoom(deptId) {
  state.activeDeptRoom = deptId;
  const room = DEPT_ROOMS.find((r) => r.id === deptId);
  if (!room) return;

  document.getElementById('deptRoomAvatar').textContent = room.icon;
  document.getElementById('deptRoomTitle').textContent = room.title;
  document.getElementById('deptRoomMembers').textContent = room.members;

  document.getElementById('deptChatListView').classList.add('hidden');
  document.getElementById('deptChatRoomView').classList.remove('hidden');

  // 읽음 처리 (is_read = true)
  state.departmentLogs.forEach((l) => {
    if (l.department === deptId) l.is_read = true;
  });
  if (!state.isDemo && state.supabase) {
    await state.supabase
      .from('department_logs')
      .update({ is_read: true })
      .eq('department', deptId)
      .eq('is_read', false);
  }

  renderDeptChatList();
  renderDeptRoomMessages();
}

function renderDeptRoomMessages() {
  const deptId = state.activeDeptRoom;
  if (!deptId) return;

  // 현재 부서의 활성 업무 상태 배지
  const activeTask = state.tasks.find(
    (t) => t.department === deptId && ['RESEARCHING', 'LEADER_REVIEW', 'REVISION_NEEDED'].includes(t.status)
  );
  const statusEl = document.getElementById('deptRoomStatusBadge');
  if (activeTask) {
    statusEl.textContent = formatStatusKr(activeTask.status);
    statusEl.className = 'status-pill status-WORKING';
  } else {
    statusEl.textContent = '대기 중';
    statusEl.className = 'status-pill status-OFF_DUTY';
  }

  const box = document.getElementById('deptRoomMessages');
  const logs = state.departmentLogs.filter((l) => l.department === deptId);
  if (!logs.length) {
    box.innerHTML = '<div class="k-row"><div class="k-avatar">🗨️</div><div class="k-col"><span class="k-sender">시스템</span><div class="k-bubble other">아직 진행 중인 업무 대화가 없습니다. [지시] 탭에서 업무를 하달하면 팀원의 웹 조사·초안과 팀장의 검수·반려 과정이 여기에 실시간 중계됩니다.</div></div></div>';
    return;
  }

  box.innerHTML = logs
    .map((m) => {
      const isMe = m.sender_id === 'ceo';
      const typeLabel = MSG_TYPE_LABELS[m.message_type] || '';
      const sourcesHtml = Array.isArray(m.sources) && m.sources.length > 0
        ? `<div class="source-links-box">${m.sources
            .map((s) => `<a class="source-link-chip" href="${escapeHtml(s.url)}" target="_blank" rel="noopener">🌐 ${escapeHtml(s.title || s.url)}</a>`)
            .join('')}</div>`
        : '';

      if (isMe) {
        return `
        <div class="k-row me">
          <div class="k-col">
            <div class="k-bubble-wrap">
              <div class="k-bubble me">
                ${typeLabel ? `<div><span class="k-type-badge ${m.message_type}">${typeLabel}</span></div>` : ''}
                <div>${renderMarkdown(m.content)}</div>
              </div>
              <span class="k-time">${formatTimeShort(m.created_at)}</span>
            </div>
          </div>
        </div>`;
      }

      const avatar = m.sender_role === '팀장' ? '👔' : '💻';
      return `
      <div class="k-row">
        <div class="k-avatar">${avatar}</div>
        <div class="k-col" style="max-width:85%;">
          <span class="k-sender">${escapeHtml(m.sender_name)} (${escapeHtml(m.sender_role)})</span>
          <div class="k-bubble-wrap">
            <div class="k-bubble other">
              ${typeLabel ? `<div><span class="k-type-badge ${m.message_type}">${typeLabel}</span></div>` : ''}
              <div>${renderMarkdown(m.content)}</div>
              ${sourcesHtml}
            </div>
            <span class="k-time">${formatTimeShort(m.created_at)}</span>
          </div>
        </div>
      </div>`;
    })
    .join('');

  box.scrollTop = box.scrollHeight;
}

// ============================================================================
// 유틸리티
// ============================================================================
function updateAuthUi() {
  const btn = document.getElementById('authBtn');
  btn.textContent = state.user ? '🚪 퇴근' : '🔐 로그인';
}

function updateNightButtonLabel() {
  document.getElementById('toggleNightBtn').textContent = state.isNightMode
    ? '☀️ 주간 근무 전환'
    : '🌙 야간 당직 전환';
}

function startClock() {
  const el = document.getElementById('clockDisplay');
  const tick = () => {
    el.textContent =
      new Intl.DateTimeFormat('ko-KR', {
        timeZone: 'Asia/Seoul',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).format(new Date()) + ' KST';
  };
  tick();
  setInterval(tick, 1000);
}

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), 3600);
}

function initTheme() {
  const saved = localStorage.getItem('goongdy_theme') || 'light';
  applyTheme(saved);
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme') || 'dark';
  const next = cur === 'light' ? 'dark' : 'light';
  localStorage.setItem('goongdy_theme', next);
  applyTheme(next);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const btn = document.getElementById('themeToggleBtn');
  if (btn) {
    btn.textContent = theme === 'light' ? '🌙 다크' : '☀️ 화이트';
  }
}

function openCctvPopup(roomId) {
  if (!roomId || !cctvCanvas) return;
  const room = cctvCanvas.rooms.find((r) => r.id === roomId);
  if (!room) return;

  cctvCanvas.setStaffData(state.staff);
  cctvCanvas.setNightMode(state.isNightMode);
  cctvCanvas.setGuestMode(state.guestName);
  cctvCanvas.zoomToRoom(roomId);
  cctvCanvas.start();

  document.getElementById('cctvModalTitle').textContent = `REC  ${room.cam} · ${room.label}`;
  document.querySelectorAll('#cctvModalSwitcher .cctv-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.room === roomId);
  });
  document.getElementById('cctvModal').classList.remove('hidden');
}

function formatTimeShort(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('ko-KR', {
    timeZone: 'Asia/Seoul',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatStatusKr(code) {
  const map = {
    WORKING: '근무중',
    REVIEWING: '결재대기',
    MEETING: '회의중',
    IDLE: '휴식',
    NIGHT_WATCH: '야간당직',
    OFF_DUTY: '퇴근',
    ASSIGNED: '배정됨',
    RESEARCHING: '자료조사 중',
    DRAFTING: '작성중',
    LEADER_REVIEW: '팀장 검수 중',
    REVISION_NEEDED: '수정 중',
    PENDING_CEO: '결재대기',
    APPROVED: '승인됨',
    EXECUTED: '실행완료',
    REJECTED: '반려됨',
  };
  return map[code] || code;
}

function formatDateTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

async function extractFunctionError(data, error) {
  if (data?.error) return data.error;
  if (error?.context && typeof error.context.text === 'function') {
    try {
      const status = error.context.status;
      const bodyText = await error.context.text();
      return `HTTP ${status} — ${bodyText}`;
    } catch {
      // ignore
    }
  }
  return error?.message || '알 수 없는 오류';
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function renderMarkdown(str) {
  let text = String(str || '');

  // 코드블록 임시 치환 (가로 스크롤 지원)
  const codeBlocks = [];
  text = text.replace(/```[\w-]*\n([\s\S]*?)```/g, (_, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre class="md-pre"><code>${escapeHtml(code.trimEnd())}</code></pre>`);
    return `__CODE_BLOCK_${idx}__`;
  });

  const lines = text.split('\n');
  const out = [];
  let inTable = false;
  let tableRows = [];

  const flushTable = () => {
    if (!tableRows.length) return;
    const header = tableRows[0];
    const body = tableRows.slice(2); // 구분선(---) 스킵
    const ths = header.map((c) => `<th>${formatInlineMd(c)}</th>`).join('');
    const trs = body.map((r) => `<tr>${r.map((c) => `<td>${formatInlineMd(c)}</td>`).join('')}</tr>`).join('');
    out.push(`<div class="md-table-wrap"><table class="md-table"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`);
    tableRows = [];
    inTable = false;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      inTable = true;
      const cells = trimmed.slice(1, -1).split('|').map((c) => c.trim());
      tableRows.push(cells);
      continue;
    } else if (inTable) {
      flushTable();
    }

    if (/^__CODE_BLOCK_\d+__$/.test(trimmed)) {
      out.push(trimmed);
    } else if (/^###\s+/.test(trimmed)) {
      out.push(`<h4 class="md-h">${formatInlineMd(trimmed.replace(/^###\s+/, ''))}</h4>`);
    } else if (/^##\s+/.test(trimmed)) {
      out.push(`<h3 class="md-h">${formatInlineMd(trimmed.replace(/^##\s+/, ''))}</h3>`);
    } else if (/^#\s+/.test(trimmed)) {
      out.push(`<h3 class="md-h">${formatInlineMd(trimmed.replace(/^#\s+/, ''))}</h3>`);
    } else if (/^>\s?/.test(trimmed)) {
      out.push(`<div class="md-quote">${formatInlineMd(trimmed.replace(/^>\s?/, ''))}</div>`);
    } else if (/^[\*\-]\s+/.test(trimmed)) {
      out.push(`<div>• ${formatInlineMd(trimmed.replace(/^[\*\-]\s+/, ''))}</div>`);
    } else if (trimmed === '') {
      out.push('<div style="height:6px;"></div>');
    } else {
      out.push(`<div>${formatInlineMd(line)}</div>`);
    }
  }
  if (inTable) flushTable();

  let html = out.join('');
  codeBlocks.forEach((block, idx) => {
    html = html.replace(`__CODE_BLOCK_${idx}__`, block);
  });
  return html;
}

function formatInlineMd(str) {
  let html = escapeHtml(str || '');
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/`([^`]+)`/g, '<code class="md-code">$1</code>');
  return html;
}

init();
