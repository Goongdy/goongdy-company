/**
 * Goongdy Company 2.0 — Google Apps Script 단일 백엔드 통신 클라이언트
 * - GET: redirect: 'follow' (캐시 방지 타임스탬프 포함)
 * - POST: Content-Type: 'text/plain;charset=utf-8' + redirect: 'follow' (CORS 프리플라이트 회피)
 */

import { CONFIG } from './config.js';

export async function fetchAllData() {
  const url = `${CONFIG.API_URL}?t=${Date.now()}`;
  const res = await fetch(url, {
    method: 'GET',
    redirect: 'follow',
  });
  if (!res.ok) {
    throw new Error(`데이터 조회 실패 (HTTP ${res.status})`);
  }
  const data = await res.json();
  if (data && data.ok === false) {
    throw new Error(data.error || '백엔드 응답 오류');
  }
  return data;
}

export async function postCommand(payload) {
  const res = await fetch(CONFIG.API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8',
    },
    redirect: 'follow',
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(`명령 전송 실패 (HTTP ${res.status})`);
  }
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { ok: true, raw: text };
  }
}

/**
 * run_pending 비동기 백그라운드 트리거 (1~3분 소요 파이프라인 fire-and-forget)
 */
export function triggerRunPendingBackground(onDone) {
  fetch(CONFIG.API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8',
    },
    redirect: 'follow',
    body: JSON.stringify({ action: 'run_pending' }),
  })
    .then((r) => r.text())
    .then((txt) => {
      if (onDone) onDone(null, txt);
    })
    .catch((err) => {
      console.warn('run_pending background error:', err);
      if (onDone) onDone(err, null);
    });
}
