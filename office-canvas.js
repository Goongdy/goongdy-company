/**
 * Goongdy Company (궁디컴퍼니) 도트(픽셀아트) 시멘트 벽 오피스 Canvas 엔진 v2
 * ------------------------------------------------------------
 * - 모바일 가로 스크롤 대응 고해상도 캔버스 + 부서 클릭 시 CCTV 확대 줌 모드
 * - 상태별 애니메이션: WORKING, MEETING, REVIEWING(!), IDLE, OFF_DUTY, NIGHT_WATCH, GUEST_MODE
 * - Phase 4 나노바나나 스프라이트 교체를 위한 setCustomSprites() 모듈 훅 지원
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
    this.animatedPos = {};
    this.isNightMode = false;
    this.guestName = null;
    this.selectedStaffId = null;
    this.onSelectStaff = options.onSelectStaff || (() => {});
    this.onRoomClick = options.onRoomClick || null;
    this.onZoomChange = options.onZoomChange || (() => {});
    this.isPopup = Boolean(options.isPopup);
    this.customSprites = {};

    // CCTV 확대 줌 상태
    this.activeRoomId = null;
    this.camera = { x: 0, y: 0, zoom: 1 };
    this.targetCamera = { x: 0, y: 0, zoom: 1 };

    this.frame = 0;
    this.rafId = null;

    // 구역 정의 (클릭 시 CCTV 줌 대상)
    this.rooms = [
      { id: 'ceo',       cam: 'CAM-01', x: 20,  y: 44,  w: 270, h: 170, label: '대표실 (CEO OFFICE)',       accent: '#f59e0b' },
      { id: 'meeting',   cam: 'CAM-02', x: 310, y: 44,  w: 300, h: 170, label: '회의실 (09:00 아침 회의)',   accent: '#a855f7' },
      { id: 'lounge',    cam: 'CAM-03', x: 630, y: 44,  w: 270, h: 170, label: '휴게실 (LOUNGE)',           accent: '#06b6d4' },
      { id: 'marketing', cam: 'CAM-04', x: 20,  y: 250, w: 280, h: 220, label: '마케팅실 (MARKETING)',      accent: '#ec4899' },
      { id: 'business',  cam: 'CAM-05', x: 320, y: 250, w: 280, h: 220, label: '비즈니스실 (BUSINESS)',     accent: '#3b82f6' },
      { id: 'hr',        cam: 'CAM-06', x: 620, y: 250, w: 280, h: 220, label: '인사총무실 & 당직석 (HR)',  accent: '#10b981' },
      { id: 'lobby',     cam: 'CAM-07', x: 280, y: 480, w: 360, h: 88,  label: '로비 & 보안 경비 초소',      accent: '#fbbf24' },
    ];

    this.staffMeta = {
      kang_siwoo:   { deskX: 110, deskY: 360, shirt: '#ec4899', hair: '#1e1b4b' },
      yoon_haneul:  { deskX: 215, deskY: 360, shirt: '#f472b6', hair: '#451a03' },
      han_doyoon:   { deskX: 410, deskY: 360, shirt: '#3b82f6', hair: '#0f172a' },
      oh_jihoon:    { deskX: 515, deskY: 360, shirt: '#60a5fa', hair: '#312e81' },
      choi_jinhyuk: { deskX: 700, deskY: 360, shirt: '#10b981', hair: '#334155' },
      cho_eunbi:    { deskX: 805, deskY: 360, shirt: '#34d399', hair: '#713f12' },
      yoo_sungmin:  { deskX: 760, deskY: 450, shirt: '#f59e0b', hair: '#1c1917' },
      lee_chulsoo:  { deskX: 460, deskY: 525, shirt: '#1e3a8a', hair: '#64748b' },
    };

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

  /**
   * CCTV 부서 확대 줌 (roomId가 null이면 전체 뷰 복귀)
   */
  zoomToRoom(roomId) {
    if (!roomId) {
      this.activeRoomId = null;
      this.targetCamera = { x: 0, y: 0, zoom: 1 };
      this.onZoomChange(null);
      return;
    }

    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) return;

    this.activeRoomId = roomId;
    const zoom = Math.min(this.width / (room.w + 60), this.height / (room.h + 90), 2.5);
    const centerX = room.x + room.w / 2;
    const centerY = room.y + room.h / 2;
    const camX = Math.max(0, Math.min(this.width - this.width / zoom, centerX - this.width / (2 * zoom)));
    const camY = Math.max(0, Math.min(this.height - this.height / zoom, centerY - this.height / (2 * zoom)));

    this.targetCamera = { x: camX, y: camY, zoom };
    this.onZoomChange(room);
  }

  getTargetPosition(staff) {
    const meta = this.staffMeta[staff.id] || { deskX: 460, deskY: 300 };
    if (staff.role === 'security' || staff.role === 'night_watch') {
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
      const screenX = ((e.clientX - rect.left) / rect.width) * this.width;
      const screenY = ((e.clientY - rect.top) / rect.height) * this.height;

      // 현재 카메라 변환 역산 (월드 좌표)
      const wx = screenX / this.camera.zoom + this.camera.x;
      const wy = screenY / this.camera.zoom + this.camera.y;

      // 1) 캐릭터 클릭 우선 확인
      for (const s of this.staffList) {
        if (this.isNightMode && s.role !== 'night_watch' && s.role !== 'security') continue;
        const pos = this.animatedPos[s.id];
        if (!pos) continue;
        if (Math.abs(wx - pos.x) <= 24 && Math.abs(wy - pos.y) <= 28) {
          this.selectedStaffId = s.id;
          this.onSelectStaff(s);
          return;
        }
      }

      // 2) 방(부서) 클릭 시: 메인 오피스면 CCTV 팝업 콜백 호출, 팝업이면 줌 유지
      for (const r of this.rooms) {
        if (wx >= r.x && wx <= r.x + r.w && wy >= r.y && wy <= r.y + r.h) {
          if (this.onRoomClick) {
            this.onRoomClick(r);
          } else if (!this.isPopup) {
            this.zoomToRoom(this.activeRoomId === r.id ? null : r.id);
          }
          return;
        }
      }

      if (!this.isPopup && !this.onRoomClick) {
        this.zoomToRoom(null);
      }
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
    // 부드러운 카메라 줌 보간
    this.camera.x += (this.targetCamera.x - this.camera.x) * 0.14;
    this.camera.y += (this.targetCamera.y - this.camera.y) * 0.14;
    this.camera.zoom += (this.targetCamera.zoom - this.camera.zoom) * 0.14;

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
    ctx.clearRect(0, 0, this.width, this.height);

    // 카메라(CCTV 줌) 변환 시작
    ctx.save();
    ctx.scale(this.camera.zoom, this.camera.zoom);
    ctx.translate(-this.camera.x, -this.camera.y);

    this.drawCementFloor(ctx);
    this.drawRoomsAndWalls(ctx);
    this.drawFurniture(ctx);

    const visibleStaff = this.staffList.filter((s) => {
      if (this.isNightMode && s.role !== 'night_watch' && s.role !== 'security') return false;
      if (!this.isNightMode && s.role === 'night_watch' && s.status === 'OFF_DUTY') return false;
      return true;
    });

    visibleStaff.sort((a, b) => (this.animatedPos[a.id]?.y || 0) - (this.animatedPos[b.id]?.y || 0));

    for (const s of visibleStaff) {
      const pos = this.animatedPos[s.id] || this.getTargetPosition(s);
      this.drawPixelCharacter(ctx, s, Math.round(pos.x), Math.round(pos.y));
    }

    if (this.guestName) {
      this.drawGuestCharacter(ctx, 370, 525, this.guestName);
    }

    if (this.isNightMode) {
      this.drawNightOverlay(ctx);
    }

    for (const s of visibleStaff) {
      const pos = this.animatedPos[s.id] || this.getTargetPosition(s);
      if (s.bubble_text) {
        this.drawSpeechBubble(ctx, Math.round(pos.x), Math.round(pos.y) - 34, s.bubble_text, s.status === 'REVIEWING');
      }
    }

    ctx.restore();

    // 상단 HUD 및 CCTV 녹화 오버레이 (카메라 줌과 무관하게 화면 고정)
    this.drawTopHud(ctx);
    if (this.activeRoomId) {
      this.drawCctvOverlay(ctx);
    }
  }

  drawCementFloor(ctx) {
    ctx.fillStyle = '#4b5563';
    ctx.fillRect(0, 0, this.width, this.height);
    const tile = 32;
    for (let y = 0; y < this.height; y += tile) {
      for (let x = 0; x < this.width; x += tile) {
        ctx.fillStyle = ((x / tile + y / tile) % 2 === 0) ? '#525b68' : '#4b5563';
        ctx.fillRect(x, y, tile - 1, tile - 1);
      }
    }
  }

  drawRoomsAndWalls(ctx) {
    for (const r of this.rooms) {
      ctx.fillStyle = r.id === 'lobby' ? 'rgba(15, 23, 42, 0.55)' : 'rgba(30, 41, 59, 0.35)';
      ctx.fillRect(r.x, r.y, r.w, r.h);

      ctx.strokeStyle = this.activeRoomId === r.id ? '#22c55e' : '#94a3b8';
      ctx.lineWidth = this.activeRoomId === r.id ? 4 : 3;
      ctx.strokeRect(r.x, r.y, r.w, r.h);

      ctx.fillStyle = '#1e293b';
      ctx.fillRect(r.x + 8, r.y + 8, r.label.length * 9 + 26, 22);
      ctx.fillStyle = r.accent;
      ctx.fillRect(r.x + 8, r.y + 8, 4, 22);

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 11px "Pretendard", monospace';
      ctx.fillText(r.label, r.x + 18, r.y + 23);
    }
  }

  drawFurniture(ctx) {
    this.drawDesk(ctx, 110, 120, 110, 40, '#78350f', true);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(190, 128, 18, 12);

    ctx.fillStyle = '#64748b';
    ctx.fillRect(390, 118, 150, 48);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.strokeRect(390, 118, 150, 48);

    ctx.fillStyle = '#0e7490';
    ctx.fillRect(700, 100, 100, 28);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(835, 95, 34, 42);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(845, 105, 6, 6);

    const desks = [
      { x: 82,  y: 320 }, { x: 187, y: 320 },
      { x: 382, y: 320 }, { x: 487, y: 320 },
      { x: 672, y: 320 }, { x: 777, y: 320 },
    ];
    for (const d of desks) {
      this.drawDesk(ctx, d.x, d.y, 58, 28, '#475569', !this.isNightMode);
    }

    this.drawDesk(ctx, 730, 415, 64, 28, '#334155', this.isNightMode);
    ctx.fillStyle = this.isNightMode ? '#fde047' : '#64748b';
    ctx.fillRect(782, 418, 8, 8);

    this.drawDesk(ctx, 495, 518, 76, 26, '#1e293b', true);
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(505, 523, 14, 10);
    ctx.fillRect(525, 523, 14, 10);
  }

  drawDesk(ctx, x, y, w, h, color, monitorOn) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x + w / 2 - 12, y + 4, 24, 14);
    ctx.fillStyle = monitorOn ? '#38bdf8' : '#334155';
    ctx.fillRect(x + w / 2 - 10, y + 6, 20, 10);
  }

  drawPixelCharacter(ctx, staff, x, y) {
    const meta = this.staffMeta[staff.id] || { shirt: '#94a3b8', hair: '#1e293b' };
    const isWorking = staff.status === 'WORKING' || staff.status === 'NIGHT_WATCH';
    const bob = isWorking ? (Math.floor(this.frame / 14) % 2) * 2 : 0;

    if (this.customSprites[staff.id]) {
      ctx.drawImage(this.customSprites[staff.id], x - 16, y - 24 + bob, 32, 32);
    } else {
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(x - 10, y + 10, 20, 5);
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(x - 7, y + 2, 5, 10);
      ctx.fillRect(x + 2, y + 2, 5, 10);
      ctx.fillStyle = meta.shirt;
      ctx.fillRect(x - 10, y - 10 + bob, 20, 14);
      const armOffset = isWorking ? ((Math.floor(this.frame / 8) % 2) * 2) : 0;
      ctx.fillStyle = '#fde68a';
      ctx.fillRect(x - 13, y - 6 + bob - armOffset, 4, 7);
      ctx.fillRect(x + 9, y - 6 + bob + armOffset, 4, 7);
      ctx.fillStyle = '#fde68a';
      ctx.fillRect(x - 8, y - 24 + bob, 16, 14);
      ctx.fillStyle = meta.hair;
      ctx.fillRect(x - 9, y - 26 + bob, 18, 6);
      ctx.fillRect(x - 9, y - 22 + bob, 3, 6);
      ctx.fillRect(x + 6, y - 22 + bob, 3, 6);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(x - 4, y - 18 + bob, 2, 3);
      ctx.fillRect(x + 2, y - 18 + bob, 2, 3);
    }

    if (this.selectedStaffId === staff.id) {
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 2;
      ctx.strokeRect(x - 16, y - 30, 32, 46);
    }

    if (staff.status === 'REVIEWING') {
      const pulse = Math.floor(this.frame / 20) % 2 === 0;
      ctx.fillStyle = pulse ? '#facc15' : '#f59e0b';
      ctx.fillRect(x + 12, y - 32, 14, 14);
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 11px monospace';
      ctx.fillText('!', x + 17, y - 21);
    }

    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fillRect(x - 28, y + 16, 56, 15);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 10px "Pretendard", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(staff.name, x, y + 27);
    ctx.textAlign = 'left';
  }

  drawGuestCharacter(ctx, x, y, guestName) {
    const bob = (Math.floor(this.frame / 22) % 2) * 2;
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(x - 10, y + 10, 20, 5);
    ctx.fillStyle = '#475569';
    ctx.fillRect(x - 7, y + 2, 5, 10);
    ctx.fillRect(x + 2, y + 2, 5, 10);
    ctx.fillStyle = '#a855f7';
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

    const grad1 = ctx.createRadialGradient(765, 435, 10, 765, 435, 105);
    grad1.addColorStop(0, 'rgba(253, 224, 71, 0.42)');
    grad1.addColorStop(1, 'rgba(253, 224, 71, 0)');
    ctx.fillStyle = grad1;
    ctx.beginPath();
    ctx.arc(765, 435, 105, 0, Math.PI * 2);
    ctx.fill();

    const grad2 = ctx.createRadialGradient(485, 525, 10, 485, 525, 95);
    grad2.addColorStop(0, 'rgba(56, 189, 248, 0.30)');
    grad2.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = grad2;
    ctx.beginPath();
    ctx.arc(485, 525, 95, 0, Math.PI * 2);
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

    ctx.fillStyle = isAlert ? '#fef08a' : 'rgba(255, 255, 255, 0.96)';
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
      ? '🌙 NIGHT WATCH MODE (18:00~09:00 당직 1인 + 경비원)'
      : '☀️ REGULAR WORK MODE (09:00~18:00 전 부서 6인 + 경비원)';
    ctx.fillText(`Goongdy Company HQ  |  ${modeLabel}`, 14, 20);

    if (this.guestName) {
      ctx.fillStyle = '#c084fc';
      ctx.fillText(`👁️ 손님 관람 모드 (${this.guestName})`, this.width - 210, 20);
    }
  }

  drawCctvOverlay(ctx) {
    const room = this.rooms.find((r) => r.id === this.activeRoomId);
    if (!room) return;

    // CCTV 초록 테두리 + 스캔라인 느낌
    ctx.strokeStyle = 'rgba(34, 197, 94, 0.85)';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 34, this.width - 8, this.height - 38);

    // 좌측 상단 REC 배지
    const blink = Math.floor(this.frame / 25) % 2 === 0;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.fillRect(14, 42, 260, 26);
    ctx.fillStyle = blink ? '#ef4444' : '#7f1d1d';
    ctx.beginPath();
    ctx.arc(28, 55, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#4ade80';
    ctx.font = 'bold 12px monospace';
    ctx.fillText(`REC  ${room.cam} · ${room.label}`, 40, 59);
  }
}
