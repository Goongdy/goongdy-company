/**
 * Goongdy Company (궁디컴퍼니) 2.0 메인 컨트롤러
 * - Google Apps Script 단일 백엔드 API (Supabase 완전 제거)
 * - 5초 자동 폴링 + 비동기 run_pending 파이프라인 + 4개 부서 8인 체제
 * - 입력 중인 대표 결재 코멘트 보존(5초 폴링 시 초기화 방지)
 */

import { CONFIG, ORG_DEPARTMENTS } from './config.js';
import { fetchAllData, postCommand, triggerRunPendingBackground } from './api-client.js';
import { GoongdyOfficeCanvas } from './office-canvas.js';

const state = {
  updatedAt: null,
  teams: [],
  meetings: [],
  debates: [],
  audits: [],
  approvals: [],
  rulebook: [],
  activeDeptSubtab: 'debates',
  activeApprovalFilter: '결재대기',
  activeRulebookFilter: '전체',
  draftComments: {}, // 결재ID별 입력 중인 대표 코멘트 보존
  isFetching: false,
  isPipelineRunning: false,
  lastDebateCount: 0,
};

let officeCanvas = null;
let cctvCanvas = null;
let pollTimer = null;

// ============================================================================
// 초기화
// ============================================================================
async function init() {
  initTheme();

  officeCanvas = new GoongdyOfficeCanvas(document.getElementById('officeCanvas'), {
    onSelectStaff: (s) => showToast(`${s.name} (${s.department} ${s.role}): ${s.bubble_text}`),
    onRoomClick: (room) => openCctvPopup(room.id),
  });
  officeCanvas.start();

  cctvCanvas = new GoongdyOfficeCanvas(document.getElementById('cctvCanvas'), {
    isPopup: true,
    onSelectStaff: (s) => showToast(`${s.name} (${s.department} ${s.role}): ${s.bubble_text}`),
  });

  bindEvents();
  renderAll(); // 초기 뼈대 즉시 렌더링

  // 앱 최초 로드 시 전체 데이터 조회 + 5초 간격 폴링 시작
  await syncFromServer(true);
  pollTimer = setInterval(() => syncFromServer(false), CONFIG.POLL_INTERVAL_MS);
}

// ============================================================================
// 백엔드 동기화 (GET + 5초 폴링)
// ============================================================================
async function syncFromServer(showFeedback = false) {
  if (state.isFetching) return;
  state.isFetching = true;

  try {
    const data = await fetchAllData();
    state.updatedAt = data.updatedAt || new Date().toISOString();
    state.teams = Array.isArray(data.teams) ? data.teams : [];
    state.meetings = Array.isArray(data.meetings) ? data.meetings : [];
    state.debates = Array.isArray(data.debates) ? data.debates : [];
    state.audits = Array.isArray(data.audits) ? data.audits : [];
    state.approvals = Array.isArray(data.approvals) ? data.approvals : [];
    state.rulebook = Array.isArray(data.rulebook) ? data.rulebook : [];

    // 최신 안건이 진행중/대기가 아니면 파이프라인 배지 해제
    const latest = getLatestMeeting();
    const st = val(latest, ['진행상태', '상태']);
    if (st && !['대기', '진행중'].includes(st)) {
      state.isPipelineRunning = false;
    }

    document.getElementById('syncStatus').textContent = `🟢 실시간 연결됨 · ${formatTimeShort(state.updatedAt)}`;
    renderAll();

    if (showFeedback) {
      showToast('🔄 최신 회사 현황을 동기화했습니다.');
    }
  } catch (err) {
    document.getElementById('syncStatus').textContent = `⚠️ 동기화 재시도 중...`;
    if (showFeedback) {
      showToast(`⚠️ 백엔드 연결 오류: ${err.message}`);
    }
  } finally {
    state.isFetching = false;
  }
}

// ============================================================================
// 헬퍼: 최신 안건 & 부서 활성 판별
// ============================================================================
function getLatestMeeting() {
  if (!state.meetings.length) return null;
  return state.meetings[state.meetings.length - 1];
}

function getActiveDepartments(latestMeeting) {
  const activeSet = new Set();
  if (!latestMeeting) return activeSet;
  const status = String(val(latestMeeting, ['진행상태', '상태']) || '');
  if (!['대기', '진행중'].includes(status)) return activeSet;

  const called = String(val(latestMeeting, ['소집 부서', '소집부서', '참여 부서']) || '');
  if (called.includes('전부서') || called.includes('전체')) {
    ORG_DEPARTMENTS.forEach((d) => activeSet.add(d.id));
    return activeSet;
  }
  ORG_DEPARTMENTS.forEach((d) => {
    const shortName = d.id.replace('팀', '');
    if (called.includes(d.id) || called.includes(shortName)) {
      activeSet.add(d.id);
    }
  });
  return activeSet;
}

