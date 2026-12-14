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
  kang_siwoo: '📣 강시우 (마케팅팀장)',
  han_doyoon: '💼 한도윤 (비즈니스팀장)',
  choi_jinhyuk: '🛡️ 최진혁 (인사총무팀장)',
};

let officeCanvas = null;

// ============================================================================
// 초기화
// ============================================================================
async function init() {
  officeCanvas = new GoongdyOfficeCanvas(document.getElementById('officeCanvas'), {
    onSelectStaff: (staff) => {
      showToast(`${staff.name} (${staff.position_title}): "${staff.bubble_text || '대기 중'}"`);
    },
    onZoomChange: (room) => {
      const roomId = room ? room.id : '';
      document.querySelectorAll('#cctvBar .cctv-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.room === roomId);
      });
      if (room) {
        showToast(`📹 CCTV ${room.cam} 확대: ${room.label} (다시 클릭하면 전체 뷰)`);
      }
    },
  });
  officeCanvas.start();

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

    if (guestCode) {
      activateGuestMode(guestCode === 'GOONGDY-VIP' ? '테스트 손님' : `방문자(${guestCode})`);
    }
    renderAll();
    loadBriefingArchive();
    return;
  }

  // 실제 Supabase 모드
  document.getElementById('modeBadge').textContent = '🟢 Supabase 실시간 연결됨';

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
    const [tasksRes, logsRes, passesRes, newsRes, booksRes, briefingsRes, chatsRes] = await Promise.all([
      state.supabase.from('tasks').select('*').order('created_at', { ascending: false }).limit(50),
      state.supabase.from('security_logs').select('*').order('created_at', { ascending: false }).limit(30),
      state.supabase.from('guest_passes').select('*').order('created_at', { ascending: false }),
      state.supabase.from('news_triage').select('*').order('created_at', { ascending: false }).limit(20),
      state.supabase.from('book_manuscripts').select('*').order('chapter_num', { ascending: true }),
      state.supabase.from('daily_briefings').select('*').order('briefing_date', { ascending: false }).limit(5),
      state.supabase.from('chat_messages').select('target_staff_id, sender, message, created_at').order('created_at', { ascending: true }).limit(150),
    ]);

    if (tasksRes.data) state.tasks = tasksRes.data;
    if (logsRes.data) state.securityLogs = logsRes.data;
    if (passesRes.data) state.guestPasses = passesRes.data;
    if (newsRes.data) state.newsTriage = newsRes.data;
    if (booksRes.data) renderManuscripts(booksRes.data);
    if (briefingsRes.data) {
      state.huddleLogs = briefingsRes.data;
      renderHuddleLogs();
    }
    if (chatsRes.data && chatsRes.data.length > 0) {
      const grouped = { kang_siwoo: [], han_doyoon: [], choi_jinhyuk: [] };
      for (const row of chatsRes.data) {
        if (grouped[row.target_staff_id]) {
          grouped[row.target_staff_id].push({ sender: row.sender, message: row.message });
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
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'security_logs' }, () => fetchLiveData())
    .subscribe();
}

// ============================================================================
// UI 렌더링
// ============================================================================
function renderAll() {
  officeCanvas.setStaffData(state.staff);
  renderStaffGrid();
  renderSecurityLogs();
  renderReports();
  renderChatMessages();
  renderNewsTriage();
  renderGuestPasses();
}

