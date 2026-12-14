/**
 * Goongdy Company (궁디컴퍼니) 도트(픽셀아트) 시멘트 벽 오피스 Canvas 엔진
 * ------------------------------------------------------------
 * - Phase 2 MVP: 시멘트 바닥 + 구역 구획 + 책상 8개 + 회의실 + 휴게실 + 현관 경비 초소
 * - 상태별 애니메이션: WORKING(타이핑), MEETING(회의실 집합), REVIEWING(결재 알림 !),
 *   IDLE(휴게실 휴식), OFF_DUTY(퇴근), NIGHT_WATCH(야간 조명 소등 + 당직 스탠드 점등),
 *   GUEST_MODE(사전 등록 손님 로비 입장 + 경비원 이철수 환영 말풍선)
 * - 추후 Phase 4 나노바나나 스프라이트 교체를 위한 setCustomSprites() 모듈 훅 지원
 */

export class GoongdyOfficeCanvas {
  constructor(canvasEl, options = {}) {
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext('2d');
    this.width = 920;
    this.height = 580;
    this.canvas.width = this.width;
    this.canvas.height = this.height;

    this.staffList = [];
    this.animatedPos = {}; // 부드러운 이동 보간용 좌표
    this.isNightMode = false;
    this.guestName = null;
    this.selectedStaffId = null;
    this.onSelectStaff = options.onSelectStaff || (() => {});
    this.customSprites = {}; // Phase 4 리모델링용 스프라이트 훅

    this.frame = 0;
    this.rafId = null;

    // 8인 고정 책상 좌표 및 캐릭터 팔레트 (조직 대장 기준)
    this.staffMeta = {
      kang_siwoo:   { deskX: 110, deskY: 360, shirt: '#ec4899', hair: '#1e1b4b', badge: '팀장' },
      yoon_haneul:  { deskX: 215, deskY: 360, shirt: '#f472b6', hair: '#451a03', badge: '팀원' },
      han_doyoon:   { deskX: 410, deskY: 360, shirt: '#3b82f6', hair: '#0f172a', badge: '팀장' },
      oh_jihoon:    { deskX: 515, deskY: 360, shirt: '#60a5fa', hair: '#312e81', badge: '팀원' },
      choi_jinhyuk: { deskX: 700, deskY: 360, shirt: '#10b981', hair: '#334155', badge: '팀장' },
      cho_eunbi:    { deskX: 805, deskY: 360, shirt: '#34d399', hair: '#713f12', badge: '팀원' },
      yoo_sungmin:  { deskX: 760, deskY: 455, shirt: '#f59e0b', hair: '#1c1917', badge: '당직' },
      lee_chulsoo:  { deskX: 460, deskY: 515, shirt: '#1e3a8a', hair: '#64748b', badge: '경비' },
    };

    // 회의실(아침 09:00 팀원 3인) 및 휴게실 좌표
    this.meetingSpots = {
      yoon_haneul: { x: 410, y: 145 },
      oh_jihoon:   { x: 465, y: 165 },
      cho_eunbi:   { x: 520, y: 145 },
      kang_siwoo:  { x: 410, y: 105 },
      han_doyoon:  { x: 465, y: 105 },
      choi_jinhyuk:{ x: 520, y: 105 },
    };

    this.loungeSpots = [
      { x: 720, y: 135 },
      { x: 775, y: 135 },
      { x: 830, y: 155 },
    ];

    this.bindEvents();
  }

  setCustomSprites(spriteMap) {
    this.customSprites = spriteMap || {};
  }

  setStaffData(staffList) {
    this.staffList = staffList || [];
    for (const s of this.staffList) {
      if (!this.animatedPos[s.id]) {
        const target = this.getTargetPosition(s);
        this.animatedPos[s.id] = { x: target.x, y: target.y };
      }
    }
  }

  setNightMode(isNight) {
    this.isNightMode = Boolean(isNight);
  }