function buildEffectiveStaff() {
  const latest = getLatestMeeting();
  const status = String(val(latest, ['진행상태', '상태']) || '');
  const activeDepts = getActiveDepartments(latest);

  const list = [];
  for (const dept of ORG_DEPARTMENTS) {
    const isBusy = activeDepts.has(dept.id);
    const bubble = isBusy
      ? (status === '진행중' ? '근무중/검증중...' : '회의 소집 대기')
      : '업무 대기 중';

    list.push({
      id: dept.leader.id,
      name: dept.leader.name,
      role: dept.leader.role,
      department: dept.id,
      status: isBusy ? 'WORKING' : 'IDLE',
      bubble_text: bubble,
    });
    list.push({
      id: dept.member.id,
      name: dept.member.name,
      role: dept.member.role,
      department: dept.id,
      status: isBusy ? 'WORKING' : 'IDLE',
      bubble_text: bubble,
    });
  }
  return list;
}

// ============================================================================
// 전체 렌더링
// ============================================================================
function renderAll() {
  const staff = buildEffectiveStaff();
  officeCanvas.setStaffData(staff);
  if (cctvCanvas) cctvCanvas.setStaffData(staff);

  renderOfficeTicker();
  renderStaffGrid(staff);
  renderDebates();
  renderAudits();
  renderApprovals();
  renderRulebook();

  document.getElementById('pipelineRunningTag')?.classList.toggle('hidden', !state.isPipelineRunning);
}

// ----------------------------------------------------------------------------
// (1) [사무실] 탭: 상단 전광판 & 4부서 8인 카드
// ----------------------------------------------------------------------------
function renderOfficeTicker() {
  const latest = getLatestMeeting();
  const badgeEl = document.getElementById('tickerStatusBadge');
  const titleEl = document.getElementById('tickerTitle');
  const metaEl = document.getElementById('tickerMeta');
  const summaryEl = document.getElementById('tickerSummary');
  const retryBtn = document.getElementById('retryAgendaBtn');

  if (!latest) {
    badgeEl.textContent = '대기';
    badgeEl.className = 'status-pill status-OFF_DUTY';
    titleEl.textContent = '현재 등록된 안건이 없습니다.';
    metaEl.textContent = '소집 부서: 없음';
    summaryEl.textContent = '[부서톡] 탭에서 팀장 회의실에 안건을 투척하면 실시간 진행상태가 표시됩니다.';
    retryBtn?.classList.add('hidden');
    return;
  }

  const status = String(val(latest, ['진행상태', '상태']) || '대기').trim();
  const title = val(latest, ['안건 제목', '안건 내용', '안건', '프로젝트 구분']) || '최신 안건';
  const called = val(latest, ['소집 부서', '소집부서', '참여 부서']) || '-';
  const summary = val(latest, ['비고/진행요약', '진행요약', '비고']) || '진행 내역을 집계 중입니다.';
  const agendaId = String(val(latest, ['안건ID', 'ID']) || '').trim();

  badgeEl.textContent = status;
  badgeEl.className = `status-pill ${getMeetingStatusClass(status)}`;
  titleEl.textContent = agendaId ? `[${agendaId}] ${title}` : title;
  metaEl.textContent = `소집 부서: ${called} · 최근 동기화: ${formatTimeShort(state.updatedAt)}`;
  summaryEl.textContent = summary;

  // 상태가 '오류' 또는 '진행중'일 때만 🔄 강제 재실행 버튼 노출
  if (retryBtn) {
    const canRetry = Boolean(agendaId) && (status === '오류' || status === '진행중');
    retryBtn.classList.toggle('hidden', !canRetry);
    retryBtn.dataset.agendaId = agendaId;
  }
}

function renderStaffGrid(staffList) {
  const container = document.getElementById('staffGrid');
  const latest = getLatestMeeting();
  const activeDepts = getActiveDepartments(latest);

  container.innerHTML = ORG_DEPARTMENTS.map((dept) => {
    const isBusy = activeDepts.has(dept.id);
    const members = staffList.filter((s) => s.department === dept.id);
    return `
      <div class="dept-box">
        <div class="dept-box-header">
          <span>${dept.icon} ${dept.id} ${isBusy ? '<span class="status-pill status-WORKING" style="margin-left:4px;">🔥 근무중/검증중</span>' : ''}</span>
          <button type="button" class="btn btn-sm btn-outline dept-zoom-btn" data-room="${dept.roomId}">📹 CCTV</button>
        </div>
        <div style="font-size:11.5px;color:var(--muted);line-height:1.4;">${escapeHtml(dept.desc)}</div>
        <div class="dept-box-members">
          ${members
            .map(
              (m) => `
            <div class="staff-card">
              <div class="staff-card-top">
                <strong>${m.name} <small style="color:var(--muted)">${m.role}</small></strong>
                <span class="status-pill ${m.status === 'WORKING' ? 'status-WORKING' : 'status-OFF_DUTY'}">${m.status === 'WORKING' ? '근무중/검증중' : '대기'}</span>
              </div>
              <div class="staff-bubble-preview">💬 ${escapeHtml(m.bubble_text)}</div>
            </div>`
            )
            .join('')}
        </div>
      </div>`;
  }).join('');

  container.querySelectorAll('.dept-zoom-btn').forEach((btn) => {
    btn.addEventListener('click', () => openCctvPopup(btn.dataset.room));
  });
}

