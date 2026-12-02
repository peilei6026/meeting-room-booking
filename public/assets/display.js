'use strict';

(function () {
  const BASE = location.pathname.replace(/\/display\/?$/, '').replace(/\/+$/, '');
  const OFFSET_MS = 8 * 60 * 60 * 1000;
  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const app = document.getElementById('app');
  let timer = null;
  // 当前时间窗口，供每秒刷新的“此刻”指示线使用
  let viewWindow = { start: 0, end: 0, span: 0 };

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

  function nowMinutes() {
    const d = new Date(Date.now() + OFFSET_MS);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
  }

  function shanghaiNow() {
    const d = new Date(Date.now() + OFFSET_MS);
    return {
      time: `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`,
      date: `${d.getUTCFullYear()} 年 ${d.getUTCMonth() + 1} 月 ${d.getUTCDate()} 日 · ${WEEKDAYS[d.getUTCDay()]}`,
    };
  }

  /** 时间轴上的“此刻”指示线，每秒跟随真实时间移动 */
  function updateNowLines() {
    const { start, end, span } = viewWindow;
    const lines = document.querySelectorAll('.d-now-line');
    if (!lines.length) return;
    const now = nowMinutes();
    const inWindow = span > 0 && now >= start && now <= end;
    for (const el of lines) {
      el.style.display = inWindow ? '' : 'none';
      if (inWindow) el.style.left = `${((now - start) / span) * 100}%`;
    }
    const badge = document.querySelector('.d-now-foot');
    if (badge) {
      badge.textContent = inWindow ? `此刻 ${pad2(Math.floor(now / 60))}:${pad2(now % 60)}` : '';
    }
  }

  function clockTick() {
    const el = document.getElementById('d-clock');
    const dt = document.getElementById('d-date');
    if (!el) return;
    const now = shanghaiNow();
    el.textContent = now.time;
    dt.textContent = now.date;
    updateNowLines();
  }

  async function load() {
    try {
      const dateParam = new URLSearchParams(location.search).get('date');
      const query = dateParam ? `?date=${encodeURIComponent(dateParam)}` : '';
      const res = await fetch(`${BASE}/api/public/display${query}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      render(await res.json());
    } catch (err) {
      app.innerHTML = `<div class="d-error">无法获取会议室数据<br><span class="d-error-sub">${esc(err.message)} · 15 秒后自动重试</span></div>`;
      setTimeout(load, 15000);
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(load, 30000);
  }

  function renderCard(room, ctx) {
    const { winStart, span, currentId } = ctx;
    const current = room.current;
    const isBusy = Boolean(current);

    const segments = (room.reservations || []).map((r) => {
      const s = Math.max(minsOfTs(r.startAt), winStart);
      const e = Math.min(minsOfTs(r.endAt), winStart + span);
      if (e <= s) return '';
      const cls = r.id === currentId
        ? 'd-seg current'
        : r.status === 'waitlist' ? 'd-seg waitlist' : 'd-seg';
      const label = r.status === 'waitlist' ? '候补' : '';
      return `<div class="${cls}" style="left:${((s - winStart) / span) * 100}%;width:${Math.max(0.8, ((e - s) / span) * 100)}%" title="${esc(r.title || '会议已占用')}">${label ? `<span>${label}</span>` : ''}</div>`;
    }).join('');

    const gridLines = ctx.gridMinutes
      .map((m) => `<div class="d-grid-line" style="left:${((m - winStart) / span) * 100}%"></div>`)
      .join('');

    let nowBlock;
    if (current) {
      const s = minsOfTs(current.startAt);
      const e = minsOfTs(current.endAt);
      const donePct = Math.min(100, Math.max(0, ((nowMinutes() - s) / Math.max(1, e - s)) * 100));
      const leftMin = Math.max(0, e - nowMinutes());
      nowBlock = `
        <div class="d-now busy">
          <div class="d-now-top">
            <span class="d-now-label"><i class="d-dot"></i>进行中</span>
            <span class="d-now-until">至 ${esc(current.endTime)} · 剩 ${leftMin} 分</span>
          </div>
          <div class="d-title">${esc(current.title || '会议已占用')}</div>
          <div class="d-sub">${esc(current.userName)}${current.attendees ? ` · ${current.attendees} 人` : ''}</div>
          <div class="d-progress"><i style="width:${donePct}%"></i></div>
        </div>`;
    } else {
      const freeUntil = room.next ? room.next.startTime : ctx.winEndTime;
      nowBlock = `
        <div class="d-now free">
          <div class="d-free">空闲</div>
          <div class="d-sub">可立即使用 · 可用至 ${esc(freeUntil)}</div>
        </div>`;
    }

    const agendaAll = (room.reservations || [])
      .filter((r) => r.status === 'confirmed' && r.endAt > Date.now());
    const agenda = agendaAll.slice(0, 3);

    const nextRow = room.next
      ? `<div class="d-next-row">
           <span class="d-next-label">下一场</span>
           <span class="d-next-time">${esc(room.next.startTime)}–${esc(room.next.endTime)}</span>
           <span class="d-next-title">${esc(room.next.title || '会议已占用')}</span>
         </div>`
      : '<div class="d-next-row muted"><span class="d-next-label">下一场</span><span class="d-next-title">今日无更多预订</span></div>';

    return `
      <section class="d-card ${isBusy ? 'busy' : 'free'}">
        <div class="d-card-head">
          <div>
            <div class="d-room">${esc(room.name)}</div>
            <div class="d-loc">${esc(room.location || '未填写位置')}${room.capacity ? ` · ${room.capacity} 人` : ''}</div>
          </div>
          <span class="d-status ${isBusy ? 'busy' : 'free'}"><i></i>${isBusy ? '进行中' : '空闲'}</span>
        </div>
        ${nowBlock}
        ${nextRow}
        <div class="d-agenda">
          <div class="d-agenda-title"><span>今日安排</span>${agendaAll.length ? `<span class="d-agenda-count">共 ${agendaAll.length} 场</span>` : ''}</div>
          ${agenda.length
            ? agenda.map((r) => `
              <div class="d-agenda-item ${r.id === currentId ? 'on' : ''}">
                <span class="t">${esc(r.startTime)}</span>
                <span class="n">${esc(r.title || '主题已隐藏')}</span>
                <span class="e">${esc(r.endTime)}</span>
              </div>`).join('')
            : '<div class="d-agenda-empty">今日暂无预订</div>'}
        </div>
        <div class="d-timeline">
          <div class="d-track">${gridLines}${segments}<div class="d-now-line"><i></i></div></div>
          <div class="d-hours">${ctx.hourLabels.map((m) => `<span>${pad2(Math.floor(m / 60))}</span>`).join('')}</div>
        </div>
        ${room.waitlistCount ? `<div class="d-waitlist">候补 ${room.waitlistCount} 条</div>` : ''}
      </section>`;
  }

  function render(data) {
    const rules = data.rules || { workStart: '08:00', workEnd: '20:00' };
    const winStart = timeToMin(rules.workStart);
    const winEnd = timeToMin(rules.workEnd);
    const span = Math.max(60, winEnd - winStart);
    viewWindow = { start: winStart, end: winEnd, span };

    // 刻度只落在偶数小时，避免大屏上挤成一排
    const hourLabels = [];
    const gridMinutes = [];
    for (let m = Math.ceil(winStart / 60) * 60; m <= winEnd; m += 60) {
      gridMinutes.push(m);
      if ((m / 60) % 2 === 0) hourLabels.push(m);
    }
    if (hourLabels[0] !== winStart && (winStart / 60) % 2 !== 0) hourLabels.unshift(winStart);
    if (hourLabels[hourLabels.length - 1] !== winEnd && (winEnd / 60) % 2 !== 0) hourLabels.push(winEnd);

    const stats = data.stats || { rooms: 0, busy: 0, todayReservations: 0 };
    const ctxBase = { winStart, span, gridMinutes, hourLabels, winEndTime: rules.workEnd };

    const cards = (data.rooms || []).map((room) => renderCard(room, {
      ...ctxBase,
      currentId: room.current ? room.current.id : null,
    })).join('');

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
        <div class="d-stat"><strong>${stats.rooms}</strong><span>会议室</span></div>
        <div class="d-stat accent"><strong>${stats.busy}</strong><span>进行中</span></div>
        <div class="d-stat"><strong>${stats.todayReservations}</strong><span>今日预订</span></div>
        <div class="d-now-foot"></div>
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
