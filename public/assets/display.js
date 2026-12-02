'use strict';

(function () {
  const BASE = location.pathname.replace(/\/display\/?$/, '').replace(/\/+$/, '');
  const OFFSET_MS = 8 * 60 * 60 * 1000;
  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const app = document.getElementById('app');
  let timer = null;

  const pad2 = (n) => String(n).padStart(2, '0');
  const esc = (v) => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  function timeToMin(value) {
    const [h, m] = String(value || '00:00').split(':').map(Number);
    return h * 60 + m;
  }

  function minsOfTs(ts) {
    const d = new Date(Number(ts) + OFFSET_MS);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
  }

  function shanghaiNow() {
    const d = new Date(Date.now() + OFFSET_MS);
    return {
      time: `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`,
      date: `${d.getUTCFullYear()} 年 ${d.getUTCMonth() + 1} 月 ${d.getUTCDate()} 日 · ${WEEKDAYS[d.getUTCDay()]}`,
    };
  }

  function clockTick() {
    const el = document.getElementById('d-clock');
    const dt = document.getElementById('d-date');
    if (!el) return;
    const now = shanghaiNow();
    el.textContent = now.time;
    dt.textContent = now.date;
  }

  async function load() {
    try {
      const dateParam = new URLSearchParams(location.search).get('date');
      const query = dateParam ? `?date=${encodeURIComponent(dateParam)}` : '';
      const res = await fetch(`${BASE}/api/public/display${query}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      render(await res.json());
    } catch (err) {
      app.innerHTML = `<div class="d-error">无法获取会议室数据<br><span style="font-size:12px;opacity:.7">${esc(err.message)} · 15 秒后自动重试</span></div>`;
      setTimeout(load, 15000);
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(load, 30000);
  }

  function render(data) {
    const rules = data.rules || { workStart: '08:00', workEnd: '20:00' };
    const winStart = timeToMin(rules.workStart);
    const winEnd = timeToMin(rules.workEnd);
    const span = Math.max(60, winEnd - winStart);
    const pct = (min) => ((min - winStart) / span) * 100;
    const hourLabels = [];
    for (let m = Math.ceil(winStart / 60) * 60; m <= winEnd; m += 60) hourLabels.push(m);

    const cards = (data.rooms || []).map((room) => {
      const currentId = room.current ? room.current.id : null;
      const blocks = (room.reservations || []).map((r) => {
        const s = Math.max(minsOfTs(r.startAt), winStart);
        const e = Math.min(minsOfTs(r.endAt), winEnd);
        if (e <= s) return '';
        const cls = r.id === currentId
          ? 'seg current'
          : r.status === 'waitlist' ? 'seg waitlist' : 'seg';
        return `<div class="${cls}" style="left:${pct(s)}%;width:${Math.max(1.2, ((e - s) / span) * 100)}%" title="${esc(r.title || '会议已占用')}"></div>`;
      }).join('');
      const grid = hourLabels.slice(1, -1).map((m) => `<div class="grid" style="left:${pct(m)}%"></div>`).join('');
      const isBusy = Boolean(room.current);
      const agenda = (room.reservations || [])
        .filter((r) => r.status === 'confirmed' && r.endAt > data.now)
        .slice(0, 4);
      return `
        <section class="d-card ${isBusy ? 'busy' : ''}">
          <div class="d-card-head">
            <div>
              <div class="d-room">${esc(room.name)}</div>
              <div class="d-loc">${esc(room.location || '未填写位置')}${room.capacity ? ` · ${room.capacity} 人` : ''}</div>
            </div>
            <span class="d-status ${isBusy ? 'busy' : ''}">${isBusy ? '进行中' : '空闲'}</span>
          </div>
          <div class="d-now">
            ${room.current ? `
              <div class="d-now-label">NOW · 至 ${esc(room.current.endTime)}</div>
              <div class="d-title">${esc(room.current.title || '会议已占用')}</div>
              <div class="d-sub">${esc(room.current.userName)}${room.current.attendees ? ` · ${room.current.attendees} 人` : ''}</div>
            ` : `
              <div class="d-free">当前空闲</div>
              <div class="d-sub">可立即使用</div>
            `}
            ${room.next
              ? `<div class="d-next">下一场 ${esc(room.next.startTime)}–${esc(room.next.endTime)} · ${esc(room.next.title || '会议已占用')}</div>`
              : '<div class="d-next muted">今日无更多预订</div>'}
            ${room.waitlistCount ? `<div class="d-next">候补 ${room.waitlistCount} 条</div>` : ''}
          </div>
          <div class="d-agenda">
            <div class="d-agenda-title">今日安排</div>
            ${agenda.length
              ? agenda.map((r) => `
                <div class="d-agenda-item">
                  <span class="t">${esc(r.startTime)}–${esc(r.endTime)}</span>
                  <span class="n">${esc(r.title || '主题已隐藏')}${r.id === currentId ? ' · 进行中' : ''}</span>
                </div>`).join('')
              : '<div class="d-agenda-empty">今日暂无预订</div>'}
          </div>
          <div class="d-track">${grid}${blocks}</div>
          <div class="d-hours">${hourLabels.map((m) => `<span>${pad2(Math.floor(m / 60))}:00</span>`).join('')}</div>
        </section>`;
    }).join('');

    app.innerHTML = `
      <header class="d-head">
        <div class="d-brand">
          <div class="d-mark">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 2v4M16 2v4M3 10h18"/><path d="M8 15h3"/></svg>
          </div>
          <div>
            <h1>会议室 · 实时占用</h1>
            <p>${esc(data.date)} · 每 30 秒自动刷新</p>
          </div>
        </div>
        <div class="d-clock">
          <div class="time" id="d-clock">--:--:--</div>
          <div class="date" id="d-date"></div>
        </div>
      </header>
      <div class="d-stats">
        <div class="d-stat"><strong>${data.stats.rooms}</strong> 间会议室</div>
        <div class="d-stat"><strong>${data.stats.busy}</strong> 间进行中</div>
        <div class="d-stat"><strong>${data.stats.todayReservations}</strong> 场已确认预订</div>
      </div>
      <div class="d-grid">${cards || '<div class="d-empty">暂无启用中的会议室</div>'}</div>
      <footer class="d-foot">
        <span class="live"><span class="pulse"></span>只读展示 · 免登录</span>
        <span>Asia/Shanghai · 更新于 ${esc(new Date(data.updatedAt).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }))}</span>
      </footer>`;
    clockTick();
  }

  clockTick();
  setInterval(clockTick, 1000);
  load();
})();