// ----------------------------------------------------------------------------
// (2) [부서톡] 탭: 팀장 회의실 토론 타임라인(debates) & 4부서 감사(audits)
// ----------------------------------------------------------------------------
function renderDebates() {
  const feed = document.getElementById('debatesFeed');
  if (!feed) return;

  if (!state.debates.length) {
    feed.innerHTML = `
      <div class="k-system-divider">👔 팀장 회의실이 열려 있습니다</div>
      <div class="k-row">
        <div class="k-avatar">👔</div>
        <div class="k-col">
          <span class="k-sender">팀장 회의실</span>
          <div class="k-bubble other">아직 토론 기록이 없습니다. 상단 입력창에서 안건을 투척하시면 도서·음악·어플·총무 팀장이 즉시 회의를 시작합니다.</div>
        </div>
      </div>`;
    return;
  }

  // 안건ID별 회의 메타 정보 매핑
  const meetingMap = {};
  for (const m of state.meetings) {
    const mid = String(val(m, ['안건ID', 'ID']) || '').trim();
    if (mid) meetingMap[mid] = m;
  }

  const prevScrollTop = feed.scrollTop;
  const hasNewMessages = state.debates.length > state.lastDebateCount;
  state.lastDebateCount = state.debates.length;

  let prevAgendaId = null;
  let prevDateLabel = null;
  const htmlParts = [];

  for (let i = 0; i < state.debates.length; i++) {
    const d = state.debates[i];
    const speaker = String(val(d, ['발언자 (팀장)', '발언자', '팀장']) || '팀장');
    const round = val(d, ['회의 라운드', '라운드']) || '';
    const agendaId = String(val(d, ['안건ID', '회의ID']) || '').trim();
    const time = val(d, ['발언일시', '일시']) || '';
    const content = val(d, ['토론 및 부서별 R&R 합의 내용', '발언 내용', '내용']) || '';

    // 1) 날짜가 바뀔 때 카카오톡 날짜 구분선
    const dateLabel = formatDateOnly(time);
    if (dateLabel && dateLabel !== prevDateLabel) {
      htmlParts.push(`<div class="k-system-divider">📅 ${escapeHtml(dateLabel)}</div>`);
      prevDateLabel = dateLabel;
    }

    // 2) 안건(업무지시)이 바뀔 때 카카오톡 입장/퇴장 스타일 구분 안내
    if (agendaId && agendaId !== prevAgendaId) {
      if (prevAgendaId) {
        const prevM = meetingMap[prevAgendaId];
        const prevSt = String(val(prevM, ['진행상태', '상태']) || '');
        const closeText = prevSt === '결재상신완료'
          ? `✅ [${prevAgendaId}] 회의 및 결재 상신이 완료되어 퇴장했습니다`
          : `🚪 [${prevAgendaId}] 안건 논의가 마무리되었습니다`;
        htmlParts.push(`<div class="k-system-divider closing">${escapeHtml(closeText)}</div>`);
      }

      const curM = meetingMap[agendaId];
      const mTitle = val(curM, ['안건 제목', '안건 내용', '안건']) || '';
      const mTeams = val(curM, ['소집 부서', '소집부서']) || '';
      const enterText = mTitle
        ? `🚪 [${agendaId}] "${mTitle}" 회의에 ${mTeams || '팀장단'}이 입장했습니다`
        : `🚪 [${agendaId}] 신규 안건 회의가 개시되었습니다`;
      htmlParts.push(`<div class="k-system-divider">${escapeHtml(enterText)}</div>`);
      prevAgendaId = agendaId;
    }

    const isCeo = speaker.includes('대표') || speaker.toUpperCase().includes('CEO');
    const avatar = getSpeakerAvatar(speaker);

    if (isCeo) {
      htmlParts.push(`
        <div class="k-row me">
          <div class="k-col">
            <div class="k-bubble-wrap">
              <div class="k-bubble me">${renderMarkdown(content)}</div>
              <span class="k-time">${escapeHtml(formatShortDateOrRaw(time))}</span>
            </div>
          </div>
        </div>`);
    } else {
      htmlParts.push(`
        <div class="k-row">
          <div class="k-avatar">${avatar}</div>
          <div class="k-col" style="max-width:86%;">
            <span class="k-sender">${escapeHtml(speaker)} ${round ? `<span class="tag-pill">${escapeHtml(round)}</span>` : ''}</span>
            <div class="k-bubble-wrap">
              <div class="k-bubble other">${renderMarkdown(content)}</div>
              <span class="k-time">${escapeHtml(formatShortDateOrRaw(time))}</span>
            </div>
          </div>
        </div>`);
    }
  }

  // 마지막 안건이 이미 결재상신완료 상태면 하단에 종료 안내 표시
  if (prevAgendaId) {
    const lastM = meetingMap[prevAgendaId];
    if (String(val(lastM, ['진행상태', '상태']) || '') === '결재상신완료') {
      htmlParts.push(`<div class="k-system-divider closing">✅ [${escapeHtml(prevAgendaId)}] 회의 및 결재 상신이 완료되었습니다</div>`);
    }
  }

  feed.innerHTML = htmlParts.join('');
  if (hasNewMessages) {
    feed.scrollTop = feed.scrollHeight;
  } else {
    feed.scrollTop = prevScrollTop;
  }
}