  setGuestMode(guestName) {
    this.guestName = guestName || null;
  }

  getTargetPosition(staff) {
    const meta = this.staffMeta[staff.id] || { deskX: 460, deskY: 300 };

    if (staff.role === 'security') {
      return { x: meta.deskX, y: meta.deskY };
    }
    if (staff.role === 'night_watch') {
      return { x: meta.deskX, y: meta.deskY };
    }
    if (staff.status === 'MEETING' && this.meetingSpots[staff.id]) {
      return this.meetingSpots[staff.id];
    }
    if (staff.status === 'IDLE') {
      const idx = Math.abs(staff.id.length) % this.loungeSpots.length;
      return this.loungeSpots[idx];
    }
    return { x: meta.deskX, y: meta.deskY };
  }

  bindEvents() {
    this.canvas.addEventListener('click', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const scaleX = this.width / rect.width;
      const scaleY = this.height / rect.height;
      const cx = (e.clientX - rect.left) * scaleX;
      const cy = (e.clientY - rect.top) * scaleY;

      for (const s of this.staffList) {
        if (this.isNightMode && s.status === 'OFF_DUTY' && s.role !== 'night_watch' && s.role !== 'security') {
          continue;
        }
        const pos = this.animatedPos[s.id];
        if (!pos) continue;
        if (Math.abs(cx - pos.x) <= 24 && Math.abs(cy - pos.y) <= 28) {
          this.selectedStaffId = s.id;
          this.onSelectStaff(s);
          return;
        }
      }
      this.selectedStaffId = null;
    });
  }

  start() {
    if (this.rafId) return;
    const loop = () => {
      this.frame++;
      this.updatePositions();
      this.render();
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  updatePositions() {
    for (const s of this.staffList) {
      const target = this.getTargetPosition(s);
      const cur = this.animatedPos[s.id] || { x: target.x, y: target.y };
      cur.x += (target.x - cur.x) * 0.08;
      cur.y += (target.y - cur.y) * 0.08;
      this.animatedPos[s.id] = cur;
    }
  }

  render() {
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;

    // 1. 시멘트 바닥 (타일 패턴)
    this.drawCementFloor(ctx);

    // 2. 구역 벽면 및 라벨 (시멘트 벽 뼈대)
    this.drawRoomsAndWalls(ctx);

    // 3. 가구(책상 8개, 대표실 책상, 회의 테이블, 휴게실 소파/커피머신, 경비 초소)
    this.drawFurniture(ctx);

    // 4. 캐릭터 렌더링 (Y좌표 정렬)
    const visibleStaff = this.staffList.filter((s) => {
      if (this.isNightMode && s.role !== 'night_watch' && s.role !== 'security') {
        return false; // 야간에는 일반 6인 퇴근
      }
      if (!this.isNightMode && s.role === 'night_watch' && s.status === 'OFF_DUTY') {
        return false; // 주간에는 야간 당직 퇴근(대기)
      }
      return true;
    });

    visibleStaff.sort((a, b) => (this.animatedPos[a.id]?.y || 0) - (this.animatedPos[b.id]?.y || 0));

    for (const s of visibleStaff) {
      const pos = this.animatedPos[s.id] || this.getTargetPosition(s);
      this.drawPixelCharacter(ctx, s, Math.round(pos.x), Math.round(pos.y));
    }

    // 5. 손님(Guest) 캐릭터 렌더링 (로비)
    if (this.guestName) {
      this.drawGuestCharacter(ctx, 370, 520, this.guestName);
    }

    // 6. 야간 당직 오버레이 (조명 소등 + 유성민 스탠드 및 경비 초소 조명)
    if (this.isNightMode) {
      this.drawNightOverlay(ctx);
    }

    // 7. 말풍선 렌더링 (어둠 위에도 선명하게 보이도록 최상단 레이어)
    for (const s of visibleStaff) {
      const pos = this.animatedPos[s.id] || this.getTargetPosition(s);
      if (s.bubble_text) {
        const highlight = s.id === this.selectedStaffId || s.role === 'security' || s.status === 'REVIEWING' || s.status === 'MEETING';
        if (highlight || visibleStaff.length <= 4 || this.frame % 360 < 360) {
          this.drawSpeechBubble(ctx, Math.round(pos.x), Math.round(pos.y) - 34, s.bubble_text, s.status === 'REVIEWING');
        }
      }
    }

    // 8. 상단 상태 HUD 워터마크
    this.drawTopHud(ctx);
  }

  drawCementFloor(ctx) {
    ctx.fillStyle = '#4b5563';
    ctx.fillRect(0, 0, this.width, this.height);

    // 시멘트 콘크리트 타일 그리드
    const tile = 32;
    for (let y = 0; y < this.height; y += tile) {
      for (let x = 0; x < this.width; x += tile) {
        const shade = ((x / tile + y / tile) % 2 === 0) ? '#525b68' : '#4b5563';
        ctx.fillStyle = shade;
        ctx.fillRect(x, y, tile - 1, tile - 1);
      }
    }
  }

  drawRoomsAndWalls(ctx) {
    const rooms = [
      { x: 20,  y: 44,  w: 270, h: 170, label: '대표실 (CEO OFFICE)',       accent: '#f59e0b' },
      { x: 310, y: 44,  w: 300, h: 170, label: '회의실 (09:00 아침 회의)',   accent: '#a855f7' },
      { x: 630, y: 44,  w: 270, h: 170, label: '휴게실 (LOUNGE)',           accent: '#06b6d4' },
      { x: 20,  y: 250, w: 280, h: 220, label: '마케팅실 (MARKETING)',      accent: '#ec4899' },
      { x: 320, y: 250, w: 280, h: 220, label: '비즈니스실 (BUSINESS)',     accent: '#3b82f6' },
      { x: 620, y: 250, w: 280, h: 220, label: '인사총무실 & 당직석 (HR)',  accent: '#10b981' },
    ];

    for (const r of rooms) {
      // 시멘트 내부 구역
      ctx.fillStyle = 'rgba(30, 41, 59, 0.35)';
      ctx.fillRect(r.x, r.y, r.w, r.h);

      // 콘크리트 외벽 테두리
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 4;
      ctx.strokeRect(r.x, r.y, r.w, r.h);

      // 구역 명판
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(r.x + 8, r.y + 8, r.label.length * 9 + 20, 22);
      ctx.fillStyle = r.accent;
      ctx.fillRect(r.x + 8, r.y + 8, 4, 22);

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 11px "Pretendard", monospace';
      ctx.fillText(r.label, r.x + 18, r.y + 23);
    }

    // 최하단 로비 & 경비 초소
    ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
    ctx.fillRect(280, 480, 360, 88);
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 3;
    ctx.strokeRect(280, 480, 360, 88);

    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 11px "Pretendard", monospace';
    ctx.fillText('🛡️ 로비 & 보안 경비 초소 (블랙박스 상시 감시)', 318, 498);
  }

  drawFurniture(ctx) {
    // 대표실 책상 + 결재함
    this.drawDesk(ctx, 110, 120, 110, 40, '#78350f', true);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(190, 128, 18, 12); // 결재함

    // 회의실 대형 테이블
    ctx.fillStyle = '#64748b';
    ctx.fillRect(390, 118, 150, 48);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.strokeRect(390, 118, 150, 48);

    // 휴게실 소파 & 커피머신
    ctx.fillStyle = '#0e7490';
    ctx.fillRect(700, 100, 100, 28); // 소파
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(835, 95, 34, 42); // 커피머신
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(845, 105, 6, 6); // 전원 LED

    // 6인 정규 부서 책상 (각 팀장/팀원)
    const desks = [
      { x: 82,  y: 320, label: '강시우' },
      { x: 187, y: 320, label: '윤하늘' },
      { x: 382, y: 320, label: '한도윤' },
      { x: 487, y: 320, label: '오지훈' },
      { x: 672, y: 320, label: '최진혁' },
      { x: 777, y: 320, label: '조은비' },
    ];
    for (const d of desks) {
      this.drawDesk(ctx, d.x, d.y, 58, 28, '#475569', !this.isNightMode);
    }

    // 7번 책상: 유성민 야간 당직석 + 스탠드
    this.drawDesk(ctx, 730, 415, 64, 28, '#334155', this.isNightMode);
    // 책상 스탠드
    ctx.fillStyle = this.isNightMode ? '#fde047' : '#64748b';
    ctx.fillRect(782, 418, 8, 8);

    // 8번 책상: 경비원 이철수 초소 데스크 + CCTV 모니터 2대
    this.drawDesk(ctx, 495, 515, 76, 26, '#1e293b', true);
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(505, 520, 14, 10); // CCTV 1
    ctx.fillRect(525, 520, 14, 10); // CCTV 2
  }

  drawDesk(ctx, x, y, w, h, color, monitorOn) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);

    // 모니터
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x + w / 2 - 12, y + 4, 24, 14);
    ctx.fillStyle = monitorOn ? '#38bdf8' : '#334155';
    ctx.fillRect(x + w / 2 - 10, y + 6, 20, 10);
  }

  drawPixelCharacter(ctx, staff, x, y) {
    const meta = this.staffMeta[staff.id] || { shirt: '#94a3b8', hair: '#1e293b', badge: '' };
    const isWorking = staff.status === 'WORKING' || staff.status === 'NIGHT_WATCH';
    const bob = isWorking ? (Math.floor(this.frame / 14) % 2) * 2 : 0;

    // 커스텀 스프라이트(Phase 4 나노바나나 리모델링)가 등록된 경우 우선 사용
    if (this.customSprites[staff.id]) {
      ctx.drawImage(this.customSprites[staff.id], x - 16, y - 24 + bob, 32, 32);
    } else {
      // 그림자
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(x - 10, y + 10, 20, 5);

      // 다리
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(x - 7, y + 2, 5, 10);
      ctx.fillRect(x + 2, y + 2, 5, 10);

      // 몸통(유니폼/셔츠)
      ctx.fillStyle = meta.shirt;
      ctx.fillRect(x - 10, y - 10 + bob, 20, 14);

      // 타이핑 팔 모션
      const armOffset = isWorking ? ((Math.floor(this.frame / 8) % 2) * 2) : 0;
      ctx.fillStyle = '#fde68a';
      ctx.fillRect(x - 13, y - 6 + bob - armOffset, 4, 7);
      ctx.fillRect(x + 9, y - 6 + bob + armOffset, 4, 7);

      // 얼굴
      ctx.fillStyle = '#fde68a';
      ctx.fillRect(x - 8, y - 24 + bob, 16, 14);

      // 머리카락
      ctx.fillStyle = meta.hair;
      ctx.fillRect(x - 9, y - 26 + bob, 18, 6);
      ctx.fillRect(x - 9, y - 22 + bob, 3, 6);
      ctx.fillRect(x + 6, y - 22 + bob, 3, 6);

      // 눈
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(x - 4, y - 18 + bob, 2, 3);
      ctx.fillRect(x + 2, y - 18 + bob, 2, 3);
    }

    // 선택된 직원 하이라이트 링
    if (this.selectedStaffId === staff.id) {
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 2;
      ctx.strokeRect(x - 16, y - 30, 32, 46);
    }

    // 결재/검수 알림 노란 '!' 아이콘 점멸
    if (staff.status === 'REVIEWING') {
      const pulse = Math.floor(this.frame / 20) % 2 === 0;
      ctx.fillStyle = pulse ? '#facc15' : '#f59e0b';
      ctx.fillRect(x + 12, y - 32, 14, 14);
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 11px monospace';
      ctx.fillText('!', x + 17, y - 21);
    }

    // 이름표
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(x - 28, y + 16, 56, 15);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 10px "Pretendard", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${staff.name}`, x, y + 27);
    ctx.textAlign = 'left';
  }

  drawGuestCharacter(ctx, x, y, guestName) {
    const bob = (Math.floor(this.frame / 22) % 2) * 2;
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(x - 10, y + 10, 20, 5);
    ctx.fillStyle = '#475569';
    ctx.fillRect(x - 7, y + 2, 5, 10);
    ctx.fillRect(x + 2, y + 2, 5, 10);
    ctx.fillStyle = '#a855f7'; // 손님 전용 보라색 재킷
    ctx.fillRect(x - 10, y - 10 + bob, 20, 14);
    ctx.fillStyle = '#fde68a';
    ctx.fillRect(x - 8, y - 24 + bob, 16, 14);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x - 9, y - 26 + bob, 18, 6);
    ctx.fillRect(x - 4, y - 18 + bob, 2, 3);
    ctx.fillRect(x + 2, y - 18 + bob, 2, 3);

    ctx.fillStyle = '#7e22ce';
    ctx.fillRect(x - 34, y + 16, 68, 15);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 10px "Pretendard", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`손님: ${guestName.slice(0, 6)}`, x, y + 27);
    ctx.textAlign = 'left';
  }

  drawNightOverlay(ctx) {
    ctx.save();
    ctx.fillStyle = 'rgba(7, 11, 24, 0.68)';
    ctx.fillRect(0, 0, this.width, this.height);

    // 유성민 야간 당직 스탠드 빛
    const grad1 = ctx.createRadialGradient(765, 435, 10, 765, 435, 105);
    grad1.addColorStop(0, 'rgba(253, 224, 71, 0.42)');
    grad1.addColorStop(1, 'rgba(253, 224, 71, 0)');
    ctx.fillStyle = grad1;
    ctx.beginPath();
    ctx.arc(765, 435, 105, 0, Math.PI * 2);
    ctx.fill();

    // 경비원 이철수 초소 보안등
    const grad2 = ctx.createRadialGradient(485, 520, 10, 485, 520, 95);
    grad2.addColorStop(0, 'rgba(56, 189, 248, 0.30)');
    grad2.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = grad2;
    ctx.beginPath();
    ctx.arc(485, 520, 95, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawSpeechBubble(ctx, x, y, text, isAlert = false) {
    const clipped = text.length > 22 ? text.slice(0, 21) + '…' : text;
    ctx.font = '11px "Pretendard", sans-serif';
    const textW = ctx.measureText(clipped).width;
    const padX = 8;
    const boxW = Math.min(200, textW + padX * 2);
    const boxH = 22;

    let bx = x - boxW / 2;
    bx = Math.max(8, Math.min(this.width - boxW - 8, bx));
    const by = Math.max(36, y - boxH);

    ctx.fillStyle = isAlert ? '#fef08a' : 'rgba(255, 255, 255, 0.95)';
    ctx.fillRect(bx, by, boxW, boxH);
    ctx.strokeStyle = isAlert ? '#ca8a04' : '#334155';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(bx, by, boxW, boxH);

    ctx.fillStyle = '#0f172a';
    ctx.fillText(clipped, bx + padX, by + 15);
  }

  drawTopHud(ctx) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.fillRect(0, 0, this.width, 32);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 12px "Pretendard", monospace';
    const modeLabel = this.isNightMode
      ? '🌙 NIGHT WATCH MODE (18:00~09:00 당직 1인 + 경비원 가동)'
      : '☀️ REGULAR WORK MODE (09:00~18:00 전 부서 6인 + 경비원 가동)';
    ctx.fillText(`Goongdy Company HQ  |  ${modeLabel}`, 14, 20);

    if (this.guestName) {
      ctx.fillStyle = '#c084fc';
      ctx.fillText(`👁️ 손님 관람 모드 (${this.guestName})`, this.width - 210, 20);
    }
  }
}
