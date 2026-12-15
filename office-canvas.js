/**
 * Goongdy Company (궁디컴퍼니) 2.0 도트(픽셀아트) 4부서 오피스 Canvas 엔진
 * - 4개 부서 (총 8명): 도서팀(한도윤·오지훈), 음악팀(강시우·윤하늘), 어플팀(서진우·차유진), 총무팀(최진혁·조은비)
 * - 메인 전체 뷰 + 부서 클릭 시 예쁜 CCTV 확대 팝업 모드 지원
 */

export class GoongdyOfficeCanvas {
  constructor(canvasEl, options = {}) {
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext('2d');
    this.width = 920;
    this.height = 560;
    this.canvas.width = this.width;
    this.canvas.height = this.height;

    this.staffList = [];
    this.animatedPos = {};
    this.selectedStaffId = null;
    this.onSelectStaff = options.onSelectStaff || (() => {});
    this.onRoomClick = options.onRoomClick || null;
    this.isPopup = Boolean(options.isPopup);

    this.activeRoomId = null;
    this.camera = { x: 0, y: 0, zoom: 1 };
    this.targetCamera = { x: 0, y: 0, zoom: 1 };

    this.frame = 0;
    this.rafId = null;

    // 4개 부서실 + 상단 대표실·회의실·휴게실 구역 정의
    this.rooms = [
      { id: 'ceo',     cam: 'CAM-01', x: 20,  y: 44,  w: 270, h: 160, label: '대표실 (CEO OFFICE)',     accent: '#f59e0b' },
      { id: 'meeting', cam: 'CAM-02', x: 310, y: 44,  w: 300, h: 160, label: '팀장 전용 회의실',        accent: '#a855f7' },
      { id: 'lounge',  cam: 'CAM-03', x: 630, y: 44,  w: 270, h: 160, label: '휴게실 (LOUNGE)',         accent: '#06b6d4' },
      { id: 'book',    cam: 'CAM-04', x: 20,  y: 230, w: 210, h: 300, label: '📚 도서팀 (BOOK)',        accent: '#f59e0b' },
      { id: 'music',   cam: 'CAM-05', x: 244, y: 230, w: 210, h: 300, label: '🎸 음악팀 (MUSIC)',       accent: '#ec4899' },
      { id: 'app',     cam: 'CAM-06', x: 468, y: 230, w: 210, h: 300, label: '📱 어플팀 (APP)',         accent: '#3b82f6' },
      { id: 'ga',      cam: 'CAM-07', x: 692, y: 230, w: 208, h: 300, label: '🛡️ 총무팀 (AUDIT)',       accent: '#10b981' },
    ];

    // 4부서 8인 고정 책상 좌표 및 캐릭터 팔레트
    this.staffMeta = {
      han_doyoon:   { deskX: 125, deskY: 325, shirt: '#d97706', hair: '#0f172a' },
      oh_jihoon:    { deskX: 125, deskY: 445, shirt: '#fbbf24', hair: '#312e81' },
      kang_siwoo:   { deskX: 349, deskY: 325, shirt: '#db2777', hair: '#1e1b4b' },
      yoon_haneul:  { deskX: 349, deskY: 445, shirt: '#f472b6', hair: '#451a03' },
      seo_jinwoo:   { deskX: 573, deskY: 325, shirt: '#2563eb', hair: '#1e293b' },
      cha_yujin:    { deskX: 573, deskY: 445, shirt: '#60a5fa', hair: '#581c87' },
      choi_jinhyuk: { deskX: 796, deskY: 325, shirt: '#059669', hair: '#334155' },
      cho_eunbi:    { deskX: 796, deskY: 445, shirt: '#34d399', hair: '#713f12' },
    };

    this.meetingSpots = {
      han_doyoon:   { x: 380, y: 115 },
      kang_siwoo:   { x: 440, y: 115 },
      seo_jinwoo:   { x: 500, y: 115 },
      choi_jinhyuk: { x: 555, y: 115 },
    };

    this.bindEvents();
  }