function renderAudits() {
  const container = document.getElementById('deptAuditsView');
  if (!container) return;

  const targetDept = state.activeDeptSubtab;
  if (targetDept === 'debates') return;

  const shortKey = targetDept.replace('팀', '');
  const filtered = state.audits.filter((a) => {
    const deptStr = String(val(a, ['담당 부서', '담당부서', '부서', '수행 부서', '참여 부서', '팀명']) || '');
    return deptStr.includes(targetDept) || deptStr.includes(shortKey);
  });

  if (!filtered.length) {
    container.innerHTML = `<div class="card"><p class="hint">${targetDept}의 실무 및 교차검증 기록이 아직 없습니다.</p></div>`;
    return;
  }

  // 최신순 표시
  const ordered = [...filtered].reverse();

  container.innerHTML = ordered
    .map((a, idx) => {
      const agendaId = val(a, ['안건ID', '검증ID', 'ID']) || `#${idx + 1}`;
      const title = val(a, ['안건 제목', '과제명', '안건', '담당 부서', '부서']) || `${targetDept} 실무 검증`;
      const score = val(a, ['검증점수', '점수', '최종점수']) || '';
      const step1 = val(a, ['1단계: 팀원 구글검색 원문 & 출처URL', '1단계', '구글검색 원문']) || '(기록 없음)';
      const step2 = val(a, ['2단계: 팀원 1차 실무 초안', '2단계', '1차 실무 초안']) || '(기록 없음)';
      const step3 = val(a, ['3단계: 팀장 1차 판정 및 수정지시', '3단계', '팀장 1차 판정']) || '(기록 없음)';
      const step4 = val(a, ['4단계: 수정본 및 GPT·총무 교차검증 결과', '4단계', '교차검증 결과']) || '(기록 없음)';

      return `
      <article class="audit-card">
        <div class="audit-card-head">
          <div>
            <span class="tag-pill">${escapeHtml(agendaId)}</span>
            <strong>${escapeHtml(title)}</strong>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            ${score !== '' ? `<span class="score-badge">검증점수: ${escapeHtml(score)}</span>` : ''}
            <button type="button" class="btn btn-sm btn-outline open-audit-viewer" data-idx="${idx}">📄 크게 보기</button>
          </div>
        </div>

        <details class="audit-step">
          <summary><span>🔍 1단계: 팀원 구글검색 원문 & 출처URL</span><small>펼치기 ▾</small></summary>
          <div class="audit-step-body">${renderMarkdown(step1)}</div>
        </details>

        <details class="audit-step">
          <summary><span>📝 2단계: 팀원 1차 실무 초안</span><small>펼치기 ▾</small></summary>
          <div class="audit-step-body">${renderMarkdown(step2)}</div>
        </details>

        <details class="audit-step">
          <summary><span>👔 3단계: 팀장 1차 판정 및 수정지시</span><small>펼치기 ▾</small></summary>
          <div class="audit-step-body">${renderMarkdown(step3)}</div>
        </details>

        <details class="audit-step" open>
          <summary><span>🛡️ 4단계: 수정본 및 GPT·총무 교차검증 결과</span><small>펼치기 ▾</small></summary>
          <div class="audit-step-body">${renderMarkdown(step4)}</div>
        </details>
      </article>`;
    })
    .join('');

  container.querySelectorAll('.open-audit-viewer').forEach((btn) => {
    btn.addEventListener('click', () => {
      const a = ordered[Number(btn.dataset.idx)];
      if (!a) return;
      const fullText = [
        `### 1단계: 팀원 구글검색 원문 & 출처URL\n${val(a, ['1단계: 팀원 구글검색 원문 & 출처URL']) || ''}`,
        `### 2단계: 팀원 1차 실무 초안\n${val(a, ['2단계: 팀원 1차 실무 초안']) || ''}`,
        `### 3단계: 팀장 1차 판정 및 수정지시\n${val(a, ['3단계: 팀장 1차 판정 및 수정지시']) || ''}`,
        `### 4단계: 수정본 및 GPT·총무 교차검증 결과\n${val(a, ['4단계: 수정본 및 GPT·총무 교차검증 결과']) || ''}`,
      ].join('\n\n---\n\n');
      openArtifactViewer({
        title: `[${targetDept}] ${val(a, ['안건ID']) || ''} 4단계 실무·교차검증 전문`,
        text: fullText,
        file_name: `${targetDept}_검증리포트.md`,
      });
    });
  });
}

