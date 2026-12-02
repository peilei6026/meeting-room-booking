'use strict';

/**
 * API 冒烟测试（需先在本地启动服务；用 SMOKE_PHONE / SMOKE_PASSWORD 指定管理员账号）
 * 用法: node scripts/smoke-test.js [http://127.0.0.1:8787/meeting]
 */

const BASE = (process.argv[2] || 'http://127.0.0.1:8787/meeting').replace(/\/+$/, '');
const OFFSET_MS = 8 * 60 * 60 * 1000;

let cookie = '';
let passed = 0;
let failed = 0;

function assert(condition, label, detail) {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${label}`);
  } else {
    failed += 1;
    console.error(`  ✗ ${label}${detail ? `：${detail}` : ''}`);
  }
}

async function call(path, options) {
  const opts = options || {};
  const res = await fetch(`${BASE}/api${path}`, {
    method: opts.method || 'GET',
    headers: {
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function todayStr() {
  const d = new Date(Date.now() + OFFSET_MS);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0) + n * 86400000);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

(async () => {
  console.log(`冒烟测试: ${BASE}`);

  const health = await call('/health');
  assert(health.status === 200 && health.data.ok, '健康检查');

  const phone = process.env.SMOKE_PHONE || '13065281658';
  const password = process.env.SMOKE_PASSWORD || '281658';
  const login = await call('/auth/login', { method: 'POST', body: { phone, password } });
  assert(login.status === 200 && login.data.user, `手机号登录（超级管理员 ${phone}）`, JSON.stringify(login.data));

  const me = await call('/auth/me');
  assert(me.status === 200 && me.data.user.permissions.includes('settings:update'), '获取当前用户与权限');

  const rooms = await call('/rooms');
  assert(rooms.status === 200 && rooms.data.rooms.length > 0, '会议室列表');
  const room = rooms.data.rooms[0];

  const settings = await call('/settings');
  assert(settings.status === 200 && settings.data.settings.slot_minutes, '读取系统配置');

  let date = todayStr();
  const grid = await call(`/reservations/grid?date=${date}`);
  assert(grid.status === 200 && Array.isArray(grid.data.rooms), '预订网格');

  // 从当前时间之后的时间槽找可用时段；当日已临近闭馆则改约次日上午
  const nowMin = (() => {
    const d = new Date(Date.now() + OFFSET_MS);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
  })();
  let startMin = Math.ceil((nowMin + 5) / 30) * 30;
  if (startMin + 30 > 20 * 60) {
    date = addDays(date, 1);
    startMin = 9 * 60;
  }
  const hh = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

  const created = await call('/reservations', {
    method: 'POST',
    body: {
      roomId: room.id, date, startTime: hh(startMin), endTime: hh(startMin + 30),
      title: '冒烟测试预订', attendees: 2,
    },
  });
  const okCreate = created.status === 201;
  assert(okCreate, '创建预订', JSON.stringify(created.data));

  if (okCreate) {
    const id = created.data.reservation.id;
    const conflict = await call('/reservations', {
      method: 'POST',
      body: {
        roomId: room.id, date, startTime: hh(startMin), endTime: hh(startMin + 30),
        title: '冲突测试',
      },
    });
    assert([409, 201].includes(conflict.status), '重复时段按策略处理（拒绝/候补）');

    const cancelled = await call(`/reservations/${id}/cancel`, { method: 'POST', body: { reason: '冒烟测试' } });
    assert(cancelled.status === 200 && cancelled.data.reservation.status === 'cancelled', '取消预订');
  }

  const audit = await call('/audit?pageSize=5');
  assert(audit.status === 200 && audit.data.items.length > 0, '审计查询');

  const open = await call('/open/audit');
  assert(open.status === 401 || open.status === 503, '开放审计接口鉴权生效');

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error('测试异常:', err.message);
  process.exit(1);
});