  setStaffData(staffList) {
    this.staffList = staffList || [];
    for (const s of this.staffList) {
      if (!this.animatedPos[s.id]) {
        const t = this.getTargetPosition(s);
        this.animatedPos[s.id] = { x: t.x, y: t.y };
      }
    }
  }

  zoomToRoom(roomId) {
    if (!roomId) {
      this.activeRoomId = null;
      this.targetCamera = { x: 0, y: 0, zoom: 1 };
      return;
    }
    const room = this.rooms.find((r) => r.id === roomId);
    if (!room) return;

    this.activeRoomId = roomId;
    const zoom = Math.min(this.width / (room.w + 60), this.height / (room.h + 80), 2.3);
    const cx = room.x + room.w / 2;
    const cy = room.y + room.h / 2;
    const camX = Math.max(0, Math.min(this.width - this.width / zoom, cx - this.width / (2 * zoom)));
    const camY = Math.max(0, Math.min(this.height - this.height / zoom, cy - this.height / (2 * zoom)));
    this.targetCamera = { x: camX, y: camY, zoom };
  }

  getTargetPosition(staff) {
    const meta = this.staffMeta[staff.id] || { deskX: 460, deskY: 300 };
    if (staff.status === 'MEETING' && this.meetingSpots[staff.id]) {
      return this.meetingSpots[staff.id];
    }
    return { x: meta.deskX, y: meta.deskY };
  }