// ----------------------------------------------------------------------------
// (3) [결재] 탭: approvals + 대표 필수 코멘트 + 승인/반려/보류 3버튼
// ----------------------------------------------------------------------------
function renderApprovals() {
  const pendingCount = state.approvals.filter(
    (a) => String(val(a, ['대표 결재상태', '결재상태']) || '').trim() === '결재대기'
  ).length;

  const deskBadge = document.getElementById('pendingBadge');
  const mobBadge = document.getElementById('mobilePendingBadge');
  deskBadge.textContent = String(pendingCount);
  deskBadge.classList.toggle('hidden', pendingCount === 0);
  mobBadge.textContent = String(pendingCount);
  mobBadge.classList.toggle('hidden', pendingCount === 0);

  const container = document.getElementById('approvalList');
  if (!container) return;

  // 포커스 중인 입력창이 있으면 5초 폴링 리렌더로 커서 끊김 방지
  if (document.activeElement && container.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA') {
    return;
  }

  const filter = state.activeApprovalFilter;
  const filtered = state.approvals.filter((a) => {
    const st = String(val(a, ['대표 결재상태', '결재상태']) || '').trim();
    if (filter === '전체') return true;
    return st === filter;
  });

  if (!filtered.length) {
    container.innerHTML = `
      <div class="k-row">
        <div class="k-avatar">📋</div>
        <div class="k-col">
          <span class="k-sender">결재 안내</span>
          <div class="k-bubble other">'${escapeHtml(filter)}' 상태의 결재 안건이 없습니다.</div>
        </div>
      </div>`;
    return;
  }

  const ordered = [...filtered].reverse();

  container.innerHTML = ordered
    .map((a, idx) => {
      const approvalId = String(val(a, ['결재ID', 'ID']) || '');
      const agendaId = String(val(a, ['안건ID']) || '');
      const submittedAt = val(a, ['상신일시', '일시']) || '';
      const title = val(a, ['안건 제목', '제목']) || '결재 안건';
      const depts = val(a, ['참여 부서', '담당 부서']) || '-';
      const output = val(a, ['최종 통합 산출물 (검증 완료본)', '최종 통합 산출물', '산출물']) || '';
      const risk = val(a, ['총무팀 & GPT 핵심 리스크·보완점', '핵심 리스크·보완점', '리스크']) || '';
      const status = String(val(a, ['대표 결재상태', '결재상태']) || '결재대기').trim();
      const ceoComment = val(a, ['대표 의견 (필수 코멘트)', '대표 의견']) || '';
      const resultLog = val(a, ['처리결과']) || '';
      const isPending = status === '결재대기';
      const draftVal = state.draftComments[approvalId] || '';

      const ceoReplyBlock = !isPending
        ? `
        <div class="approval-ceo-result">
          <strong>👑 대표 결재 [${escapeHtml(status)}]:</strong> ${escapeHtml(ceoComment || '(코멘트 없음)')}
          ${resultLog ? `<div style="margin-top:4px;font-size:12px;opacity:0.85;">처리결과: ${escapeHtml(resultLog)}</div>` : ''}
        </div>`
        : '';

      return `
      <article class="approval-full-card">
        <div class="approval-full-head">
          <div>
            <div class="approval-full-title">${escapeHtml(title)}</div>
            <div class="approval-full-meta" style="margin-top:4px;">
              <span class="tag-pill">${escapeHtml(depts)}</span>
              <span class="status-pill ${isPending ? 'status-REVIEWING' : 'status-WORKING'}">${escapeHtml(status)}</span>
              <span>#${escapeHtml(approvalId || agendaId)}</span>
              <span>· ${escapeHtml(formatShortDateOrRaw(submittedAt))}</span>
            </div>
          </div>
          <button type="button" class="btn btn-sm btn-primary open-approval-viewer" data-idx="${idx}">📄 크게 보기 / 다운로드</button>
        </div>

        <div class="approval-full-body">${renderMarkdown(output || '(산출물 없음)')}</div>

        ${
          risk
            ? `<div class="approval-risk-box" style="margin-bottom:0;"><strong>🛡️ 총무팀 & GPT 핵심 리스크·보완점</strong><br/>${renderMarkdown(risk)}</div>`
            : ''
        }

        ${
          isPending
            ? `
          <div class="approval-comment-box">
            <textarea class="ceo-comment-input" data-approval-id="${escapeHtml(approvalId)}" rows="2" placeholder="대표 의견 (승인·반려·보류 시 필수 입력)...">${escapeHtml(draftVal)}</textarea>
            <div class="k-bubble-actions">
              <button type="button" class="btn btn-sm btn-success decision-btn" data-id="${escapeHtml(approvalId)}" data-decision="승인">✅ 승인</button>
              <button type="button" class="btn btn-sm btn-danger decision-btn" data-id="${escapeHtml(approvalId)}" data-decision="반려">↩️ 반려</button>
              <button type="button" class="btn btn-sm btn-hold decision-btn" data-id="${escapeHtml(approvalId)}" data-decision="보류">⏸️ 보류</button>
            </div>
          </div>`
            : ceoReplyBlock
        }
      </article>`;
    })
    .join('');

  // 입력 중 코멘트 보존
  container.querySelectorAll('.ceo-comment-input').forEach((ta) => {
    ta.addEventListener('input', () => {
      state.draftComments[ta.dataset.approvalId] = ta.value;
    });
  });

  // 크게 보기 모달
  container.querySelectorAll('.open-approval-viewer').forEach((btn) => {
    btn.addEventListener('click', () => {
      const a = ordered[Number(btn.dataset.idx)];
      if (!a) return;
      const text = val(a, ['최종 통합 산출물 (검증 완료본)', '최종 통합 산출물', '산출물']) || '';
      const risk = val(a, ['총무팀 & GPT 핵심 리스크·보완점', '핵심 리스크·보완점']) || '';
      openArtifactViewer({
        title: val(a, ['안건 제목', '제목']) || '최종 통합 산출물',
        text,
        extraBlock: risk ? `🛡️ 총무팀 & GPT 핵심 리스크·보완점\n${risk}` : '',
        file_name: `${val(a, ['결재ID']) || 'goongdy'}_최종산출물.md`,
      });
    });
  });

  // 승인 / 반려 / 보류 3버튼
  container.querySelectorAll('.decision-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const approvalId = btn.dataset.id;
      const decision = btn.dataset.decision;
      const ta = container.querySelector(`.ceo-comment-input[data-approval-id="${CSS.escape(approvalId)}"]`);
      const ceoComment = (ta ? ta.value : state.draftComments[approvalId] || '').trim();

      if (!ceoComment) {
        showToast('⚠️ 대표 의견(필수 코멘트)을 입력해야 결재할 수 있습니다.');
        ta?.focus();
        return;
      }

      btn.disabled = true;
      showToast(`📨 [${decision}] 결재를 전송 중입니다...`);

      try {
        await postCommand({
          action: 'submit_decision',
          approvalId,
          decision,
          ceoComment,
        });
        delete state.draftComments[approvalId];

        // 반려 시 시트에 자동 생성된 재작업 안건을 즉시 실행하도록 run_pending 연이어 호출
        if (decision === '반려') {
          state.isPipelineRunning = true;
          triggerRunPendingBackground(() => syncFromServer(false));
          showToast('↩️ 반려 완료! 재작업 안건 파이프라인을 백그라운드에서 즉시 가동했습니다.');
        } else {
          showToast(`✅ [${decision}] 결재가 정상 반영되었습니다.`);
        }

        await syncFromServer(false);
      } catch (err) {
        showToast(`⚠️ 결재 전송 실패: ${err.message}`);
        btn.disabled = false;
      }
    });
  });
}