function renderStaffGrid() {
  const container = document.getElementById('staffGrid');
  const groups = [
    { title: '📣 마케팅팀', roomId: 'marketing', match: (s) => s.department === '마케팅팀' },
    { title: '💼 비즈니스팀', roomId: 'business', match: (s) => s.department === '비즈니스팀' },
    { title: '🛡️ 인사총무팀', roomId: 'hr', match: (s) => s.department === '인사총무팀' },
    { title: '🌙 특수 운영 (야간당직 · 보안)', roomId: 'lobby', match: (s) => s.role === 'night_watch' || s.role === 'security' },
  ];

  container.innerHTML = groups
    .map((g) => {
      const members = state.staff.filter(g.match);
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
                  <span class="status-pill status-${s.status}">${s.status}</span>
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
      officeCanvas.zoomToRoom(btn.dataset.room);
      document.getElementById('officeCanvas').scrollIntoView({ behavior: 'smooth', block: 'center' });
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

  const filtered = state.tasks.filter((t) => {
    if (state.activeReportFilter === 'PENDING_CEO') return t.status === 'PENDING_CEO';
    if (state.activeReportFilter === 'IN_PROGRESS') return ['ASSIGNED', 'DRAFTING', 'LEADER_REVIEW'].includes(t.status);
    if (state.activeReportFilter === 'APPROVED') return ['APPROVED', 'EXECUTED'].includes(t.status);
    return t.status === 'REJECTED';
  });

  const container = document.getElementById('reportList');
  if (!filtered.length) {
    container.innerHTML = '<div class="card"><p class="hint">해당 상태의 보고서가 없습니다.</p></div>';
    return;
  }

  container.innerHTML = filtered
    .map(
      (t) => `
      <article class="report-card" data-id="${t.id}">
        <div class="card-header" style="margin-bottom:0">
          <h3>${escapeHtml(t.title)}</h3>
          <span class="status-pill status-${t.status === 'PENDING_CEO' ? 'REVIEWING' : 'WORKING'}">${t.status}</span>
        </div>
        <div class="report-meta">
          <span>📁 ${escapeHtml(t.asset_category)}</span>
          <span>🏢 ${escapeHtml(t.department)}</span>
          <span>🕒 ${formatDateTime(t.created_at)}</span>
        </div>
        <div>
          <small class="hint">📝 팀원 초안 (${t.assigned_member || '-'})</small>
          <div class="report-box">${renderMarkdown(t.member_draft || '초안 작성 중...')}</div>
        </div>
        ${
          t.leader_review
            ? `<div>
                <small class="hint">✅ 팀장 1차 검수 의견 (${t.reviewer_leader || '-'})</small>
                <div class="report-box leader">${renderMarkdown(t.leader_review)}</div>
              </div>`
            : ''
        }
        ${
          t.execution_result
            ? `<div>
                <small class="hint">🚀 실행 결과</small>
                <div class="report-box">${escapeHtml(t.execution_result)}</div>
              </div>`
            : ''
        }
        <div class="report-actions">
          ${
            t.html_payload
              ? `<button class="btn btn-sm btn-outline copy-html-btn" data-id="${t.id}">📋 HTML 원클릭 복사 (블로그/티스토리)</button>`
              : ''
          }
          ${
            t.status === 'PENDING_CEO'
              ? `<button class="btn btn-sm btn-success approve-btn" data-id="${t.id}">✅ 최종 승인 및 실행</button>
                 <button class="btn btn-sm btn-danger reject-btn" data-id="${t.id}">↩️ 반려</button>`
              : ''
          }
        </div>
      </article>`
    )
    .join('');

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
  if (state.isDemo) {
    const t = state.tasks.find((item) => item.id === taskId);
    if (!t) return;
    t.status = decision === 'APPROVED' ? 'EXECUTED' : 'REJECTED';
    t.ceo_feedback = feedback;
    if (decision === 'APPROVED') {
      t.execution_result =
        t.asset_category === '25Hz'
          ? '[데모] 대표 승인 완료 → Meta Graph API 25Hz 계정 게시 큐 등록됨'
          : '[데모] 대표 승인 완료 → 최종 확정 처리됨';
    }
    renderReports();
    showToast(decision === 'APPROVED' ? '✅ 최종 승인 및 실행 완료!' : '↩️ 반려 처리되었습니다.');
    return;
  }

  await state.supabase
    .from('tasks')
    .update({ status: decision, ceo_feedback: feedback, updated_at: new Date().toISOString() })
    .eq('id', taskId);

  if (decision === 'APPROVED') {
    showToast('✅ 최종 승인 완료! 실행 파이프라인을 호출합니다...');
    await state.supabase.functions.invoke('execute-approved', { body: { task_id: taskId } });
  } else {
    showToast('↩️ 반려 사유가 담당 팀장에게 전달되었습니다.');
  }
  await fetchLiveData();
}

// ============================================================================
// 채팅 & 뉴스 4단계 분류
// ============================================================================
function renderChatMessages() {
  const list = state.chatHistory[state.activeChatTarget] || [];
  const box = document.getElementById('chatMessages');
  box.innerHTML = list
    .map((m) => `<div class="msg ${m.sender}">${m.sender === 'ai' ? renderMarkdown(m.message) : escapeHtml(m.message)}</div>`)
    .join('');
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
      const roomId = btn.dataset.room || null;
      officeCanvas.zoomToRoom(roomId);
    });
  });

  document.querySelectorAll('#chatTargets .target-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#chatTargets .target-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.activeChatTarget = btn.dataset.target;
      document.getElementById('activeChatTitle').textContent = TARGET_LABELS[state.activeChatTarget];
      renderChatMessages();
    });
  });
}

function bindModals() {
  document.querySelectorAll('.close-modal').forEach((btn) => {
    btn.addEventListener('click', () => btn.closest('.modal').classList.add('hidden'));
  });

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
      });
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
    showToast('📌 업무 하달 중... (팀원 작업 → 팀장 1차 검수 자동 진행)');
    await state.supabase.functions.invoke('ai-orchestrator', {
      body: { action: 'run_task_pipeline', title, asset_category, department, assigned_member: member, reviewer_leader: leader, instruction },
    });
    e.target.reset();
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
}

// ============================================================================
// 유틸리티
// ============================================================================
function updateAuthUi() {
  const btn = document.getElementById('authBtn');
  btn.textContent = state.user ? '🚪 대표 퇴근(로그아웃)' : '🔐 대표 로그인';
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
  let html = escapeHtml(str || '');
  html = html.replace(/^###\s+(.+)$/gm, '<h4 class="md-h">$1</h4>');
  html = html.replace(/^##\s+(.+)$/gm, '<h3 class="md-h">$1</h3>');
  html = html.replace(/^#\s+(.+)$/gm, '<h3 class="md-h">$1</h3>');
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/`([^`]+)`/g, '<code class="md-code">$1</code>');
  html = html.replace(/^\s*[\*\-]\s+/gm, '• ');
  html = html.replace(/\n/g, '<br/>');
  return html;
}

init();