  bindEvents() {
    this.canvas.addEventListener('click', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = ((e.clientX - rect.left) / rect.width) * this.width;
      const sy = ((e.clientY - rect.top) / rect.height) * this.height;
      const wx = sx / this.camera.zoom + this.camera.x;
      const wy = sy / this.camera.zoom + this.camera.y;

      for (const s of this.staffList) {
        const pos = this.animatedPos[s.id];
        if (!pos) continue;
        if (Math.abs(wx - pos.x) <= 24 && Math.abs(wy - pos.y) <= 28) {
          this.selectedStaffId = s.id;
          this.onSelectStaff(s);
          return;
        }
      }

      for (const r of this.rooms) {
        if (wx >= r.x && wx <= r.x + r.w && wy >= r.y && wy <= r.y + r.h) {
          if (this.onRoomClick) this.onRoomClick(r);
          return;
        }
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

    ctx.save();
    ctx.scale(this.camera.zoom, this.camera.zoom);
    ctx.translate(-this.camera.x, -this.camera.y);

    this.drawFloor(ctx);
    this.drawRooms(ctx);
    this.drawFurniture(ctx);

    const sorted = [...this.staffList].sort(
      (a, b) => (this.animatedPos[a.id]?.y || 0) - (this.animatedPos[b.id]?.y || 0)
    );
    for (const s of sorted) {
      const pos = this.animatedPos[s.id] || this.getTargetPosition(s);
      this.drawPixelCharacter(ctx, s, Math.round(pos.x), Math.round(pos.y));
    }

    for (const s of sorted) {
      const pos = this.animatedPos[s.id] || this.getTargetPosition(s);
      if (s.bubble_text) {
        this.drawSpeechBubble(ctx, Math.round(pos.x), Math.round(pos.y) - 34, s.bubble_text, s.status === 'WORKING');
      }
    }

    ctx.restore();
    this.drawTopHud(ctx);
    if (this.activeRoomId) this.drawCctvOverlay(ctx);
  }

  drawFloor(ctx) {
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

  drawRooms(ctx) {
    for (const r of this.rooms) {
      ctx.fillStyle = 'rgba(30, 41, 59, 0.36)';
      ctx.fillRect(r.x, r.y, r.w, r.h);

      ctx.strokeStyle = this.activeRoomId === r.id ? '#22c55e' : '#94a3b8';
      ctx.lineWidth = this.activeRoomId === r.id ? 4 : 3;
      ctx.strokeRect(r.x, r.y, r.w, r.h);

      ctx.fillStyle = '#1e293b';
      ctx.fillRect(r.x + 8, r.y + 8, Math.min(r.w - 16, r.label.length * 9 + 26), 22);
      ctx.fillStyle = r.accent;
      ctx.fillRect(r.x + 8, r.y + 8, 4, 22);

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 11px "Pretendard", monospace';
      ctx.fillText(r.label, r.x + 18, r.y + 23);
    }
  }

  drawFurniture(ctx) {
    // 대표실 책상
    this.drawDesk(ctx, 105, 115, 110, 38, '#78350f', true);
    // 팀장 회의실 테이블
    ctx.fillStyle = '#64748b';
    ctx.fillRect(365, 115, 200, 44);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.strokeRect(365, 115, 200, 44);
    // 휴게실 소파 & 커피머신
    ctx.fillStyle = '#0e7490';
    ctx.fillRect(680, 105, 110, 28);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(825, 98, 34, 42);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(835, 108, 6, 6);

    // 4개 부서 8인 책상 (팀장 상단 / 팀원 하단)
    const cols = [92, 316, 540, 763];
    for (const cx of cols) {
      this.drawDesk(ctx, cx, 286, 66, 26, '#475569', true);
      this.drawDesk(ctx, cx, 406, 66, 26, '#475569', true);
    }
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
    const isWorking = staff.status === 'WORKING' || staff.status === 'MEETING';
    const bob = isWorking ? (Math.floor(this.frame / 12) % 2) * 2 : 0;

    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(x - 10, y + 10, 20, 5);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x - 7, y + 2, 5, 10);
    ctx.fillRect(x + 2, y + 2, 5, 10);
    ctx.fillStyle = meta.shirt;
    ctx.fillRect(x - 10, y - 10 + bob, 20, 14);

    const armOffset = isWorking ? ((Math.floor(this.frame / 7) % 2) * 2) : 0;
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

    if (isWorking) {
      const pulse = Math.floor(this.frame / 18) % 2 === 0;
      ctx.fillStyle = pulse ? '#22c55e' : '#16a34a';
      ctx.fillRect(x + 12, y - 30, 10, 10);
    }

    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fillRect(x - 30, y + 16, 60, 15);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 10px "Pretendard", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(staff.name, x, y + 27);
    ctx.textAlign = 'left';
  }

  drawSpeechBubble(ctx, x, y, text, isWorking = false) {
    const clipped = text.length > 18 ? text.slice(0, 17) + '…' : text;
    ctx.font = '11px "Pretendard", sans-serif';
    const textW = ctx.measureText(clipped).width;
    const padX = 7;
    const boxW = Math.min(180, textW + padX * 2);
    const boxH = 21;

    let bx = x - boxW / 2;
    bx = Math.max(8, Math.min(this.width - boxW - 8, bx));
    const by = Math.max(36, y - boxH);

    ctx.fillStyle = isWorking ? '#fef08a' : 'rgba(255, 255, 255, 0.94)';
    ctx.fillRect(bx, by, boxW, boxH);
    ctx.strokeStyle = isWorking ? '#ca8a04' : '#334155';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(bx, by, boxW, boxH);

    ctx.fillStyle = '#0f172a';
    ctx.fillText(clipped, bx + padX, by + 14);
  }

  drawTopHud(ctx) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.fillRect(0, 0, this.width, 32);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 12px "Pretendard", monospace';
    ctx.fillText('Goongdy Company 2.0 HQ  |  4개 부서 8인 체제 (도서 · 음악 · 어플 · 총무)', 14, 20);
  }

  drawCctvOverlay(ctx) {
    const room = this.rooms.find((r) => r.id === this.activeRoomId);
    if (!room) return;
    ctx.strokeStyle = 'rgba(34, 197, 94, 0.85)';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 34, this.width - 8, this.height - 38);
    const blink = Math.floor(this.frame / 25) % 2 === 0;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.fillRect(14, 42, 240, 26);
    ctx.fillStyle = blink ? '#ef4444' : '#7f1d1d';
    ctx.beginPath();
    ctx.arc(28, 55, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#4ade80';
    ctx.font = 'bold 12px monospace';
    ctx.fillText(`REC  ${room.cam} · ${room.label}`, 40, 59);
  }
}