// ----------------------------------------------------------------------------
// (4) [브리핑] 탭: rulebook 6대 필터
// ----------------------------------------------------------------------------
function renderRulebook() {
  const container = document.getElementById('rulebookList');
  if (!container) return;

  const filter = state.activeRulebookFilter;
  const filtered = state.rulebook.filter((r) => {
    if (filter === '전체') return true;
    const cat = String(val(r, ['구분', '카테고리']) || '').trim();
    return cat === filter || cat.includes(filter);
  });

  if (!filtered.length) {
    container.innerHTML = `<p class="hint" style="padding:12px;">'${escapeHtml(filter)}' 구분의 기록이 없습니다.</p>`;
    return;
  }

  const ordered = [...filtered].reverse();

  container.innerHTML = ordered
    .map((r, idx) => {
      const cat = val(r, ['구분', '카테고리']) || '기타';
      const date = val(r, ['등록/갱신일', '등록일', '갱신일']) || '';
      const dept = val(r, ['담당부서', '담당 부서']) || '전사';
      const title = val(r, ['제목/키워드', '제목']) || '(제목 없음)';
      const detail = val(r, ['상세 내용 (전 부서 의무 참조 기준)', '상세 내용', '내용']) || '';

      return `
      <div class="rulebook-card" data-idx="${idx}">
        <div class="rulebook-head">
          <div>
            <span class="tag-pill">${escapeHtml(cat)}</span>
            <strong>${escapeHtml(title)}</strong>
          </div>
          <small style="color:var(--muted)">${escapeHtml(dept)} · ${escapeHtml(formatShortDateOrRaw(date))}</small>
        </div>
        <div class="rulebook-body">${escapeHtml(detail)}</div>
      </div>`;
    })
    .join('');

  container.querySelectorAll('.rulebook-card').forEach((card) => {
    card.addEventListener('click', () => {
      const r = ordered[Number(card.dataset.idx)];
      if (!r) return;
      openArtifactViewer({
        title: `[${val(r, ['구분']) || '브리핑'}] ${val(r, ['제목/키워드', '제목']) || ''}`,
        text: val(r, ['상세 내용 (전 부서 의무 참조 기준)', '상세 내용', '내용']) || '',
        file_name: `${val(r, ['제목/키워드', '제목']) || 'rulebook'}.md`,
      });
    });
  });
}

// ============================================================================
// 이벤트 바인딩
// ============================================================================
function bindEvents() {
  // 4개 메인 탭 전환 (PC & 모바일 동기화)
  document.querySelectorAll('.nav-btn[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      document.querySelectorAll('.nav-btn[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tab}`));
    });
  });

  // 부서톡 서브탭 전환 (팀장 회의실 vs 4부서 감사)
  document.querySelectorAll('#deptSubTabs .subtab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeDeptSubtab = btn.dataset.subtab;
      document.querySelectorAll('#deptSubTabs .subtab-btn').forEach((b) => b.classList.toggle('active', b === btn));
      const isDebate = state.activeDeptSubtab === 'debates';
      document.getElementById('deptDebatesView').classList.toggle('hidden', !isDebate);
      document.getElementById('deptAuditsView').classList.toggle('hidden', isDebate);
      if (!isDebate) renderAudits();
    });
  });

  // 결재 필터
  document.querySelectorAll('#approvalFilters .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.activeApprovalFilter = chip.dataset.filter;
      document.querySelectorAll('#approvalFilters .chip').forEach((c) => c.classList.toggle('active', c === chip));
      renderApprovals();
    });
  });

  // 브리핑 룰북 필터
  document.querySelectorAll('#rulebookFilters .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.activeRulebookFilter = chip.dataset.filter;
      document.querySelectorAll('#rulebookFilters .chip').forEach((c) => c.classList.toggle('active', c === chip));
      renderRulebook();
    });
  });

  // 안건 투척 및 회의 개시 (create_agenda -> 즉시 run_pending 백그라운드 호출)
  document.getElementById('agendaForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const category = document.getElementById('agendaCategory').value;
    const teamSelect = document.getElementById('agendaTeamSelect').value;
    const agendaInput = document.getElementById('agendaText');
    const agendaText = agendaInput.value.trim();
    if (!agendaText) return;

    const submitBtn = document.getElementById('agendaSubmitBtn');
    submitBtn.disabled = true;
    submitBtn.textContent = '📨 안건 등록 중...';

    try {
      await postCommand({
        action: 'create_agenda',
        category,
        agendaText,
        teamSelect,
      });

      agendaInput.value = '';
      state.isPipelineRunning = true;
      document.getElementById('pipelineRunningTag')?.classList.remove('hidden');

      // 1~3분 소요 파이프라인을 백그라운드로 즉시 실행 (fire-and-forget)
      triggerRunPendingBackground(() => syncFromServer(false));

      showToast('🚀 안건 투척 완료! 팀장 회의 및 교차검증 파이프라인이 가동되었습니다 (5초 자동 갱신)');
      await syncFromServer(false);
    } catch (err) {
      showToast(`⚠️ 안건 등록 실패: ${err.message}`);
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = '🚀 안건 투척 및 회의 개시';
    }
  });

  // 🔄 멈춘 안건 강제 재실행 (retry_agenda)
  document.getElementById('retryAgendaBtn').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const agendaId = btn.dataset.agendaId;
    if (!agendaId) return;

    btn.disabled = true;
    btn.textContent = '🔄 재실행 요청 중...';
    state.isPipelineRunning = true;
    document.getElementById('pipelineRunningTag')?.classList.remove('hidden');

    try {
      await postCommand({ action: 'retry_agenda', agendaId });
      showToast(`🔄 [${agendaId}] 안건을 초기화 후 강제 재가동했습니다! (5초 자동 갱신)`);
      await syncFromServer(false);
    } catch (err) {
      showToast(`⚠️ 강제 재실행 실패: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = '🔄 강제 재실행';
    }
  });

  // 수동 대기안건 실행 버튼
  document.getElementById('runPendingManualBtn').addEventListener('click', () => {
    state.isPipelineRunning = true;
    document.getElementById('pipelineRunningTag')?.classList.remove('hidden');
    triggerRunPendingBackground(() => syncFromServer(false));
    showToast('⚡ 대기 안건 파이프라인(run_pending)을 백그라운드에서 실행했습니다.');
  });

  // 즉시 동기화 & 테마 토글
  document.getElementById('refreshNowBtn').addEventListener('click', () => syncFromServer(true));
  document.getElementById('themeToggleBtn').addEventListener('click', toggleTheme);

  // CCTV 바 & 팝업 스위처
  document.querySelectorAll('#cctvBar .cctv-btn, #cctvModalSwitcher .cctv-btn').forEach((btn) => {
    btn.addEventListener('click', () => openCctvPopup(btn.dataset.room));
  });

  // 모달 닫기
  document.querySelectorAll('.close-modal').forEach((btn) => {
    btn.addEventListener('click', () => {
      const modal = btn.closest('.modal');
      modal.classList.add('hidden');
      if (modal.id === 'cctvModal' && cctvCanvas) cctvCanvas.stop();
    });
  });
}

// ============================================================================
// CCTV 팝업 & 산출물 크게 보기 모달
// ============================================================================
function openCctvPopup(roomId) {
  if (!roomId || !cctvCanvas) return;
  const room = cctvCanvas.rooms.find((r) => r.id === roomId);
  if (!room) return;

  cctvCanvas.setStaffData(buildEffectiveStaff());
  cctvCanvas.zoomToRoom(roomId);
  cctvCanvas.start();

  document.getElementById('cctvModalTitle').textContent = `REC  ${room.cam} · ${room.label}`;
  document.querySelectorAll('#cctvModalSwitcher .cctv-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.room === roomId);
  });
  document.getElementById('cctvModal').classList.remove('hidden');
}

function openArtifactViewer({ title, text, extraBlock = '', file_name = 'goongdy_output.md' }) {
  const modal = document.getElementById('artifactModal');
  const titleEl = document.getElementById('artifactTitle');
  const badgeEl = document.getElementById('artifactTypeBadge');
  const subTabs = document.getElementById('artifactSubTabs');
  const bodyEl = document.getElementById('artifactBody');
  const footerEl = document.getElementById('artifactFooter');

  const htmlMatch = String(text || '').match(/```html\s*([\s\S]*?)```/i);
  const extractedHtml = htmlMatch ? htmlMatch[1].trim() : null;

  titleEl.textContent = title || '상세 보기';
  badgeEl.textContent = extractedHtml ? 'HTML' : 'TEXT';
  subTabs.classList.toggle('hidden', !extractedHtml);

  let activeView = extractedHtml ? 'preview' : 'text';

  const renderBody = () => {
    if (extractedHtml && activeView === 'preview') {
      bodyEl.innerHTML = `<div class="html-preview-frame">${extractedHtml}</div>`;
    } else if (extractedHtml && activeView === 'html') {
      bodyEl.innerHTML = `<pre class="md-pre"><code>${escapeHtml(extractedHtml)}</code></pre>`;
    } else {
      const extraHtml = extraBlock
        ? `<div class="md-quote">${renderMarkdown(extraBlock)}</div>`
        : '';
      bodyEl.innerHTML = `${extraHtml}<div>${renderMarkdown(text || '(내용 없음)')}</div>`;
    }
  };

  subTabs.querySelectorAll('.chip').forEach((chip) => {
    chip.classList.toggle('active', chip.dataset.view === activeView);
    chip.onclick = () => {
      activeView = chip.dataset.view;
      subTabs.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c.dataset.view === activeView));
      renderBody();
    };
  });

  footerEl.innerHTML = `
    <button type="button" class="btn btn-sm btn-outline" id="artCopyText">📋 텍스트 복사</button>
    <button type="button" class="btn btn-sm btn-outline" id="artDownloadMd">⬇️ .md 다운로드</button>
    ${extractedHtml ? `<button type="button" class="btn btn-sm btn-primary" id="artCopyHtml">📋 HTML 복사</button>` : ''}
  `;

  footerEl.querySelector('#artCopyText')?.addEventListener('click', () => {
    navigator.clipboard.writeText(text || '');
    showToast('📋 클립보드에 복사되었습니다!');
  });
  footerEl.querySelector('#artDownloadMd')?.addEventListener('click', () => {
    const blob = new Blob([text || ''], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file_name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });
  footerEl.querySelector('#artCopyHtml')?.addEventListener('click', () => {
    navigator.clipboard.writeText(extractedHtml);
    showToast('📋 완성형 HTML이 복사되었습니다!');
  });

  renderBody();
  modal.classList.remove('hidden');
}

// ============================================================================
// 유틸리티 & 마크다운 파서
// ============================================================================
function val(obj, keys) {
  if (!obj || typeof obj !== 'object') return '';
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && String(obj[k]).trim() !== '') {
      return obj[k];
    }
  }
  // 공백 차이 대응 정규화 검색
  const normMap = {};
  for (const [k, v] of Object.entries(obj)) {
    normMap[k.replace(/\s+/g, '')] = v;
  }
  for (const k of keys) {
    const nk = k.replace(/\s+/g, '');
    if (normMap[nk] !== undefined && normMap[nk] !== null && String(normMap[nk]).trim() !== '') {
      return normMap[nk];
    }
  }
  return '';
}

function getMeetingStatusClass(status) {
  if (status === '진행중') return 'status-WORKING';
  if (status === '결재상신완료') return 'status-REVIEWING';
  if (status === '오류') return 'status-OFF_DUTY';
  return 'status-OFF_DUTY';
}

function getSpeakerAvatar(speaker) {
  if (speaker.includes('한도윤') || speaker.includes('도서')) return '📚';
  if (speaker.includes('강시우') || speaker.includes('음악')) return '🎸';
  if (speaker.includes('서진우') || speaker.includes('어플')) return '📱';
  if (speaker.includes('최진혁') || speaker.includes('총무')) return '🛡️';
  return '👔';
}

function initTheme() {
  const saved = localStorage.getItem('goongdy_theme') || 'light';
  applyTheme(saved);
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme') || 'light';
  const next = cur === 'light' ? 'dark' : 'light';
  localStorage.setItem('goongdy_theme', next);
  applyTheme(next);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const btn = document.getElementById('themeToggleBtn');
  if (btn) btn.textContent = theme === 'light' ? '🌙 다크' : '☀️ 화이트';
}

function formatTimeShort(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatDateOnly(raw) {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' });
}

function formatShortDateOrRaw(raw) {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), 3800);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function renderMarkdown(str) {
  let text = String(str ?? '');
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
    const body = tableRows.slice(2);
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
      tableRows.push(trimmed.slice(1, -1).split('|').map((c) => c.trim()));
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
  html = html.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener" style="color:#2563eb;text-decoration:underline;">$1</a>');
  return html;
}

init();
