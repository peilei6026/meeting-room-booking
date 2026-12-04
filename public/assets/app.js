'use strict';

(function () {
  const BASE = location.pathname.replace(/\/+$/, '');
  const OFFSET_MS = 8 * 60 * 60 * 1000;
  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  // ---------- 基础工具 ----------
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const pad2 = (n) => String(n).padStart(2, '0');
  const esc = (v) => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  function todayStr() {
    const d = new Date(Date.now() + OFFSET_MS);
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  }

  function addDays(dateStr, n) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0) + n * 86400000);
    return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
  }

  function weekdayOf(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  }

  function dateLabel(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return `${m} 月 ${d} 日 · ${weekdayOf(dateStr)}`;
  }

  function timeToMin(value) {
    const [h, m] = String(value || '00:00').split(':').map(Number);
    return h * 60 + m;
  }

  function minsToTime(min) {
    return `${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`;
  }

  function minsOfTs(ts) {
    const d = new Date(Number(ts) + OFFSET_MS);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
  }

  function nowMinutes() {
    const d = new Date(Date.now() + OFFSET_MS);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
  }

  function prettyJson(value) {
    if (value === null || value === undefined) return '—';
    try {
      return JSON.stringify(value, null, 2);
    } catch (e) {
      return String(value);
    }
  }

  function defaultAuditFilters() {
    return { from: addDays(todayStr(), -6), to: todayStr(), actor: '', module: '', result: '', target: '' };
  }

  const state = {
    me: null,
    date: todayStr(),
    route: '',
    grid: null,
    gridPrefetch: null,
    rooms: [],
    users: [],
    roles: [],
    permGroups: null,
    settings: null,
    auditMeta: null,
    audit: { page: 1, pageSize: 20, total: 0, items: [], filters: defaultAuditFilters() },
  };

  async function apiOnce(path, opts) {
    const res = await fetch(`${BASE}/api${path}`, {
      method: opts.method || 'GET',
      credentials: 'same-origin',
      headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      let silent = false;
      if (res.status === 401 && state.me && state.me.user) {
        state.me.user = null;
        renderLogin();
        silent = true;
      }
      const err = new Error(data.message || `请求失败（${res.status}）`);
      err.code = data.code;
      err.status = res.status;
      err.extra = data.extra;
      err.silent = silent;
      throw err;
    }
    return data;
  }

  // 服务重载的瞬间可能返回 502/503 或连接中断，幂等请求补一次，避免用户看到报错
  async function api(path, options) {
    const opts = options || {};
    const method = opts.method || 'GET';
    let retried = false;
    for (;;) {
      try {
        return await apiOnce(path, opts);
      } catch (err) {
        const transient = !err.status || err.status >= 502;
        if (method === 'GET' && transient && !retried) {
          retried = true;
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
        throw err;
      }
    }
  }

  function toast(message, type) {
    const root = $('#toast-root');
    if (!root) return;
    // 相同提示合并计数，避免同一句冲突反复堆叠
    const same = [...root.querySelectorAll('.toast')].find(
      (t) => t.dataset.msg === String(message) && t.dataset.type === (type || '')
    );
    if (same) {
      const n = Number(same.dataset.n || 1) + 1;
      same.dataset.n = String(n);
      same.querySelector('.toast-num').textContent = String(n);
      syncToastCount(root);
      clearTimeout(same._timer);
      same._timer = setTimeout(() => dismissToast(root, same), 3600);
      return;
    }
    const el = document.createElement('div');
    el.className = `toast ${type || ''}`.trim();
    el.dataset.msg = String(message);
    el.dataset.type = type || '';
    el.dataset.n = '1';
    const text = document.createElement('span');
    text.textContent = message;
    el.appendChild(text);
    const num = document.createElement('span');
    num.className = 'toast-num';
    num.textContent = '1';
    el.appendChild(num);
    root.appendChild(el);
    syncToastCount(root);
    el._timer = setTimeout(() => dismissToast(root, el), 3600);
  }

  function dismissToast(root, el) {
    if (!el.parentNode) return;
    el.style.transition = 'opacity .2s, transform .2s';
    el.style.opacity = '0';
    el.style.transform = 'translateY(-6px)';
    setTimeout(() => {
      el.remove();
      syncToastCount(root);
    }, 220);
  }

  /** 顶部数量徽标：只有多条提示时出现 */
  function syncToastCount(root) {
    const n = root.querySelectorAll('.toast').length;
    let badge = root.querySelector('.toast-count');
    if (n <= 1) {
      if (badge) badge.remove();
      return;
    }
    if (!badge) {
      badge = document.createElement('div');
      badge.className = 'toast-count';
      root.insertBefore(badge, root.firstChild);
    }
    badge.textContent = `${n} 条提示`;
  }

  function handleError(err) {
    if (!err) return;
    if (err.silent) return;
    toast(err.message || '操作失败', 'error');
  }

  // ---------- 弹窗 ----------
  function closeModal() {
    const root = $('#modal-root');
    if (root) root.innerHTML = '';
    document.body.style.overflow = '';
  }

  function openModal(html, options) {
    closeModal();
    const wide = options && options.wide;
    const root = $('#modal-root');
    root.innerHTML = `<div class="modal-backdrop"><div class="modal ${wide ? 'wide' : ''}">${html}</div></div>`;
    document.body.style.overflow = 'hidden';
    const backdrop = $('.modal-backdrop', root);
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop) closeModal();
    });
    $$('[data-close]', root).forEach((btn) => btn.addEventListener('click', closeModal));
  }

  function confirmDialog(options) {
    return new Promise((resolve) => {
      const danger = options.danger;
      openModal(`
        <div class="modal-head">
          <div class="modal-title">${esc(options.title || '请确认')}</div>
          <button class="modal-close" data-close>&times;</button>
        </div>
        <div class="modal-body">
          <p style="color:var(--ink-2);line-height:1.7;font-size:13.5px">${esc(options.message || '')}</p>
          ${options.extraHtml || ''}
        </div>
        <div class="modal-foot">
          <button class="btn" data-close>取消</button>
          <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="confirm-ok">${esc(options.confirmText || '确认')}</button>
        </div>
      `);
      const finish = (value) => {
        closeModal();
        resolve(value);
      };
      $('#confirm-ok').addEventListener('click', () => {
        const input = $('#confirm-extra');
        finish(input ? input.value : true);
      });
      $$('[data-close]').forEach((btn) => btn.addEventListener('click', () => finish(false)));
    });
  }

  // ---------- 主题（明暗 + 配色） ----------
  function currentThemePref() {
    const me = state.me || {};
    const u = me.user || {};
    return {
      theme: u.prefTheme || me.defaultTheme || 'auto',
      palette: u.prefPalette || me.defaultPalette || 'blue',
    };
  }

  function applyTheme() {
    const { theme, palette } = currentThemePref();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const dark = theme === 'dark' || (theme === 'auto' && mq.matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    document.documentElement.setAttribute('data-palette', palette);
  }

  function watchSystemTheme() {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (currentThemePref().theme === 'auto') applyTheme();
    };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }

  // ---------- 启动 ----------
  async function boot() {
    try {
      const hash = (location.hash || '').replace(/^#/, '');
      const willBook = !hash || hash === '/' || hash === '/book';
      state.date = todayStr();
      // 与 /auth/me 并行发出首屏数据请求，省掉一次往返
      const gridPromise = willBook
        ? api(`/reservations/grid?date=${state.date}`).catch(() => null)
        : Promise.resolve(null);
      const me = await api('/auth/me');
      state.me = me;
      state.features = me.features || {};
      applyTheme();
      watchSystemTheme();
      if (!me.user) {
        gridPromise.then(() => {});
        return renderLogin();
      }
      if (me.user.status !== 'active') return renderPending(me.user);
      state.gridPrefetch = await gridPromise;
      renderShell();
      window.addEventListener('hashchange', renderRoute);
      renderRoute();
    } catch (err) {
      $('#app').innerHTML = `
        <div class="pending-wrap"><div class="card pending-card">
          <div class="pending-icon">!</div>
          <h2 style="font-size:18px">无法连接服务</h2>
          <p class="hint" style="margin-top:8px">${esc(err.message || '请检查服务是否已启动')}</p>
          <button class="btn btn-primary" style="margin-top:18px" onclick="location.reload()">重新加载</button>
        </div></div>`;
    }
  }

  function can(perm) {
    const user = state.me && state.me.user;
    return Boolean(user && Array.isArray(user.permissions) && user.permissions.includes(perm));
  }

  // ---------- 登录 / 待分配 ----------
  async function renderLogin() {
    let dev = { users: [] };
    if (state.me && state.me.devLogin) {
      try {
        dev = await api('/auth/dev-users');
      } catch (e) {
        dev = { users: [] };
      }
    }
    const params = new URLSearchParams(location.search);
    const authError = params.get('auth_error');
    const feishuEnabled = state.me && state.me.feishuEnabled && !state.me.phoneLoginOnly;

    $('#app').innerHTML = `
      <div class="login-wrap">
        <aside class="login-hero">
          <div class="hero-brand">
            <div class="brand-mark"><img class="brand-logo" src="${BASE}/assets/logo.png?v=${mfVersion()}" alt="事事灵" /></div>
            <div class="brand-text">
              <div class="brand-title">星河工作台</div>
              <div class="brand-sub">XINGHE WORKSPACE</div>
            </div>
          </div>
          <div class="hero-copy">
            <h1>一个工作台，<br>管好会议和手头的事。</h1>
            <p>会议室按时段预订、任务按四象限排期；冲突自动候补，进度随时更新，大屏实时展示占用。</p>
            <div class="hero-points">
              <div class="hero-point"><span class="dot-mark">1</span><div>手机号即账号，角色由管理员统一分配</div></div>
              <div class="hero-point"><span class="dot-mark">2</span><div>会议室时间槽与冲突策略可配置</div></div>
              <div class="hero-point"><span class="dot-mark">3</span><div>四象限任务带完成进度与截止日期</div></div>
              <div class="hero-point"><span class="dot-mark">4</span><div>公共展示页免登录，电视插上即可查看</div></div>
            </div>
          </div>
          <div class="hero-foot">ASIA/SHANGHAI · 全量操作审计留痕</div>
        </aside>
        <main class="login-panel">
          <div class="login-card">
            <div class="mobile-brand">
              <div class="brand-mark"><img class="brand-logo" src="${BASE}/assets/logo.png?v=${mfVersion()}" alt="星河工作台" /></div>
              <div class="brand-text">
                <div class="brand-title">星河工作台</div>
                <div class="brand-sub">XINGHE WORKSPACE</div>
              </div>
            </div>
            <h2>欢迎回来</h2>
            <p class="login-sub">使用手机号和密码登录，账号由管理员开通。</p>
            <form class="phone-login" id="phone-login">
              <input class="input" id="login-phone" type="tel" inputmode="numeric" maxlength="11"
                     placeholder="手机号" autocomplete="username">
              <input class="input" id="login-password" type="password"
                     placeholder="密码" autocomplete="current-password">
              <button class="btn btn-primary" type="submit" id="login-submit">登录</button>
              <div class="auth-error" id="login-error"></div>
            </form>
            ${feishuEnabled
              ? `<div class="login-alt">或</div>
                 <button class="feishu-btn" id="feishu-login">
                   <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M4 12h10M4 17h7"/></svg>
                   使用飞书扫码登录
                 </button>`
              : ''}
            ${authError ? `<div class="auth-error">${esc(authError)}</div>` : ''}
            ${dev.users && dev.users.length ? `
              <div class="dev-box">
                <div class="dev-title">本地模拟登录 · 开发模式</div>
                <div class="dev-users" id="dev-users">
                  ${dev.users.map((u) => `
                    <button class="dev-user" data-open-id="${esc(u.open_id)}">
                      <span>
                        <strong>${esc(u.name)}</strong>
                        <span>${esc(u.role_name || '未分配角色')}${u.status === 'pending' ? ' · 待分配' : ''}</span>
                      </span>
                      <span class="badge ${u.status === 'active' ? 'badge-teal' : 'badge-amber'}">${u.status === 'active' ? '进入' : '体验待分配'}</span>
                    </button>`).join('')}
                </div>
                <div class="dev-new">
                  <input class="input" id="dev-name" placeholder="模拟新用户姓名，如：陈新" maxlength="20">
                  <button class="btn" id="dev-create">新用户登录</button>
                </div>
              </div>` : ''}
          </div>
        </main>
      </div>`;

    const loginForm = $('#phone-login');
    if (loginForm) {
      loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const phone = $('#login-phone').value.trim();
        const password = $('#login-password').value;
        const errBox = $('#login-error');
        if (errBox) errBox.textContent = '';
        if (!/^1[3-9]\d{9}$/.test(phone)) return toast('请输入正确的手机号', 'warn');
        if (!password) return toast('请输入密码', 'warn');
        const btn = $('#login-submit');
        btn.disabled = true;
        btn.textContent = '登录中…';
        try {
          await api('/auth/login', { method: 'POST', body: { phone, password } });
          window.location.href = `${BASE}/`;
        } catch (err) {
          btn.disabled = false;
          btn.textContent = '登录';
          const msg = (err && err.message) || '登录失败，请稍后重试';
          if (errBox) errBox.textContent = msg;
          const pwdInput = $('#login-password');
          if (pwdInput) {
            pwdInput.value = '';
            pwdInput.focus();
          }
          toast(msg, 'error');
        }
      });
    }

    const feishuBtn = $('#feishu-login');
    if (feishuBtn) {
      feishuBtn.addEventListener('click', () => {
        location.href = `${BASE}/api/auth/feishu/start`;
      });
    }
    $$('.dev-user').forEach((btn) => {
      btn.addEventListener('click', () => devLogin({ openId: btn.dataset.openId }));
    });
    const createBtn = $('#dev-create');
    if (createBtn) {
      createBtn.addEventListener('click', () => {
        const name = $('#dev-name').value.trim();
        if (!name) return toast('请填写姓名', 'warn');
        devLogin({ name });
      });
    }
  }

  async function devLogin(payload) {
    try {
      await api('/auth/dev-login', { method: 'POST', body: payload });
      toast('登录成功', 'success');
      window.location.href = `${BASE}/`;
    } catch (err) {
      handleError(err);
    }
  }

  function renderPending(user) {
    $('#app').innerHTML = `
      <div class="pending-wrap">
        <div class="card pending-card">
          <div class="pending-icon">…</div>
          <h2 style="font-size:19px">账号已登记</h2>
          <p class="hint" style="margin-top:10px;line-height:1.8">
            ${esc(user.name)}，你的飞书账号已建立。<br>
            请联系管理员在「用户与角色」中为你分配角色，分配后刷新即可使用。
          </p>
          <div style="display:flex;gap:10px;justify-content:center;margin-top:22px">
            <button class="btn btn-primary" id="pending-refresh">刷新状态</button>
            <button class="btn" id="pending-logout">退出登录</button>
          </div>
          <p class="hint" style="margin-top:16px">open_id：${esc(user.openId || '')}</p>
        </div>
      </div>`;
    $('#pending-refresh').addEventListener('click', boot);
    $('#pending-logout').addEventListener('click', logout);
  }

  async function logout() {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch (e) {
      /* ignore */
    }
    state.me = null;
    location.href = `${BASE}/`;
  }

  // ---------- 主框架 ----------
  function navGroups() {
    const groups = [
      {
        label: '工作台',
        items: [
          { key: 'today', label: '今天' },
          { key: 'book', label: '预订' },
          { key: 'quadrant', label: '四象限' },
          { key: 'calendar', label: '日历' },
          { key: 'lab', label: '小站' },
        ],
      },
      {
        label: '资源管理',
        items: [],
      },
      {
        label: '系统',
        items: [],
      },
    ];
    const resource = groups[1].items;
    if (can('room:read') || can('room:create') || can('room:update')) resource.push({ key: 'rooms', label: '会议室' });
    if (can('user:read')) resource.push({ key: 'users', label: '用户' });
    if (can('role:read')) resource.push({ key: 'roles', label: '角色' });
    if (can('audit:read')) resource.push({ key: 'audit', label: '审计' });
    const sys = groups[2].items;
    if (can('settings:read')) sys.push({ key: 'settings', label: '系统配置' });
    return groups.filter((g) => g.items.length > 0);
  }

  function allNavKeys() {
    return navGroups().flatMap((g) => g.items.map((i) => i.key));
  }

  // ---------- 站内通知 ----------
  const NOTIF_TYPE_LABEL = {
    reminder: '会前提醒',
    created: '预订成功',
    waitlist: '候补队列',
    promoted: '候补转正',
    cancelled: '已取消',
    info: '通知',
  };
  const notifState = { items: [], unread: 0, open: false, timer: null, filter: 'all' };

  function fmtNotifTime(ts) {
    const d = new Date(Number(ts) + OFFSET_MS);
    const hm = `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
    const now = new Date(Date.now() + OFFSET_MS);
    const sameDay = d.getUTCFullYear() === now.getUTCFullYear()
      && d.getUTCMonth() === now.getUTCMonth() && d.getUTCDate() === now.getUTCDate();
    return sameDay ? hm : `${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${hm}`;
  }

  function setNotifBadge() {
    $$('[data-badge]').forEach((badge) => {
      badge.hidden = notifState.unread <= 0;
      badge.textContent = notifState.unread > 99 ? '99+' : String(notifState.unread);
    });
  }

  function renderNotifList() {
    const list = $('#notif-list');
    if (!list) return;
    $$('.notif-filter .chip').forEach((c) => {
      c.classList.toggle('is-on', c.dataset.filter === notifState.filter);
    });
    const visible = notifState.items.filter((n) => notifState.filter === 'all' || n.type === notifState.filter);
    if (visible.length === 0) {
      list.innerHTML = '<div class="empty notif-empty"><strong>' + (notifState.items.length ? '该类型下暂无通知' : '暂无通知') + '</strong><span>预订、候补和会前提醒会出现在这里</span></div>';
      return;
    }
    list.innerHTML = visible.map((n) => {
      const label = NOTIF_TYPE_LABEL[n.type] || NOTIF_TYPE_LABEL.info;
      const titleText = n.title && n.title !== label ? esc(n.title) : '';
      return `
      <div class="notif-item${n.read ? ' is-read' : ''}" data-id="${n.id}">
        <div class="notif-item-main">
          <div class="notif-item-title">
            <span class="notif-tag">${label}</span>
            ${titleText ? `<span>${titleText}</span>` : ''}
          </div>
          ${n.body ? `<div class="notif-item-body">${esc(n.body)}</div>` : ''}
        </div>
        <div class="notif-item-time">${fmtNotifTime(n.createdAt)}</div>
      </div>`;
    }).join('');
  }

  async function refreshNotifBadge() {
    try {
      const data = await api('/notifications');
      notifState.items = data.items || [];
      notifState.unread = Number(data.unreadCount) || 0;
      setNotifBadge();
      if (notifState.open) renderNotifList();
    } catch (err) {
      /* 角标刷新失败不打断使用 */
    }
  }

  function closeNotifPanel() {
    notifState.open = false;
    const panel = $('#notif-panel');
    if (panel) panel.hidden = true;
  }

  async function openNotifPanel() {
    notifState.open = true;
    const panel = $('#notif-panel');
    if (panel) panel.hidden = false;
    await refreshNotifBadge();
  }

  function wireNotifications() {
    closeNotifPanel();
    notifState.items = [];
    notifState.unread = 0;
    setNotifBadge();
    refreshNotifBadge();

    $$('[data-bell]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (notifState.open) closeNotifPanel();
        else openNotifPanel();
      });
    });

    $$('.notif-filter .chip').forEach((c) => {
      c.addEventListener('click', () => {
        notifState.filter = c.dataset.filter || 'all';
        renderNotifList();
      });
    });

    const readAllBtn = $('#notif-read-all');
    if (readAllBtn) {
      readAllBtn.addEventListener('click', async () => {
        try {
          await api('/notifications/read-all', { method: 'POST' });
          notifState.items.forEach((n) => { n.read = true; });
          notifState.unread = 0;
          setNotifBadge();
          renderNotifList();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }

    const list = $('#notif-list');
    if (list) {
      list.addEventListener('click', async (e) => {
        const item = e.target.closest('.notif-item');
        if (!item) return;
        const id = Number(item.dataset.id);
        const n = notifState.items.find((x) => x.id === id);
        if (n && !n.read) {
          try {
            await api(`/notifications/${id}/read`, { method: 'POST' });
            n.read = true;
            notifState.unread = Math.max(0, notifState.unread - 1);
            setNotifBadge();
          } catch (err) {
            toast(err.message, 'error');
          }
        }
        if (n && n.refType === 'reservation' && n.refId) {
          closeNotifPanel();
          location.hash = `#/book?reservation=${n.refId}`;
        }
        renderNotifList();
      });
    }

    document.addEventListener('click', (e) => {
      if (notifState.open && !e.target.closest('#notif-panel') && !e.target.closest('[data-bell]')) {
        closeNotifPanel();
      }
    });

    if (notifState.timer) clearInterval(notifState.timer);
    notifState.timer = setInterval(refreshNotifBadge, 60000);
  }

  function renderShell() {
    const user = state.me.user;
    const groups = navGroups();
    $('#app').innerHTML = `
      <div class="app-shell" id="app-shell">
        <header class="mobile-topbar">
          <button class="menu-btn" id="menu-btn" type="button" aria-label="打开导航菜单" aria-expanded="false"></button>
          <div class="mobile-brand">星河工作台</div>
          <button class="bell-btn" type="button" data-bell aria-label="通知">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
            <span class="bell-badge" data-badge hidden></span>
          </button>
        </header>
        <div class="nav-overlay" id="nav-overlay"></div>
        <aside class="sidebar">
          <div class="sidebar-brand">
            <div class="brand-mark"><img class="brand-logo" src="${BASE}/assets/logo.png?v=${mfVersion()}" alt="事事灵" /></div>
            <div class="brand-text">
              <div class="brand-title">星河工作台</div>
              <div class="brand-sub">XINGHE WORKSPACE</div>
            </div>
            <button class="bell-btn bell-btn-desktop" type="button" data-bell aria-label="通知">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
              <span class="bell-badge" data-badge hidden></span>
            </button>
          </div>
          ${state.features.search !== false ? `
          <div class="global-search">
            <input id="global-search-input" class="input" type="text" placeholder="搜索会议 / 待办 / 会议室" autocomplete="off" />
            <div class="gs-results" id="gs-results" hidden></div>
          </div>` : ''}
          <nav class="side-nav" id="nav">
            ${groups.map((g) => `
              <div class="nav-group">
                <div class="nav-group-label">${g.label}</div>
                ${g.items.map((item) => `<a href="#/${item.key}" data-route="${item.key}"><span class="nav-label">${item.label}</span></a>`).join('')}
              </div>`).join('')}
          </nav>
          ${state.features.pomodoro !== false ? `
          <div class="pomo" id="pomo">
            <div class="pomo-top">
              <span class="pomo-title">番茄时间</span>
              <span class="pomo-phase" id="pomo-phase">专注 25 分</span>
            </div>
            <div class="pomo-clock" id="pomo-clock">25:00</div>
            <div class="pomo-bar" aria-hidden="true"><span id="pomo-progress"></span></div>
            <div class="pomo-actions">
              <button class="btn btn-sm btn-primary" id="pomo-toggle" type="button">开始</button>
            </div>
          </div>` : ''}
          <div class="sidebar-foot">
            <a class="ghost-link" href="${BASE}/display" target="_blank" rel="noopener">展示页 ↗</a>
            <div class="user-chip">
              <div class="avatar">${esc((user.name || '?').slice(0, 1))}</div>
              <div class="user-text">
                <strong>${esc(user.name)}</strong>
                <span>${esc(user.roleName || '未分配角色')}</span>
              </div>
            </div>
            <button class="btn btn-ghost btn-sm" id="logout-btn">退出</button>
          </div>
        </aside>
        <main class="page" id="view"></main>
        <div class="notif-panel" id="notif-panel" hidden>
          <div class="notif-head">
            <strong>通知</strong>
            <button class="btn btn-sm" id="notif-read-all" type="button">全部已读</button>
          </div>
          <div class="notif-filter chip-row">
            <button class="chip" type="button" data-filter="all">全部</button>
            <button class="chip" type="button" data-filter="reminder">会前提醒</button>
            <button class="chip" type="button" data-filter="created">预订成功</button>
            <button class="chip" type="button" data-filter="waitlist">候补</button>
            <button class="chip" type="button" data-filter="promoted">转正</button>
            <button class="chip" type="button" data-filter="cancelled">取消</button>
            <button class="chip" type="button" data-filter="info">通知</button>
          </div>
          <div class="notif-list" id="notif-list"></div>
        </div>
      </div>`;
    const shell = $('#app-shell');
    const menuBtn = $('#menu-btn');
    const overlay = $('#nav-overlay');
    const closeNav = () => {
      shell.classList.remove('nav-open');
      menuBtn.setAttribute('aria-expanded', 'false');
    };
    menuBtn.addEventListener('click', () => {
      const open = shell.classList.toggle('nav-open');
      menuBtn.setAttribute('aria-expanded', String(open));
    });
    overlay.addEventListener('click', closeNav);
    $$('#nav a').forEach((a) => a.addEventListener('click', closeNav));
    $('#logout-btn').addEventListener('click', logout);
    wireNotifications();
    if (state.features.search !== false) wireGlobalSearch();
    if (state.features.pomodoro !== false) wirePomodoro();
  }

  // ---------- 番茄时间 ----------
  const POMO_KEY = 'mrb-pomodoro';
  const POMO_PHASES = { work: { label: '专注', minutes: 25 }, break: { label: '休息', minutes: 5 } };
  const pomo = { phase: 'work', running: false, endAt: 0, remain: 25 * 60000, timer: null };

  function pomoTotal() { return POMO_PHASES[pomo.phase].minutes * 60000; }
  function pomoLeft() { return pomo.running ? Math.max(0, pomo.endAt - Date.now()) : pomo.remain; }

  function pomoSave() {
    try {
      localStorage.setItem(POMO_KEY, JSON.stringify({
        phase: pomo.phase, running: pomo.running, endAt: pomo.endAt, remain: pomo.remain,
      }));
    } catch (err) { /* 隐私模式忽略 */ }
  }

  function pomoRestore() {
    try {
      const raw = localStorage.getItem(POMO_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!POMO_PHASES[saved.phase]) return;
      pomo.phase = saved.phase;
      pomo.remain = Number(saved.remain) || pomoTotal();
      pomo.endAt = Number(saved.endAt) || 0;
      pomo.running = Boolean(saved.running);
      if (pomo.running && pomoLeft() <= 0) { pomo.running = false; pomo.remain = pomoTotal(); }
    } catch (err) { /* 忽略损坏的存档 */ }
  }

  function pomoRender() {
    const clock = $('#pomo-clock');
    if (!clock) return;
    const left = pomo.running ? pomoLeft() : pomo.remain;
    const total = pomoTotal();
    const mins = Math.floor(left / 60000);
    const secs = Math.floor((left % 60000) / 1000);
    clock.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    const phaseEl = $('#pomo-phase');
    if (phaseEl) phaseEl.textContent = `${POMO_PHASES[pomo.phase].label} ${POMO_PHASES[pomo.phase].minutes} 分`;
    const bar = $('#pomo-progress');
    if (bar) bar.style.width = `${Math.max(0, Math.min(100, (1 - left / total) * 100))}%`;
    const toggle = $('#pomo-toggle');
    if (toggle) toggle.textContent = pomo.running ? '暂停' : '开始';
    const box = $('#pomo');
    if (box) box.classList.toggle('is-running', pomo.running);
    try {
      document.dispatchEvent(new CustomEvent('mrb:pomodoro-state', {
        detail: { phase: pomo.phase, running: pomo.running, left: pomo.running ? pomoLeft() : pomo.remain },
        bubbles: true,
      }));
    } catch (err) { /* 事件派发失败不影响计时 */ }
  }

  // 番茄完成的小庆祝：飘一阵碎花 + 三声轻提示，设置里可关
  function pomoChime() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      [523.25, 659.25, 783.99].forEach((f, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const t0 = ctx.currentTime + i * 0.1;
        osc.type = 'sine';
        osc.frequency.value = f;
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.linearRampToValueAtTime(0.08, t0 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.34);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.36);
      });
      setTimeout(() => ctx.close(), 900);
    } catch (err) { /* 浏览器禁用音频时静默 */ }
  }

  function pomoCelebrate() {
    if (state.features && state.features.celebrate === false) return;
    const colors = ['#2563eb', '#14b8a6', '#f59e0b', '#ec4899', '#8b5cf6'];
    const glyphs = ['\u2726', '\u25CF', '\u25B2', '\u25C6', '\u2605'];
    const layer = document.createElement('div');
    layer.className = 'pomo-confetti';
    layer.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 20; i += 1) {
      const bit = document.createElement('span');
      bit.className = 'pomo-confetti-bit';
      bit.textContent = glyphs[i % glyphs.length];
      bit.style.left = `${6 + Math.random() * 88}%`;
      bit.style.color = colors[i % colors.length];
      bit.style.fontSize = `${10 + Math.random() * 9}px`;
      bit.style.animationDelay = `${Math.random() * 0.25}s`;
      bit.style.animationDuration = `${1 + Math.random() * 0.7}s`;
      bit.style.setProperty('--dx', `${Math.round(Math.random() * 160 - 80)}px`);
      layer.appendChild(bit);
    }
    document.body.appendChild(layer);
    setTimeout(() => layer.remove(), 2400);
    pomoChime();
  }

  function pomoFinish() {
    const finished = pomo.phase;
    pomo.phase = finished === 'work' ? 'break' : 'work';
    pomo.remain = pomoTotal();
    pomo.endAt = Date.now() + pomo.remain;
    pomo.running = true;
    toast(finished === 'work' ? '专注结束，休息 5 分钟' : '休息结束，开始下一个番茄', 'success');
    if (finished === 'work') {
      const minutes = POMO_PHASES.work.minutes;
      api('/pomodoro/sessions', { method: 'POST', body: { minutes } }).catch(() => {});
      document.dispatchEvent(new CustomEvent('mrb:pomodoro', { detail: { minutes }, bubbles: true }));
      pomoCelebrate();
    }
    pomoSave();
    pomoRender();
  }

  function pomoTick() {
    if (!pomo.running) return;
    if (pomoLeft() <= 0) { pomoFinish(); return; }
    pomoRender();
  }

  function pomoToggle() {
    if (pomo.running) {
      pomo.remain = pomoLeft();
      pomo.running = false;
    } else {
      pomo.endAt = Date.now() + pomo.remain;
      pomo.running = true;
    }
    pomoSave();
    pomoRender();
  }

  function pomoReset() {
    pomo.running = false;
    pomo.phase = 'work';
    pomo.remain = pomoTotal();
    pomo.endAt = 0;
    pomoSave();
    pomoRender();
  }

  function wirePomodoro() {
    if (!POMO_PHASES[pomo.phase]) pomo.phase = 'work';
    pomoRestore();
    const toggle = $('#pomo-toggle');
    if (toggle) toggle.addEventListener('click', pomoToggle);
    window.MRB_POMO = { toggle: pomoToggle, reset: pomoReset };
    if (pomo.timer) clearInterval(pomo.timer);
    pomo.timer = setInterval(pomoTick, 1000);
    pomoRender();
  }

  // ---------- 全局搜索（会议 / 待办 / 会议室，首键触发懒加载） ----------
  const gsState = { loaded: false, reservations: [], tasks: [], rooms: [], timer: null };

  async function gsEnsure() {
    if (gsState.loaded) return;
    const [r, t, rm] = await Promise.all([
      api('/reservations?scope=mine').catch(() => ({ items: [] })),
      api('/quadrant/tasks').catch(() => ({ items: [] })),
      api('/rooms').catch(() => ({ rooms: [] })),
    ]);
    gsState.reservations = r.items || [];
    gsState.tasks = t.items || [];
    gsState.rooms = rm.rooms || [];
    gsState.loaded = true;
  }

  function gsRenderResults(q) {
    const box = $('#gs-results');
    if (!box) return;
    const kw = (q || '').trim().toLowerCase();
    const inText = (s) => String(s || '').toLowerCase().includes(kw);
    const rows = [];
    if (kw) {
      gsState.reservations
        .filter((x) => inText(x.title) || inText(x.roomName) || inText(x.userName))
        .slice(0, 6)
        .forEach((x) => rows.push({ icon: '📅', title: x.title, sub: `会议 · ${x.roomName} ${x.date} ${x.startTime}`, href: `#/book?reservation=${x.id}` }));
      gsState.tasks
        .filter((x) => !x.done && (inText(x.title) || inText(x.note)))
        .slice(0, 6)
        .forEach((x) => rows.push({ icon: '✓', title: x.title, sub: `待办 · ${x.note || '四象限'}`, href: '#/quadrant' }));
      gsState.rooms
        .filter((x) => inText(x.name) || inText(x.location))
        .slice(0, 6)
        .forEach((x) => rows.push({ icon: '🚪', title: x.name, sub: `会议室 · ${x.location || '未填位置'}`, href: '#/book' }));
    }
    if (!rows.length) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    box.innerHTML = rows.map((r) => `
      <div class="gs-row" data-href="${esc(r.href)}">
        <span class="gs-icon">${r.icon}</span>
        <div class="gs-main"><div class="gs-title">${esc(r.title)}</div><div class="gs-sub">${esc(r.sub)}</div></div>
      </div>`).join('');
    box.hidden = false;
  }

  function wireGlobalSearch() {
    const input = $('#global-search-input');
    const box = $('#gs-results');
    if (!input || !box) return;
    input.addEventListener('input', () => {
      clearTimeout(gsState.timer);
      gsState.timer = setTimeout(async () => {
        await gsEnsure();
        gsRenderResults(input.value);
      }, 220);
    });
    box.addEventListener('click', (e) => {
      const row = e.target.closest('.gs-row');
      if (!row) return;
      location.hash = row.dataset.href;
      box.hidden = true;
      input.value = '';
      const shell = $('#app-shell');
      if (shell) shell.classList.remove('nav-open');
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.global-search')) box.hidden = true;
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { box.hidden = true; input.blur(); }
    });
  }

  function currentRoute() {
    const hash = location.hash.replace(/^#\/?/, '');
    return hash || 'today';
  }

  // ---------- 前端微应用（独立构建、按需加载、互不影响） ----------
  const MF_APPS = {
    today: { file: 'today.js', global: 'MFTODAY' },
    quadrant: { file: 'quadrant.js', global: 'MFQUADRANT' },
    book: { file: 'book.js', global: 'MFBOOK' },
    rooms: { file: 'rooms.js', global: 'MFROOMS' },
    users: { file: 'users.js', global: 'MFUSERS' },
    roles: { file: 'roles.js', global: 'MFROLES' },
    audit: { file: 'audit.js', global: 'MFAUDIT' },
    settings: { file: 'settings.js', global: 'MFSETTINGS' },
    calendar: { file: 'calendar.js', global: 'MFCALENDAR' },
    lab: { file: 'lab.js', global: 'MFLAB' },
  };
  const mfState = { name: null, app: null, token: 0 };
  const mfLoads = {};

  function mfVersion() {
    const link = document.querySelector('link[href*="app.css?v="]');
    if (!link) return String(Date.now());
    const m = (link.getAttribute('href') || '').match(/v=([^&]+)/);
    return m ? m[1] : String(Date.now());
  }

  function mfLeave() {
    mfState.token += 1;
    if (mfState.app && typeof mfState.app.unmount === 'function') {
      try { mfState.app.unmount(); } catch (err) { console.error('[mf] unmount', err); }
    }
    mfState.app = null;
    mfState.name = null;
  }

  function mfLoad(name) {
    if (mfLoads[name]) return mfLoads[name];
    const meta = MF_APPS[name];
    mfLoads[name] = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = `assets/mf/${meta.file}?v=${mfVersion()}`;
      script.async = true;
      script.onload = () => {
        const app = window[meta.global];
        if (app && typeof app.mount === 'function') resolve(app);
        else reject(new Error('微应用没有导出 mount'));
      };
      script.onerror = () => reject(new Error('微应用脚本加载失败'));
      document.head.appendChild(script);
    });
    return mfLoads[name];
  }

  async function mfEnter(name) {
    if (mfState.name === name && mfState.app) return;
    const token = mfState.token + 1;
    mfLeave();
    loadingView();
    try {
      const app = await mfLoad(name);
      if (token !== mfState.token) return;
      const view = $('#view');
      if (!view) return;
      view.innerHTML = '';
      mfState.name = name;
      mfState.app = app;
      app.mount(view, { toast });
    } catch (err) {
      console.error('[mf]', err);
      mfState.app = null;
      mfState.name = null;
      toast('新版页面加载失败，已回退旧界面', 'error');
      if (name === 'today') { location.hash = '#/book'; }
      else if (name === 'quadrant') renderQuadrant();
      else if (name === 'book') renderBook();
      else if (name === 'rooms') renderRooms();
      else if (name === 'users') renderUsers();
      else if (name === 'roles') renderRoles();
      else if (name === 'audit') renderAudit();
      else if (name === 'settings') renderSettings();
    }
  }

  function renderRoute() {
    const allowed = allNavKeys();
    const raw = currentRoute();
    let route = raw.split('?')[0];
    if (!allowed.includes(route)) {
      route = 'today';
      location.hash = '#/today';
      return;
    }
    state.route = route;
    const view = $('#view');
    if (view) view.style.maxWidth = route === 'quadrant' ? '1560px' : '';
    $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === route));
    if (MF_APPS[route]) { mfEnter(route); return; }
    mfLeave();
    if (route === 'book') renderBook();
    else if (route === 'quadrant') renderQuadrant();
    else if (route === 'rooms') renderRooms();
    else if (route === 'users') renderUsers();
    else if (route === 'roles') renderRoles();
    else if (route === 'audit') renderAudit();
    else if (route === 'settings') renderSettings();
  }

  function loadingView() {
    $('#view').innerHTML = '<div class="empty">正在加载…</div>';
  }

  // ---------- 四象限工作法 ----------
  const QUADRANTS = [
    { id: 1, title: '重要且紧急', hint: '立刻处理', tone: 'q1' },
    { id: 2, title: '重要不紧急', hint: '安排整块时间', tone: 'q2' },
    { id: 3, title: '紧急不重要', hint: '快速处理或委托', tone: 'q3' },
    { id: 4, title: '不重要不紧急', hint: '尽量少做', tone: 'q4' },
  ];

  function quadrantTitle(id) {
    const q = QUADRANTS.find((item) => item.id === Number(id));
    return q ? q.title : '';
  }

  function dayStart(value) {
    const d = value instanceof Date ? value : new Date(Number(value));
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  }

  function fmtDay(ts) {
    const d = new Date(Number(ts));
    return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  }

  function toDateInput(ts) {
    const d = new Date(Number(ts));
    const p2 = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  }

  function quadrantCard(task, todayStart) {
    const done = task.done;
    const progress = Number(task.progress) || 0;
    const showBar = !done && progress > 0;
    const overdue = !done && task.dueAt && Number(task.dueAt) < todayStart;
    return `
        <article class="qt-card${done ? ' is-done' : ''}" draggable="true" data-id="${task.id}" title="点击编辑任务">
          <button class="qt-check" type="button" role="checkbox" aria-checked="${done}" aria-label="${done ? '标记为未完成' : '标记为完成'}" data-act="toggle"></button>
          <div class="qt-main">
            <div class="qt-title">${esc(task.title)}</div>
            ${task.note ? `<div class="qt-note">${esc(task.note)}</div>` : ''}
            ${task.dueAt ? `<div class="qt-meta"><span class="qt-due${overdue ? ' overdue' : ''}">${overdue ? '已逾期' : '截止'} ${fmtDay(task.dueAt)}</span></div>` : ''}
            ${showBar ? `<div class="qt-progress"><span class="qt-progress-track"><i style="width:${progress}%"></i></span><span class="qt-progress-text">${progress}%</span></div>` : ''}
          </div>
          <button class="qt-del" type="button" aria-label="删除任务" title="删除任务" data-act="del">×</button>
        </article>`;
  }

  const qtState = { items: [], todayStart: 0, query: '' };

  function qtCardEl(task) {
    const box = document.createElement('div');
    box.innerHTML = quadrantCard(task, qtState.todayStart);
    return box.firstElementChild;
  }

  function qtListEl(qid) {
    return document.querySelector(`.qt-list[data-quadrant="${qid}"]`);
  }

  function qtDoneEl(qid) {
    return document.querySelector(`.qt-foot[data-quadrant="${qid}"]`);
  }

  function qtDoneListEl(qid) {
    const wrap = qtDoneEl(qid);
    return wrap ? wrap.querySelector('.qt-done-list') : null;
  }

  // 按完成状态落到对应区域：未完成进列内待办区，已完成进列底归档区
  function qtPlaceCard(task) {
    const card = qtCardEl(task);
    if (task.done) {
      const doneList = qtDoneListEl(task.quadrant);
      if (!doneList) return card;
      doneList.insertBefore(card, doneList.firstChild);
    } else {
      const list = qtListEl(task.quadrant);
      if (!list) return card;
      list.appendChild(card);
    }
    return card;
  }

  function qtSyncStats() {
    const box = document.querySelector('.qt-stats');
    if (!box) return;
    const items = qtState.items;
    const today = qtState.todayStart;
    const pending = items.filter((i) => !i.done).length;
    const overdue = items.filter((i) => !i.done && i.dueAt && Number(i.dueAt) < today).length;
    const dueToday = items.filter((i) => !i.done && i.dueAt && Number(i.dueAt) === today).length;
    const doneCount = items.filter((i) => i.done).length;
    box.innerHTML = `
      <span>待办 <b>${pending}</b></span>
      <span${overdue ? ' class="is-alert"' : ''}>逾期 <b>${overdue}</b></span>
      <span>今日到期 <b>${dueToday}</b></span>
      <span>已完成 <b>${doneCount}</b></span>`;
  }

  function qtFilterCards() {
    const q = (qtState.query || '').trim().toLowerCase();
    document.querySelectorAll('.qt-card').forEach((card) => {
      const task = qtState.items.find((i) => i.id === Number(card.dataset.id));
      const text = task ? `${task.title} ${task.note || ''}`.toLowerCase() : '';
      card.classList.toggle('is-hidden', !!q && !text.includes(q));
    });
    QUADRANTS.forEach((q) => qtSyncCol(q.id));
  }

  function qtSyncCol(qid) {
    const list = qtListEl(qid);
    if (!list) return;
    const col = document.querySelector(`.qt-col[data-quadrant="${qid}"]`);
    const cards = Array.from(list.querySelectorAll('.qt-card'));
    const countEl = col ? col.querySelector('.qt-count') : null;
    if (countEl) countEl.textContent = String(cards.length);

    const empty = list.querySelector('.qt-empty');
    const visible = cards.filter((card) => !card.classList.contains('is-hidden'));
    if (visible.length === 0) {
      const text = qtState.query ? '没有匹配的任务' : '把任务拖到这里';
      if (empty) empty.textContent = text;
      else {
        const ph = document.createElement('div');
        ph.className = 'qt-empty';
        ph.textContent = text;
        list.appendChild(ph);
      }
    } else if (empty) {
      empty.remove();
    }

    const foot = qtDoneEl(qid);
    if (foot) {
      const doneList = foot.querySelector('.qt-done-list');
      const toggle = foot.querySelector('.qt-done-toggle');
      const n = doneList.querySelectorAll('.qt-card').length;
      if (toggle) toggle.hidden = n === 0;
      if (n === 0) {
        doneList.hidden = true;
        if (toggle) toggle.setAttribute('aria-expanded', 'false');
        foot.classList.remove('is-open');
      }
      const label = foot.querySelector('.qt-done-n');
      if (label) label.textContent = `已完成 ${n}`;
    }
    qtSyncStats();
  }

  function qtFlash(el) {
    if (!el) return;
    el.classList.add('qt-flash');
    setTimeout(() => el.classList.remove('qt-flash'), 700);
  }

  function qtReplaceCard(task) {
    const old = document.querySelector(`.qt-card[data-id="${task.id}"]`);
    if (!old) return null;
    const el = qtCardEl(task);
    old.replaceWith(el);
    qtFlash(el);
    qtSyncCol(task.quadrant);
    return el;
  }

  function qtMoveCard(task) {
    const old = document.querySelector(`.qt-card[data-id="${task.id}"]`);
    if (old) old.remove();
    const el = qtPlaceCard(task);
    qtFlash(el);
    return el;
  }

  function qtApply(updated, fromQuadrant) {
    if (!updated) return;
    const idx = qtState.items.findIndex((item) => item.id === updated.id);
    const prev = idx >= 0 ? qtState.items[idx] : null;
    if (idx >= 0) qtState.items[idx] = updated;
    else qtState.items.push(updated);
    const movedCol = prev && Number(prev.quadrant) !== Number(updated.quadrant);
    const toggledDone = prev && Boolean(prev.done) !== Boolean(updated.done);
    if (movedCol || toggledDone) {
      qtMoveCard(updated);
      if (prev) qtSyncCol(prev.quadrant);
      qtSyncCol(updated.quadrant);
      if (toggledDone && updated.done) {
        const foot = qtDoneEl(updated.quadrant);
        const toggle = foot ? foot.querySelector('.qt-done-toggle') : null;
        if (toggle && !toggle.hidden) qtFlash(toggle);
      }
    } else {
      qtReplaceCard(updated);
    }
    qtFilterCards();
  }

  function qtRemove(task) {
    const card = document.querySelector(`.qt-card[data-id="${task.id}"]`);
    if (card) card.remove();
    qtState.items = qtState.items.filter((item) => item.id !== task.id);
    qtSyncCol(task.quadrant);
  }

  function openTaskEditor(task) {
    openModal(`
      <div class="modal-head">
        <div class="modal-title">编辑任务</div>
        <button class="modal-close" data-close>&times;</button>
      </div>
      <div class="modal-body">
        <div class="field">
          <label>任务内容</label>
          <input class="input" id="edit-title" maxlength="80" value="${esc(task.title)}" />
        </div>
        <div class="field">
          <label>完成进度</label>
          <div class="qt-pedit">
            <input type="range" id="edit-progress" min="0" max="100" step="5" value="${Number(task.progress) || 0}" aria-label="完成进度" />
            <span class="qt-pedit-val" id="edit-progress-val">${Number(task.progress) || 0}%</span>
          </div>
          <div class="qt-pedit-quick">
            ${[0, 25, 50, 75, 100].map((n) => `<button type="button" data-p="${n}">${n}%</button>`).join('')}
          </div>
        </div>
        <div class="field">
          <label>备注（可选）</label>
          <textarea class="input" id="edit-note" rows="3" maxlength="400" placeholder="补充说明">${esc(task.note)}</textarea>
        </div>
        <div class="field">
          <label>截止日期（可选）</label>
          <input class="input" id="edit-due" type="date" value="${task.dueAt ? toDateInput(task.dueAt) : ''}" />
          <div class="qt-due-quick">
            <button type="button" data-quick="0">今天</button>
            <button type="button" data-quick="1">明天</button>
            <button type="button" data-quick="week">本周日</button>
            <button type="button" data-quick="clear">清除</button>
          </div>
        </div>
        <div class="field">
          <label>所在象限</label>
          <select class="input" id="edit-quadrant">
            ${QUADRANTS.map((q) => `<option value="${q.id}"${q.id === task.quadrant ? ' selected' : ''}>${q.title}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn" data-close>取消</button>
        <button class="btn btn-primary" id="edit-save">保存</button>
      </div>
    `);
    const progInput = $('#edit-progress');
    const progVal = $('#edit-progress-val');
    if (progInput && progVal) {
      const syncProg = () => { progVal.textContent = `${progInput.value}%`; };
      progInput.addEventListener('input', syncProg);
      const picks = document.querySelectorAll('.qt-pedit-quick [data-p]');
      picks.forEach((btn) => {
        btn.addEventListener('click', () => {
          progInput.value = btn.dataset.p;
          syncProg();
        });
      });
    }

    const quick = document.querySelector('.qt-due-quick');
    if (quick) {
      quick.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-quick]');
        if (!btn) return;
        const input = $('#edit-due');
        if (!input) return;
        const kind = btn.dataset.quick;
        if (kind === 'clear') {
          input.value = '';
          return;
        }
        const base = new Date();
        if (kind === 'week') {
          base.setDate(base.getDate() + ((7 - base.getDay()) % 7));
        } else {
          base.setDate(base.getDate() + Number(kind));
        }
        input.value = toDateInput(base.getTime());
      });
    }
    $('#edit-save').addEventListener('click', async () => {
      const title = $('#edit-title').value.trim();
      if (!title) {
        toast('任务内容不能为空', 'error');
        return;
      }
      const dueValue = $('#edit-due').value;
      const progressValue = Number($('#edit-progress') ? $('#edit-progress').value : 0);
      const body = {
        title,
        note: $('#edit-note').value.trim(),
        quadrant: Number($('#edit-quadrant').value),
        dueAt: dueValue ? new Date(`${dueValue}T00:00:00`).getTime() : null,
      };
      if (progressValue !== (Number(task.progress) || 0)) body.progress = progressValue;
      try {
        const res = await api(`/quadrant/tasks/${task.id}`, { method: 'PATCH', body });
        closeModal();
        const saved = res && res.task;
        if (saved && saved.done && !task.done) toast('进度 100%，已归档到「已完成」', 'ok');
        else toast('任务已更新', 'ok');
        qtApply(saved, task.quadrant);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  async function renderQuadrant() {
    loadingView();
    let items = [];
    try {
      const data = await api('/quadrant/tasks');
      items = data.items || [];
    } catch (err) {
      $('#view').innerHTML = `<div class="empty"><strong>任务加载失败</strong>${esc(err.message)}</div>`;
      return;
    }
    const todayStart = dayStart(Date.now());
    qtState.items = items;
    qtState.todayStart = todayStart;
    const pending = (qid) => items.filter((item) => item.quadrant === qid && !item.done).length;

    $('#view').innerHTML = `
      <div class="qt-hero">
        <div class="qt-hero-copy">
          <h1 class="qt-hero-title">四象限工作法</h1>
          <p class="qt-hero-sub">先清空重要且紧急，再为重要不紧急留出整块时间。点击任务可改内容与截止日期。</p>
        </div>
        <form class="qt-hero-form" id="qt-form">
          <input id="qt-title" maxlength="80" placeholder="写下一件要做的事…" autocomplete="off" />
          <select id="qt-quadrant" aria-label="选择象限">
            ${QUADRANTS.map((q) => `<option value="${q.id}">${q.title}</option>`).join('')}
          </select>
          <button type="submit">添加</button>
        </form>
      </div>
      <div class="qt-tools">
        <input class="qt-search" id="qt-search" placeholder="搜索任务…" autocomplete="off" aria-label="搜索任务" />
        <div class="qt-stats"></div>
      </div>
      <div class="qt-board">
        ${QUADRANTS.map((q) => {
          const todo = items.filter((item) => item.quadrant === q.id && !item.done);
          const done = items.filter((item) => item.quadrant === q.id && item.done);
          return `
          <section class="qt-col" data-quadrant="${q.id}" aria-label="${q.title}">
            <header class="qt-col-head">
              <span class="qt-mark"></span>
              <div class="qt-col-name">
                <div class="qt-col-title">${q.title}</div>
                <div class="qt-col-hint">${q.hint}</div>
              </div>
              <span class="qt-count">${todo.length}</span>
            </header>
            <div class="qt-list" data-quadrant="${q.id}">
              ${todo.map((item) => quadrantCard(item, todayStart)).join('')}
              ${todo.length ? '' : '<div class="qt-empty">把任务拖到这里</div>'}
            </div>
            <div class="qt-foot" data-quadrant="${q.id}">
              <button class="qt-add" type="button" data-add="${q.id}">＋ 添加任务</button>
              <button class="qt-done-toggle" type="button" aria-expanded="false"${done.length ? '' : ' hidden'}>
                <span class="qt-done-n">已完成 ${done.length}</span>
                <span class="qt-done-caret">▾</span>
              </button>
              <div class="qt-done-list" hidden>
                ${done.map((item) => quadrantCard(item, todayStart)).join('')}
              </div>
            </div>
          </section>`;
        }).join('')}
      </div>`;

    qtSyncStats();

    const search = $('#qt-search');
    if (search) {
      search.value = qtState.query || '';
      search.addEventListener('input', () => {
        qtState.query = search.value;
        qtFilterCards();
      });
    }

    $('#qt-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $('#qt-title');
      const title = input.value.trim();
      if (!title) {
        toast('先写下要做的事', 'error');
        input.focus();
        return;
      }
      const quadrant = Number($('#qt-quadrant').value);
      try {
        const res = await api('/quadrant/tasks', { method: 'POST', body: { title, quadrant } });
        const task = res && res.task;
        const list = qtListEl(quadrant);
        if (task && list) {
          qtState.items.push(task);
          const el = qtCardEl(task);
          list.appendChild(el);
          qtFlash(el);
          qtSyncCol(quadrant);
          el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
        toast(`已加入「${quadrantTitle(quadrant)}」`, 'ok');
        input.value = '';
        input.focus();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    const board = document.querySelector('.qt-board');
    if (!board) return;

    board.addEventListener('click', (e) => {
      const doneToggle = e.target.closest('.qt-done-toggle');
      if (doneToggle) {
        const wrap = doneToggle.closest('.qt-foot');
        const doneList = wrap.querySelector('.qt-done-list');
        const open = doneList.hidden;
        doneList.hidden = !open;
        doneToggle.setAttribute('aria-expanded', String(open));
        wrap.classList.toggle('is-open', open);
        return;
      }
      const addBtn = e.target.closest('.qt-add');
      if (addBtn) {
        const qid = Number(addBtn.dataset.add);
        const sel = $('#qt-quadrant');
        const input = $('#qt-title');
        if (sel) sel.value = String(qid);
        if (input) {
          input.focus();
          input.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
        return;
      }
      const card = e.target.closest('.qt-card');
      if (!card) return;
      const id = Number(card.dataset.id);
      const task = qtState.items.find((item) => item.id === id);
      if (!task) return;
      const act = e.target.closest('[data-act]');
      if (!act) {
        openTaskEditor(task);
        return;
      }
      if (act.dataset.act === 'toggle') {
        api(`/quadrant/tasks/${id}`, { method: 'PATCH', body: { done: !task.done } })
          .then((res) => {
            qtApply((res && res.task) || Object.assign({}, task, { done: !task.done }), task.quadrant);
          })
          .catch((err) => toast(err.message, 'error'));
      } else if (act.dataset.act === 'del') {
        api(`/quadrant/tasks/${id}`, { method: 'DELETE' })
          .then(() => {
            qtRemove(task);
            toast('已删除任务', 'ok');
          })
          .catch((err) => toast(err.message, 'error'));
      }
    });

    board.addEventListener('dragstart', (e) => {
      const card = e.target.closest('.qt-card');
      if (!card) return;
      card.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', card.dataset.id);
      }
    });

    board.addEventListener('dragend', (e) => {
      const card = e.target.closest('.qt-card');
      if (card) card.classList.remove('dragging');
      board.querySelectorAll('.qt-list').forEach((list) => list.classList.remove('drop-target'));
    });

    board.addEventListener('dragover', (e) => {
      const list = e.target.closest('.qt-list');
      if (!list) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      list.classList.add('drop-target');
    });

    board.addEventListener('dragleave', (e) => {
      const list = e.target.closest('.qt-list');
      if (!list) return;
      if (!list.contains(e.relatedTarget)) list.classList.remove('drop-target');
    });

    board.addEventListener('drop', (e) => {
      const list = e.target.closest('.qt-list');
      if (!list) return;
      e.preventDefault();
      list.classList.remove('drop-target');
      const raw = e.dataTransfer ? e.dataTransfer.getData('text/plain') : '';
      const id = Number(raw);
      if (!id) return;
      const task = qtState.items.find((item) => item.id === id);
      const target = Number(list.dataset.quadrant);
      if (!task || task.quadrant === target) return;
      api(`/quadrant/tasks/${id}`, { method: 'PATCH', body: { quadrant: target } })
        .then((res) => {
          qtApply((res && res.task) || Object.assign({}, task, { quadrant: target }), task.quadrant);
          toast(`已移动到「${quadrantTitle(target)}」`, 'ok');
        })
        .catch((err) => toast(err.message, 'error'));
    });
  }

  // ---------- 预订页 ----------
  async function renderBook() {
    const prefetched = state.gridPrefetch;
    state.gridPrefetch = null;
    if (prefetched && prefetched.date === state.date) {
      state.grid = prefetched;
      $('#view').innerHTML = bookHTML(prefetched);
      bindBook(prefetched);
      return;
    }
    loadingView();
    try {
      const data = await api(`/reservations/grid?date=${state.date}`);
      state.grid = data;
      $('#view').innerHTML = bookHTML(data);
      bindBook(data);
    } catch (err) {
      handleError(err);
    }
  }

  function bookHTML(data) {
    const rules = data.rules;
    const winStart = timeToMin(rules.workStart);
    const winEnd = timeToMin(rules.workEnd);
    const span = winEnd - winStart;
    const slot = rules.slotMinutes;
    const pct = (min) => ((min - winStart) / span) * 100;

    const hours = [];
    for (let m = Math.ceil(winStart / 60) * 60; m <= winEnd; m += 60) hours.push(m);
    const gridLines = [];
    for (let m = winStart + slot; m < winEnd; m += slot) gridLines.push(m);

    const roomRows = data.rooms.map((room) => {
      const openS = Math.max(timeToMin(room.openStart), winStart);
      const openE = Math.min(timeToMin(room.openEnd), winEnd);
      const outside = [];
      if (openS > winStart) outside.push(`<div class="outside" style="left:0;width:${pct(openS)}%"></div>`);
      if (openE < winEnd) outside.push(`<div class="outside" style="left:${pct(openE)}%;right:0"></div>`);

      const blocks = room.reservations.map((r) => {
        const s = Math.max(minsOfTs(r.startAt), winStart);
        const e = Math.min(minsOfTs(r.endAt), winEnd);
        if (e <= s) return '';
        const own = r.userId === state.me.user.id;
        const cls = r.status === 'waitlist' ? 'waitlist' : `confirmed ${own ? 'own' : ''}`;
        const widthPct = Math.max(1.5, ((e - s) / span) * 100);
        const compact = widthPct < 7;
        const mid = !compact && widthPct < 13;
        const waitSuffix = r.status === 'waitlist' ? ' · 候补' : '';
        return `<div class="block ${cls}${compact ? ' is-compact' : ''}" data-res="${r.id}"
          style="left:${pct(s)}%;width:${widthPct}%"
          title="${esc(r.title)} · ${esc(r.userName)} · ${esc(r.startTime)}–${esc(r.endTime)}${r.status === 'waitlist' ? ` · 候补第 ${r.queuePosition} 位` : ''}">
          ${compact
            ? `<span class="b-sub">${esc(r.startTime)}</span>`
            : `<span class="b-title">${esc(r.title)}</span>
               <span class="b-sub${mid ? ' is-mid' : ''}">${esc(r.startTime)}–${esc(r.endTime)}${mid ? '' : ` · ${esc(r.userName)}${waitSuffix}`}</span>`}
        </div>`;
      }).join('');

      return `
        <div class="room-row">
          <div class="room-meta">
            <div class="room-name">${esc(room.name)}${room.capacity ? `<span class="tag">${room.capacity} 人</span>` : ''}</div>
            <div class="room-loc">${esc(room.location || '未填写位置')} · ${esc(room.openStart)}–${esc(room.openEnd)}</div>
            <div class="room-eq">${esc((room.equipment || []).join(' · ') || '暂无设备信息')}</div>
          </div>
          <div class="track" data-room="${room.id}" data-date="${data.date}">
            ${gridLines.map((m) => `<div class="grid-line ${m % 60 === 0 ? 'hour' : ''}" style="left:${pct(m)}%"></div>`).join('')}
            ${outside.join('')}
            ${blocks}
          </div>
        </div>`;
    }).join('');

    const mine = data.myReservations
      .filter((r) => r.endAt >= data.now)
      .sort((a, b) => a.startAt - b.startAt);

    const mineHTML = mine.length
      ? mine.map((r) => `
        <div class="mine-item">
          <div class="mine-time">${esc(r.date === todayStr() ? '今天' : r.date.slice(5))}<br>${esc(r.startTime)}–${esc(r.endTime)}</div>
          <div class="mine-main">
            <div class="mine-title">${esc(r.title)}</div>
            <div class="mine-sub">${esc(r.roomName)} · ${esc(r.roomLocation || '')}${r.attendees ? ` · ${r.attendees} 人` : ''}</div>
          </div>
          ${r.status === 'waitlist' ? `<span class="badge badge-amber">候补第 ${r.queuePosition} 位</span>` : '<span class="badge badge-teal">已确认</span>'}
          <div class="row-actions">
            <button class="btn btn-sm" data-edit="${r.id}">修改</button>
            <button class="btn btn-sm btn-danger" data-cancel="${r.id}">取消</button>
          </div>
        </div>`).join('')
      : '<div class="empty"><strong>暂无即将开始的预订</strong>点击上方时间轴空白处即可快速预订</div>';

    const ruleText = `时间槽 ${slot} 分钟 · 单次最长 ${rules.maxDurationMinutes} 分钟 · 冲突策略：${rules.conflictStrategy === 'waitlist' ? '排队候补' : '拒绝'} · 时区 Asia/Shanghai`;

    return `
      <div class="page-head">
        <div>
          <h1>会议室预订</h1>
          <p class="sub">${esc(dateLabel(data.date))} · 点击时间轴空白处快速预订</p>
        </div>
        <div class="head-actions">
          <div class="date-nav">
            <button class="icon-btn" id="date-prev" title="前一天">‹</button>
            <input type="date" class="input" id="date-input" value="${data.date}">
            <button class="icon-btn" id="date-next" title="后一天">›</button>
            <button class="btn btn-sm btn-ghost" id="date-today">今天</button>
          </div>
          <button class="btn btn-primary" id="btn-new">+ 新建预订</button>
        </div>
      </div>
      <div class="legend">
        <span><i class="dot confirmed"></i>已确认</span>
        <span><i class="dot waitlist"></i>候补</span>
        <span><i class="dot closed"></i>非开放时段</span>
        <span>${esc(ruleText)}</span>
      </div>
      <div class="card board">
        <div class="board-head">
          <div>
            <div class="card-title">会议室占用情况</div>
            <div class="card-sub">深色块为本人预订，点击任意预订查看详情</div>
          </div>
          <div class="badge badge-gray">${data.rooms.length} 间会议室</div>
        </div>
        <div class="board-body">
          <div class="timeline">
            <div class="tl-head">
              ${hours.map((m, i) => `<span class="hour ${i === 0 ? 'first' : ''}" style="left:${pct(m)}%">${minsToTime(m)}</span>`).join('')}
            </div>
            ${roomRows || '<div class="empty"><strong>暂无启用中的会议室</strong>请联系管理员在后台添加</div>'}
          </div>
        </div>
        <div class="board-foot">
          <span>仅显示 ${esc(data.date)} 的预订 · 空白时段点击即可预订</span>
          <span>${data.rooms.length} 间会议室 · 共 ${data.rooms.reduce((n, r) => n + r.reservations.length, 0)} 场预订</span>
        </div>
      </div>
      <div class="card mine-card">
        <div class="card-head">
          <div>
            <div class="card-title">我的预订</div>
            <div class="card-sub">即将开始与候补中的预订</div>
          </div>
          <span class="badge badge-gray">${mine.length} 条</span>
        </div>
        <div class="mine-list">${mineHTML}</div>
      </div>`;
  }

  function bindBook(data) {
    $('#date-prev').addEventListener('click', () => {
      state.date = addDays(state.date, -1);
      renderBook();
    });
    $('#date-next').addEventListener('click', () => {
      state.date = addDays(state.date, 1);
      renderBook();
    });
    $('#date-today').addEventListener('click', () => {
      state.date = todayStr();
      renderBook();
    });
    $('#date-input').addEventListener('change', (e) => {
      if (e.target.value) {
        state.date = e.target.value;
        renderBook();
      }
    });
    $('#btn-new').addEventListener('click', () => {
      const first = data.rooms[0];
      openBookingModal({ date: state.date, roomId: first ? first.id : null });
    });

    const board = $('.board-body');
    board.addEventListener('click', (e) => {
      const block = e.target.closest('.block');
      if (block) {
        openReservationDetail(Number(block.dataset.res));
        return;
      }
      const track = e.target.closest('.track');
      if (!track) return;
      const room = data.rooms.find((r) => r.id === Number(track.dataset.room));
      if (!room) return;
      const rect = track.getBoundingClientRect();
      const ratio = Math.min(0.9999, Math.max(0, (e.clientX - rect.left) / rect.width));
      const winStart = timeToMin(data.rules.workStart);
      const winEnd = timeToMin(data.rules.workEnd);
      let minute = winStart + ratio * (winEnd - winStart);
      minute = Math.floor(minute / data.rules.slotMinutes) * data.rules.slotMinutes;
      const openS = timeToMin(room.openStart);
      const openE = timeToMin(room.openEnd);
      if (minute < openS || minute >= openE) {
        toast('该时段不在会议室开放时间内', 'warn');
        return;
      }
      if (minute < nowMinutes() && state.date === todayStr()) {
        toast('该时段已过去，请选择之后的时间', 'warn');
        return;
      }
      openBookingModal({ date: state.date, roomId: room.id, startTime: minsToTime(minute) });
    });

    $$('[data-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = findReservation(Number(btn.dataset.edit));
        if (item) openBookingModal({ date: item.date, roomId: item.roomId, reservation: item });
      });
    });
    $$('[data-cancel]').forEach((btn) => {
      btn.addEventListener('click', () => cancelReservationFlow(findReservation(Number(btn.dataset.cancel))));
    });
  }

  function findReservation(id) {
    if (!state.grid) return null;
    const all = (state.grid.rooms || []).flatMap((r) => r.reservations || []);
    return all.find((r) => r.id === id)
      || (state.grid.myReservations || []).find((r) => r.id === id)
      || null;
  }

  function roomOptionLabel(room) {
    return `${room.name}${room.location ? `（${room.location}）` : ''}${room.capacity ? ` · ${room.capacity} 人` : ''}`;
  }

  function openBookingModal(opts) {
    const data = state.grid;
    if (!data || !data.rooms.length) {
      toast('暂无可预订的会议室', 'warn');
      return;
    }
    const rules = data.rules;
    const slot = rules.slotMinutes;
    const editing = opts.reservation || null;
    const roomId = opts.roomId || data.rooms[0].id;
    const date = opts.date || state.date;
    const isEdit = Boolean(editing);

    openModal(`
      <div class="modal-head">
        <div class="modal-title">${isEdit ? '修改预订' : '新建预订'}</div>
        <button class="modal-close" data-close>&times;</button>
      </div>
      <form id="booking-form">
        <div class="modal-body">
          <div class="form-grid cols-2">
            <div class="field">
              <label>会议室</label>
              <select class="input" id="bk-room" ${isEdit ? 'disabled' : ''}>
                ${data.rooms.map((room) => `<option value="${room.id}" ${room.id === roomId ? 'selected' : ''}>${esc(roomOptionLabel(room))}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>日期</label>
              <input type="date" class="input" id="bk-date" value="${esc(date)}" ${isEdit ? 'disabled' : ''}>
            </div>
            <div class="field">
              <label>开始时间</label>
              <select class="input" id="bk-start"></select>
            </div>
            <div class="field">
              <label>时长</label>
              <select class="input" id="bk-duration"></select>
            </div>
            <div class="field">
              <label>会议主题 <span style="color:var(--danger)">*</span></label>
              <input class="input" id="bk-title" maxlength="60" placeholder="如：产品周会" value="${esc(editing ? editing.title : '')}">
            </div>
            <div class="field">
              <label>参会人数</label>
              <input type="number" class="input" id="bk-attendees" min="0" step="1" value="${editing && editing.attendees ? editing.attendees : ''}" placeholder="可选">
            </div>
          </div>
          <div class="form-grid" style="margin-top:14px">
            <div class="field">
              <label>备注</label>
              <textarea class="input" id="bk-note" maxlength="200" placeholder="可选，例如：需要提前准备白板笔">${esc(editing ? editing.note : '')}</textarea>
            </div>
          </div>
          <p class="hint" id="bk-hint" style="margin-top:12px"></p>
          <div class="form-error" id="bk-error"></div>
        </div>
        <div class="modal-foot">
          <button type="button" class="btn" data-close>取消</button>
          <button type="submit" class="btn btn-primary">${isEdit ? '保存修改' : '提交预订'}</button>
        </div>
      </form>
    `);

    const roomSel = $('#bk-room');
    const dateInput = $('#bk-date');
    const startSel = $('#bk-start');
    const durSel = $('#bk-duration');
    const hintEl = $('#bk-hint');
    const errEl = $('#bk-error');

    const getRoom = () => data.rooms.find((r) => r.id === Number(roomSel.value));

    function refreshStart(preferred) {
      const room = getRoom();
      const openS = timeToMin(room.openStart);
      const openE = timeToMin(room.openEnd);
      const dateVal = dateInput.value;
      const isToday = dateVal === todayStr();
      const opts2 = [];
      for (let m = openS; m < openE; m += slot) {
        if (isToday && m <= nowMinutes()) continue;
        opts2.push(m);
      }
      if (!opts2.length) {
        startSel.innerHTML = '<option value="">当日已无可预订时段</option>';
        startSel.dataset.min = String(openS);
        refreshDuration();
        return;
      }
      const current = preferred || (editing ? timeToMin(editing.startTime) : opts2[0]);
      startSel.innerHTML = opts2.map((m) => `<option value="${minsToTime(m)}">${minsToTime(m)}</option>`).join('');
      startSel.value = opts2.includes(current) ? minsToTime(current) : minsToTime(opts2[0]);
      refreshDuration();
    }

    function refreshDuration() {
      const room = getRoom();
      const startVal = startSel.value;
      if (!startVal) {
        durSel.innerHTML = '<option value="">—</option>';
        updateHint();
        return;
      }
      const startM = timeToMin(startVal);
      const maxDur = Math.min(rules.maxDurationMinutes, timeToMin(room.openEnd) - startM);
      const list = [];
      for (let d = slot; d <= maxDur; d += slot) list.push(d);
      const want = editing ? Math.round((editing.endAt - editing.startAt) / 60000) : (list.includes(60) ? 60 : slot);
      durSel.innerHTML = list.map((d) => `<option value="${d}">${d} 分钟 · 至 ${minsToTime(startM + d)}</option>`).join('');
      durSel.value = String(list.includes(want) ? want : (list[0] || ''));
      updateHint();
    }

    function updateHint() {
      const room = getRoom();
      hintEl.textContent = `开放时段 ${room.openStart}–${room.openEnd} · ${slot} 分钟/槽 · 单次最长 ${rules.maxDurationMinutes} 分钟 · 冲突时${rules.conflictStrategy === 'waitlist' ? '进入候补队列' : '拒绝并提示冲突'}`;
    }

    roomSel.addEventListener('change', () => refreshStart());
    dateInput.addEventListener('change', () => refreshStart());
    startSel.addEventListener('change', refreshDuration);

    // 编辑时优先保留原有开始时间
    if (editing) {
      const room = getRoom();
      const openS = timeToMin(room.openStart);
      const openE = timeToMin(room.openEnd);
      const list = [];
      for (let m = openS; m < openE; m += slot) list.push(minsToTime(m));
      if (!list.includes(editing.startTime)) list.push(editing.startTime);
      startSel.innerHTML = list.map((t) => `<option value="${t}">${t}</option>`).join('');
      startSel.value = editing.startTime;
      refreshDuration();
    } else {
      refreshStart(opts.startTime ? timeToMin(opts.startTime) : undefined);
    }

    $('#booking-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      errEl.textContent = '';
      const duration = Number(durSel.value);
      if (!startSel.value || !duration) {
        errEl.textContent = '请选择有效的开始时间与时长';
        return;
      }
      const body = {
        roomId: Number(roomSel.value),
        date: dateInput.value,
        startTime: startSel.value,
        endTime: minsToTime(timeToMin(startSel.value) + duration),
        title: $('#bk-title').value.trim(),
        attendees: Number($('#bk-attendees').value || 0),
        note: $('#bk-note').value.trim(),
      };
      if (!body.title) {
        errEl.textContent = '请填写会议主题';
        return;
      }
      const submitBtn = e.target.querySelector('button[type="submit"]');
      submitBtn.disabled = true;
      try {
        const res = editing
          ? await api(`/reservations/${editing.id}`, { method: 'PUT', body })
          : await api('/reservations', { method: 'POST', body });
        closeModal();
        toast(res.message || '操作成功', res.waitlisted ? 'warn' : 'success');
        if (res.waitlisted) toast('已进入候补队列，有空位时自动转正', 'warn');
        state.date = body.date;
        if (state.route === 'book') renderBook();
      } catch (err) {
        submitBtn.disabled = false;
        if (err.extra && Array.isArray(err.extra.conflicts)) {
          const detail = err.extra.conflicts.map((c) => `${c.startTime}–${c.endTime} ${c.title}`).join('；');
          errEl.textContent = `${err.message}（${detail}）`;
        } else {
          errEl.textContent = err.message;
        }
      }
    });
  }

  async function openReservationDetail(id) {
    let item = findReservation(id);
    if (!item) {
      try {
        item = (await api(`/reservations/${id}`)).reservation;
      } catch (err) {
        handleError(err);
        return;
      }
    }
    const own = item.userId === state.me.user.id;
    const editable = item.status !== 'cancelled' && (own || can('reservation:update'));
    const cancelable = item.status !== 'cancelled' && (own || can('reservation:delete'));
    openModal(`
      <div class="modal-head">
        <div class="modal-title">预订详情</div>
        <button class="modal-close" data-close>&times;</button>
      </div>
      <div class="modal-body">
        <dl class="detail-list">
          <dt>会议主题</dt><dd>${esc(item.title)}</dd>
          <dt>会议室</dt><dd>${esc(item.roomName)} ${esc(item.roomLocation ? `· ${item.roomLocation}` : '')}</dd>
          <dt>时间</dt><dd>${esc(item.date)} ${esc(item.startTime)}–${esc(item.endTime)}</dd>
          <dt>预订人</dt><dd>${esc(item.userName)}</dd>
          <dt>参会人数</dt><dd>${item.attendees ? `${item.attendees} 人` : '未填写'}</dd>
          <dt>状态</dt><dd>${item.status === 'confirmed'
            ? '<span class="badge badge-teal">已确认</span>'
            : item.status === 'waitlist'
              ? `<span class="badge badge-amber">候补第 ${item.queuePosition} 位</span>`
              : '<span class="badge badge-gray">已取消</span>'}</dd>
          ${item.note ? `<dt>备注</dt><dd>${esc(item.note)}</dd>` : ''}
          ${item.cancelReason ? `<dt>取消原因</dt><dd>${esc(item.cancelReason)}</dd>` : ''}
        </dl>
      </div>
      <div class="modal-foot">
        <button class="btn" data-close>关闭</button>
        ${editable ? `<button class="btn" id="detail-edit">修改</button>` : ''}
        ${cancelable ? `<button class="btn btn-danger" id="detail-cancel">取消预订</button>` : ''}
      </div>
    `);
    const editBtn = $('#detail-edit');
    if (editBtn) {
      editBtn.addEventListener('click', () => {
        closeModal();
        openBookingModal({ date: item.date, roomId: item.roomId, reservation: item });
      });
    }
    const cancelBtn = $('#detail-cancel');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => {
        closeModal();
        cancelReservationFlow(item);
      });
    }
  }

  async function cancelReservationFlow(item) {
    if (!item) return;
    const reason = await confirmDialog({
      title: '取消预订',
      message: `确认取消「${item.title}」（${item.date} ${item.startTime}–${item.endTime}）吗？`,
      extraHtml: '<div class="field" style="margin-top:14px"><label>取消原因（可选）</label><input class="input" id="confirm-extra" maxlength="100" placeholder="如：会议改期"></div>',
      confirmText: '确认取消',
      danger: true,
    });
    if (reason === false) return;
    try {
      const res = await api(`/reservations/${item.id}/cancel`, {
        method: 'POST',
        body: { reason: reason === true ? '' : reason },
      });
      toast(res.message || '已取消预订', 'success');
      if (state.route === 'book') renderBook();
      else renderRoute();
    } catch (err) {
      handleError(err);
    }
  }

  // ---------- 会议室管理 ----------
  async function renderRooms() {
    loadingView();
    try {
      const data = await api('/rooms?includeDisabled=1');
      state.rooms = data.rooms;
      const rows = data.rooms.map((room) => `
        <tr>
          <td>
            <div class="cell-title">${esc(room.name)}</div>
            <div class="cell-sub">${esc(room.location || '未填写位置')}</div>
          </td>
          <td>${room.capacity ? `${room.capacity} 人` : '—'}</td>
          <td><div class="chip-row">${(room.equipment || []).map((e) => `<span class="tag">${esc(e)}</span>`).join('') || '—'}</div></td>
          <td>${esc(room.openStart)}–${esc(room.openEnd)}</td>
          <td>${room.status === 'active' ? '<span class="badge badge-green">启用</span>' : '<span class="badge badge-gray">停用</span>'}</td>
          <td>
            <div class="row-actions">
              <button class="btn btn-sm" data-room-edit="${room.id}">编辑</button>
              ${room.status === 'active'
                ? `<button class="btn btn-sm btn-danger" data-room-del="${room.id}">停用</button>`
                : `<button class="btn btn-sm" data-room-enable="${room.id}">启用</button>`}
            </div>
          </td>
        </tr>`).join('');

      $('#view').innerHTML = `
        <div class="page-head">
          <div>
            <h1>会议室管理</h1>
            <p class="sub">维护会议室名称、位置、设备、容纳人数与开放时段；停用为软删除，历史记录保留</p>
          </div>
          ${can('room:create') ? '<button class="btn btn-primary" id="room-new">+ 新增会议室</button>' : ''}
        </div>
        <div class="card">
          <div class="table-wrap">
            <table class="data">
              <thead><tr><th>会议室</th><th>容纳</th><th>设备</th><th>开放时段</th><th>状态</th><th style="width:150px">操作</th></tr></thead>
              <tbody>${rows || '<tr><td colspan="6"><div class="empty"><strong>暂无会议室</strong>点击右上角新增</div></td></tr>'}</tbody>
            </table>
          </div>
        </div>`;

      const newBtn = $('#room-new');
      if (newBtn) newBtn.addEventListener('click', () => openRoomModal(null));
      $$('[data-room-edit]').forEach((btn) => btn.addEventListener('click', () => {
        openRoomModal(state.rooms.find((r) => r.id === Number(btn.dataset.roomEdit)));
      }));
      $$('[data-room-del]').forEach((btn) => btn.addEventListener('click', async () => {
        const room = state.rooms.find((r) => r.id === Number(btn.dataset.roomDel));
        if (!room) return;
        const ok = await confirmDialog({
          title: '停用会议室',
          message: `确认停用「${room.name}」吗？停用为软删除：会议室不再出现在预订与展示页，历史预订与审计记录完整保留，可随时重新启用。`,
          confirmText: '停用',
          danger: true,
        });
        if (!ok) return;
        try {
          const res = await api(`/rooms/${room.id}`, { method: 'DELETE' });
          toast(res.message || '已停用', 'success');
          renderRooms();
        } catch (err) {
          handleError(err);
        }
      }));
      $$('[data-room-enable]').forEach((btn) => btn.addEventListener('click', async () => {
        const room = state.rooms.find((r) => r.id === Number(btn.dataset.roomEnable));
        if (!room) return;
        try {
          await api(`/rooms/${room.id}`, { method: 'PUT', body: { status: 'active' } });
          toast('已重新启用', 'success');
          renderRooms();
        } catch (err) {
          handleError(err);
        }
      }));
    } catch (err) {
      handleError(err);
    }
  }

  function openRoomModal(room) {
    const editing = Boolean(room);
    const defaults = state.grid ? state.grid.rules : { workStart: '08:00', workEnd: '20:00' };
    const value = room || {
      name: '', location: '', capacity: '', equipment: [],
      openStart: defaults.workStart, openEnd: defaults.workEnd, status: 'active', sortOrder: 0,
    };
    openModal(`
      <div class="modal-head">
        <div class="modal-title">${editing ? '编辑会议室' : '新增会议室'}</div>
        <button class="modal-close" data-close>&times;</button>
      </div>
      <form id="room-form">
        <div class="modal-body">
          <div class="form-grid cols-2">
            <div class="field"><label>名称 <span style="color:var(--danger)">*</span></label>
              <input class="input" id="rm-name" maxlength="40" value="${esc(value.name)}" placeholder="如：星辰会议室"></div>
            <div class="field"><label>位置</label>
              <input class="input" id="rm-location" maxlength="60" value="${esc(value.location)}" placeholder="如：3F-301"></div>
            <div class="field"><label>容纳人数</label>
              <input type="number" class="input" id="rm-capacity" min="0" max="500" value="${value.capacity || ''}" placeholder="如：12"></div>
            <div class="field"><label>排序</label>
              <input type="number" class="input" id="rm-sort" value="${value.sortOrder || 0}"></div>
            <div class="field"><label>开放开始</label>
              <input type="time" class="input" id="rm-open-start" value="${esc(value.openStart)}"></div>
            <div class="field"><label>开放结束</label>
              <input type="time" class="input" id="rm-open-end" value="${esc(value.openEnd)}"></div>
          </div>
          <div class="form-grid" style="margin-top:14px">
            <div class="field">
              <label>设备（逗号分隔，可点击下方快捷标签）</label>
              <input class="input" id="rm-equipment" value="${esc((value.equipment || []).join('，'))}" placeholder="投影，视频会议，白板">
              <div class="chip-row" id="rm-equip-chips" style="margin-top:8px">
                ${['投影', '视频会议', '白板', '电视', '音响', '电话会议', '无线投屏'].map((x) => `<button type="button" class="chip" data-eq="${x}">+ ${x}</button>`).join('')}
              </div>
            </div>
            <div class="field">
              <label>状态</label>
              <select class="input" id="rm-status">
                <option value="active" ${value.status === 'active' ? 'selected' : ''}>启用（可预订）</option>
                <option value="disabled" ${value.status === 'disabled' ? 'selected' : ''}>停用（不展示）</option>
              </select>
            </div>
          </div>
          <div class="form-error" id="rm-error" style="margin-top:10px"></div>
        </div>
        <div class="modal-foot">
          <button type="button" class="btn" data-close>取消</button>
          <button type="submit" class="btn btn-primary">${editing ? '保存' : '创建'}</button>
        </div>
      </form>
    `);
    $$('#rm-equip-chips .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const input = $('#rm-equipment');
        const tokens = input.value.split(/[,，、]/).map((x) => x.trim()).filter(Boolean);
        if (tokens.includes(chip.dataset.eq)) return;
        tokens.push(chip.dataset.eq);
        input.value = tokens.join('，');
      });
    });
    $('#room-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = $('#rm-error');
      errEl.textContent = '';
      const body = {
        name: $('#rm-name').value.trim(),
        location: $('#rm-location').value.trim(),
        capacity: Number($('#rm-capacity').value || 0),
        sortOrder: Number($('#rm-sort').value || 0),
        equipment: $('#rm-equipment').value,
        openStart: $('#rm-open-start').value,
        openEnd: $('#rm-open-end').value,
        status: $('#rm-status').value,
      };
      if (!body.name) {
        errEl.textContent = '请填写会议室名称';
        return;
      }
      try {
        if (editing) await api(`/rooms/${room.id}`, { method: 'PUT', body });
        else await api('/rooms', { method: 'POST', body });
        closeModal();
        toast(editing ? '已保存' : '已创建', 'success');
        renderRooms();
      } catch (err) {
        errEl.textContent = err.message;
      }
    });
  }

  // ---------- 用户管理 ----------
  async function renderUsers() {
    loadingView();
    try {
      const data = await api('/users');
      state.users = data.items;
      state.roles = data.roles;
      const rows = data.items.map((u) => `
        <tr>
          <td>
            <div style="display:flex;align-items:center;gap:10px">
              <div class="avatar" style="width:30px;height:30px;font-size:12px">${esc((u.name || '?').slice(0, 1))}</div>
              <div>
                <div class="cell-title">${esc(u.name)}</div>
                <div class="cell-sub">${esc(u.department || '—')}</div>
              </div>
            </div>
          </td>
          <td><span class="cell-sub" style="font-family:monospace">${esc(u.phone || '—')}</span></td>
          <td>${u.roleName ? `<span class="badge badge-teal">${esc(u.roleName)}</span>` : '<span class="badge badge-amber">未分配</span>'}</td>
          <td>${u.status === 'active' ? '<span class="badge badge-green">启用</span>' : u.status === 'pending' ? '<span class="badge badge-amber">待分配</span>' : '<span class="badge badge-gray">停用</span>'}</td>
          <td class="cell-sub">${u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '从未登录'}</td>
          <td>
            <div class="row-actions">
              <button class="btn btn-sm" data-user-edit="${u.id}">编辑</button>
              <button class="btn btn-sm btn-danger" data-user-del="${u.id}">删除</button>
            </div>
          </td>
        </tr>`).join('');
      $('#view').innerHTML = `
        <div class="page-head">
          <div>
            <h1>用户与角色</h1>
            <p class="sub">手机号登录，账号在此开通并分配角色；停用后立即失效</p>
          </div>
          ${can('user:create') ? '<button class="btn btn-primary" id="user-new">+ 新增用户</button>' : ''}
        </div>
        <div class="card">
          <div class="table-wrap">
            <table class="data">
              <thead><tr><th>用户</th><th>登录手机号</th><th>角色</th><th>状态</th><th>最近登录</th><th style="width:150px">操作</th></tr></thead>
              <tbody>${rows || '<tr><td colspan="6"><div class="empty"><strong>暂无用户</strong>员工使用飞书扫码后会自动出现</div></td></tr>'}</tbody>
            </table>
          </div>
        </div>`;
      const newBtn = $('#user-new');
      if (newBtn) newBtn.addEventListener('click', () => openUserModal(null));
      $$('[data-user-edit]').forEach((btn) => btn.addEventListener('click', () => {
        openUserModal(state.users.find((u) => u.id === Number(btn.dataset.userEdit)));
      }));
      $$('[data-user-del]').forEach((btn) => btn.addEventListener('click', async () => {
        const user = state.users.find((u) => u.id === Number(btn.dataset.userDel));
        if (!user) return;
        const ok = await confirmDialog({
          title: '删除用户',
          message: `确认删除「${user.name}」吗？若存在历史预订将无法删除，建议改为停用。`,
          confirmText: '删除',
          danger: true,
        });
        if (!ok) return;
        try {
          await api(`/users/${user.id}`, { method: 'DELETE' });
          toast('已删除', 'success');
          renderUsers();
        } catch (err) {
          handleError(err);
        }
      }));
    } catch (err) {
      handleError(err);
    }
  }

  function openUserModal(user) {
    const editing = Boolean(user);
    const value = user || { name: '', openId: '', email: '', department: '', roleId: '', status: 'pending' };
    openModal(`
      <div class="modal-head">
        <div class="modal-title">${editing ? '编辑用户' : '新增用户'}</div>
        <button class="modal-close" data-close>&times;</button>
      </div>
      <form id="user-form">
        <div class="modal-body">
          <div class="form-grid cols-2">
            <div class="field"><label>姓名 <span style="color:var(--danger)">*</span></label>
              <input class="input" id="us-name" maxlength="40" value="${esc(value.name)}"></div>
            <div class="field"><label>登录手机号 <span style="color:var(--danger)">*</span></label>
              <input class="input" id="us-phone" type="tel" inputmode="numeric" maxlength="11"
                     value="${esc(value.phone || '')}" placeholder="11 位手机号"></div>
            <div class="field"><label>登录密码 ${editing ? '' : '<span style="color:var(--danger)">*</span>'}</label>
              <input class="input" id="us-password" type="password" autocomplete="new-password"
                     placeholder="${editing ? '留空表示不修改' : '至少 6 位'}"></div>
            <div class="field"><label>部门</label>
              <input class="input" id="us-dept" value="${esc(value.department)}"></div>
            <div class="field"><label>邮箱</label>
              <input class="input" id="us-email" value="${esc(value.email)}"></div>
            <div class="field"><label>飞书 Open ID</label>
              <input class="input" id="us-openid" value="${esc(value.openId)}" ${editing ? 'disabled' : ''} placeholder="ou_xxx（用飞书登录时才需要）"></div>
            <div class="field"><label>角色</label>
              <select class="input" id="us-role">
                <option value="">未分配（待分配）</option>
                ${state.roles.map((r) => `<option value="${r.id}" ${String(r.id) === String(value.roleId) ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}
              </select></div>
            <div class="field"><label>状态</label>
              <select class="input" id="us-status">
                <option value="active" ${value.status === 'active' ? 'selected' : ''}>启用</option>
                <option value="pending" ${value.status === 'pending' ? 'selected' : ''}>待分配</option>
                <option value="disabled" ${value.status === 'disabled' ? 'selected' : ''}>停用</option>
              </select></div>
          </div>
          <p class="hint" style="margin-top:12px">手机号就是登录账号，密码至少 6 位；分配角色后账号自动启用，停用后无法登录。</p>
          <div class="form-error" id="us-error" style="margin-top:10px"></div>
        </div>
        <div class="modal-foot">
          <button type="button" class="btn" data-close>取消</button>
          <button type="submit" class="btn btn-primary">${editing ? '保存' : '创建'}</button>
        </div>
      </form>
    `);
    $('#user-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = $('#us-error');
      errEl.textContent = '';
      const body = {
        name: $('#us-name').value.trim(),
        phone: $('#us-phone').value.trim(),
        email: $('#us-email').value.trim(),
        department: $('#us-dept').value.trim(),
        roleId: $('#us-role').value ? Number($('#us-role').value) : null,
        status: $('#us-status').value,
      };
      const pwd = $('#us-password').value;
      if (pwd) body.password = pwd;
      if (!body.name) {
        errEl.textContent = '请填写姓名';
        return;
      }
      if (!/^1[3-9]\d{9}$/.test(body.phone)) {
        errEl.textContent = '请填写正确的 11 位手机号';
        return;
      }
      if (!editing && !pwd) {
        errEl.textContent = '请设置初始登录密码（至少 6 位）';
        return;
      }
      if (pwd && pwd.length < 6) {
        errEl.textContent = '密码至少 6 位';
        return;
      }
      try {
        if (editing) {
          await api(`/users/${user.id}`, { method: 'PUT', body });
        } else {
          body.openId = $('#us-openid').value.trim();
          await api('/users', { method: 'POST', body });
        }
        closeModal();
        toast(editing ? '已保存' : '已创建', 'success');
        renderUsers();
      } catch (err) {
        errEl.textContent = err.message;
      }
    });
  }

  // ---------- 角色管理 ----------
  async function renderRoles() {
    loadingView();
    try {
      const [roleData, permData] = await Promise.all([
        api('/roles'),
        state.permGroups ? Promise.resolve({ groups: state.permGroups }) : api('/roles/permissions'),
      ]);
      state.roles = roleData.items;
      state.permGroups = permData.groups;
      const permLabel = {};
      permData.groups.forEach((g) => g.items.forEach((i) => { permLabel[i.key] = `${g.label}·${i.label}`; }));

      const cards = roleData.items.map((role) => {
        const chips = role.permissions.includes('*')
          ? '<span class="badge badge-teal">全部权限</span>'
          : role.permissions.slice(0, 5).map((p) => `<span class="tag">${esc(permLabel[p] || p)}</span>`).join('')
            + (role.permissions.length > 5 ? `<span class="tag">+${role.permissions.length - 5}</span>` : '');
        return `
          <div class="card role-card">
            <div class="role-top">
              <div>
                <div class="role-name">${esc(role.name)}</div>
                <div class="role-code">${esc(role.code)}</div>
              </div>
              <div>
                ${role.isBuiltin ? '<span class="badge badge-gray">内置</span>' : '<span class="badge badge-blue">自定义</span>'}
              </div>
            </div>
            <div class="role-desc">${esc(role.description || '暂无描述')}</div>
            <div class="role-perms">${chips || '<span class="badge badge-amber">未配置权限</span>'}</div>
            <div class="role-foot">
              <span class="cell-sub">${role.userCount} 位用户</span>
              <div class="row-actions">
                ${role.code === 'super_admin' ? '' : `<button class="btn btn-sm" data-role-edit="${role.id}">编辑权限</button>`}
                ${!role.isBuiltin ? `<button class="btn btn-sm btn-danger" data-role-del="${role.id}">删除</button>` : ''}
              </div>
            </div>
          </div>`;
      }).join('');

      $('#view').innerHTML = `
        <div class="page-head">
          <div>
            <h1>角色与权限</h1>
            <p class="sub">角色由权限点组合而成，权限点细化到模块的增删改查</p>
          </div>
          ${can('role:create') ? '<button class="btn btn-primary" id="role-new">+ 新增角色</button>' : ''}
        </div>
        <div class="role-grid">${cards}</div>`;

      const newBtn = $('#role-new');
      if (newBtn) newBtn.addEventListener('click', () => openRoleModal(null));
      $$('[data-role-edit]').forEach((btn) => btn.addEventListener('click', () => {
        openRoleModal(state.roles.find((r) => r.id === Number(btn.dataset.roleEdit)));
      }));
      $$('[data-role-del]').forEach((btn) => btn.addEventListener('click', async () => {
        const role = state.roles.find((r) => r.id === Number(btn.dataset.roleDel));
        if (!role) return;
        const ok = await confirmDialog({
          title: '删除角色',
          message: `确认删除角色「${role.name}」吗？`,
          confirmText: '删除',
          danger: true,
        });
        if (!ok) return;
        try {
          await api(`/roles/${role.id}`, { method: 'DELETE' });
          toast('已删除', 'success');
          renderRoles();
        } catch (err) {
          handleError(err);
        }
      }));
    } catch (err) {
      handleError(err);
    }
  }

  function openRoleModal(role) {
    const editing = Boolean(role);
    const groups = state.permGroups || [];
    const selected = new Set(role ? role.permissions : []);
    openModal(`
      <div class="modal-head">
        <div class="modal-title">${editing ? '编辑角色权限' : '新增角色'}</div>
        <button class="modal-close" data-close>&times;</button>
      </div>
      <form id="role-form">
        <div class="modal-body">
          <div class="form-grid cols-2">
            <div class="field"><label>角色名称 <span style="color:var(--danger)">*</span></label>
              <input class="input" id="rl-name" maxlength="40" value="${esc(role ? role.name : '')}" placeholder="如：行政管理员"></div>
            <div class="field"><label>角色标识</label>
              <input class="input" id="rl-code" maxlength="32" value="${esc(role ? role.code : '')}" ${editing ? 'disabled' : ''} placeholder="如：admin_assistant"></div>
          </div>
          <div class="field" style="margin-top:14px"><label>描述</label>
            <input class="input" id="rl-desc" maxlength="200" value="${esc(role ? role.description : '')}"></div>
          <div style="margin-top:16px">
            <div class="dev-title">权限点</div>
            <div class="perm-groups">
              ${groups.map((g) => `
                <div class="perm-group">
                  <div class="perm-group-head">
                    <span>${esc(g.label)}</span>
                    <label class="check" style="font-weight:400">
                      <input type="checkbox" data-group-all="${g.module}"> 全选
                    </label>
                  </div>
                  <div class="perm-items">
                    ${g.items.map((item) => `
                      <label class="check">
                        <input type="checkbox" value="${item.key}" data-perm="${g.module}" ${selected.has(item.key) ? 'checked' : ''}>
                        ${esc(item.label)}
                      </label>`).join('')}
                  </div>
                </div>`).join('')}
            </div>
          </div>
          <div class="form-error" id="rl-error" style="margin-top:10px"></div>
        </div>
        <div class="modal-foot">
          <button type="button" class="btn" data-close>取消</button>
          <button type="submit" class="btn btn-primary">${editing ? '保存' : '创建'}</button>
        </div>
      </form>
    `, { wide: true });
    $$('[data-group-all]').forEach((all) => {
      all.addEventListener('change', () => {
        $$(`[data-perm="${all.dataset.groupAll}"]`).forEach((box) => { box.checked = all.checked; });
      });
    });
    $('#role-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = $('#rl-error');
      errEl.textContent = '';
      const permissions = $$('[data-perm]:checked').map((box) => box.value);
      const body = {
        name: $('#rl-name').value.trim(),
        description: $('#rl-desc').value.trim(),
        permissions,
      };
      if (!body.name) {
        errEl.textContent = '请填写角色名称';
        return;
      }
      try {
        if (editing) {
          await api(`/roles/${role.id}`, { method: 'PUT', body });
        } else {
          body.code = $('#rl-code').value.trim();
          await api('/roles', { method: 'POST', body });
        }
        closeModal();
        toast(editing ? '已保存' : '已创建', 'success');
        renderRoles();
      } catch (err) {
        errEl.textContent = err.message;
      }
    });
  }

  // ---------- 审计 ----------
  const MODULE_LABELS = {
    auth: '登录认证', room: '会议室', reservation: '预订', template: '例会模板',
    user: '用户', role: '角色', audit: '审计', settings: '系统设置',
  };
  const ACTION_LABELS = {
    create: '新增', update: '修改', delete: '删除', cancel: '取消',
    promote: '候补晋升', login: '登录', logout: '退出', export: '导出',
    soft_delete: '停用（软删除）',
  };

  async function renderAudit() {
    loadingView();
    try {
      if (!state.auditMeta) state.auditMeta = await api('/audit/meta');
      const f = state.audit.filters;
      const modules = state.auditMeta.modules || [];
      $('#view').innerHTML = `
        <div class="page-head">
          <div>
            <h1>审计日志</h1>
            <p class="sub">仅追加、不可修改；保留 12 个月，支持筛选与导出</p>
          </div>
          <div class="head-actions">
            ${can('audit:export') ? '<button class="btn" id="audit-export">导出 CSV</button>' : ''}
          </div>
        </div>
        <div class="card" style="margin-bottom:16px">
          <div class="card-body">
            <div class="filter-bar">
              <div class="field"><label>开始日期</label><input type="date" class="input" id="f-from" value="${esc(f.from)}"></div>
              <div class="field"><label>结束日期</label><input type="date" class="input" id="f-to" value="${esc(f.to)}"></div>
              <div class="field"><label>操作人</label><input class="input" id="f-actor" value="${esc(f.actor)}" placeholder="姓名或 open_id"></div>
              <div class="field"><label>模块</label>
                <select class="input" id="f-module">
                  <option value="">全部模块</option>
                  ${modules.map((m) => `<option value="${esc(m)}" ${f.module === m ? 'selected' : ''}>${esc(MODULE_LABELS[m] || m)}</option>`).join('')}
                </select></div>
              <div class="field"><label>结果</label>
                <select class="input" id="f-result">
                  <option value="">全部</option>
                  <option value="success" ${f.result === 'success' ? 'selected' : ''}>成功</option>
                  <option value="fail" ${f.result === 'fail' ? 'selected' : ''}>失败</option>
                </select></div>
              <div class="field"><label>操作对象</label><input class="input" id="f-target" value="${esc(f.target)}" placeholder="对象名称或 ID"></div>
              <div class="field" style="display:flex;flex-direction:row;gap:8px">
                <button class="btn btn-primary" id="f-apply">查询</button>
                <button class="btn" id="f-reset">重置</button>
              </div>
            </div>
          </div>
        </div>
        <div class="card">
          <div id="audit-table"></div>
          <div class="pager" id="audit-pager"></div>
        </div>`;

      $('#f-apply').addEventListener('click', () => {
        state.audit.filters = {
          from: $('#f-from').value,
          to: $('#f-to').value,
          actor: $('#f-actor').value.trim(),
          module: $('#f-module').value,
          result: $('#f-result').value,
          target: $('#f-target').value.trim(),
        };
        loadAudit(1);
      });
      $('#f-reset').addEventListener('click', () => {
        state.audit.filters = defaultAuditFilters();
        renderAudit();
      });
      const exportBtn = $('#audit-export');
      if (exportBtn) exportBtn.addEventListener('click', () => {
        const qs = new URLSearchParams();
        Object.entries(state.audit.filters).forEach(([k, v]) => { if (v) qs.set(k, v); });
        window.open(`${BASE}/api/audit/export.csv?${qs.toString()}`, '_blank');
      });
      await loadAudit(1);
    } catch (err) {
      handleError(err);
    }
  }

  async function loadAudit(page) {
    const qs = new URLSearchParams({ page, pageSize: state.audit.pageSize });
    Object.entries(state.audit.filters).forEach(([k, v]) => { if (v) qs.set(k, v); });
    const data = await api(`/audit?${qs.toString()}`);
    state.audit.items = data.items;
    state.audit.total = data.total;
    state.audit.page = data.page;
    renderAuditTable();
  }

  function renderAuditTable() {
    const items = state.audit.items;
    const rows = items.map((row) => `
      <tr>
        <td class="cell-sub" style="white-space:nowrap">${esc(row.atText)}</td>
        <td>
          <div class="cell-title" style="font-size:12.5px">${esc(row.actorName || '—')}</div>
          <div class="cell-sub">${esc(row.actorOpenId || '')}${row.actorRole ? ` · ${esc(row.actorRole)}` : ''}</div>
        </td>
        <td>
          <div>${esc(MODULE_LABELS[row.module] || row.module)}</div>
          <div class="cell-sub">${esc(ACTION_LABELS[row.action] || row.action)}</div>
        </td>
        <td>
          <div class="cell-title" style="font-size:12.5px">${esc(row.targetLabel || '—')}</div>
          <div class="cell-sub">${esc(row.targetType || '')}${row.targetId ? ` #${esc(row.targetId)}` : ''}</div>
        </td>
        <td>${row.result === 'success' ? '<span class="badge badge-green">成功</span>' : `<span class="badge badge-red">失败</span><div class="cell-sub">${esc(row.error || '')}</div>`}</td>
        <td class="cell-sub">${esc(row.source)}<br>${esc(row.ip)}</td>
        <td><button class="btn btn-sm" data-audit-detail="${row.id}">详情</button></td>
      </tr>`).join('');

    $('#audit-table').innerHTML = `
      <div class="table-wrap">
        <table class="data">
          <thead><tr><th>时间</th><th>操作人</th><th>模块 / 动作</th><th>操作对象</th><th>结果</th><th>来源 / IP</th><th>详情</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="7"><div class="empty"><strong>没有匹配的审计记录</strong>调整筛选条件后重试</div></td></tr>'}</tbody>
        </table>
      </div>`;

    const pageCount = Math.max(1, Math.ceil(state.audit.total / state.audit.pageSize));
    $('#audit-pager').innerHTML = `
      <span>共 ${state.audit.total} 条 · 第 ${state.audit.page} / ${pageCount} 页</span>
      <button class="btn btn-sm" id="page-prev" ${state.audit.page <= 1 ? 'disabled' : ''}>上一页</button>
      <button class="btn btn-sm" id="page-next" ${state.audit.page >= pageCount ? 'disabled' : ''}>下一页</button>`;
    $('#page-prev').addEventListener('click', () => loadAudit(state.audit.page - 1));
    $('#page-next').addEventListener('click', () => loadAudit(state.audit.page + 1));

    $$('[data-audit-detail]').forEach((btn) => btn.addEventListener('click', () => {
      const row = state.audit.items.find((x) => x.id === Number(btn.dataset.auditDetail));
      if (row) openAuditDetail(row);
    }));
  }

  function openAuditDetail(row) {
    openModal(`
      <div class="modal-head">
        <div class="modal-title">审计详情 #${row.id}</div>
        <button class="modal-close" data-close>&times;</button>
      </div>
      <div class="modal-body">
        <dl class="detail-list" style="margin-bottom:16px">
          <dt>操作时间</dt><dd>${esc(row.atText)}</dd>
          <dt>操作人</dt><dd>${esc(row.actorName)}（${esc(row.actorOpenId || '—')}）</dd>
          <dt>操作时角色</dt><dd>${esc(row.actorRole || '—')}</dd>
          <dt>模块 / 动作</dt><dd>${esc(MODULE_LABELS[row.module] || row.module)} · ${esc(ACTION_LABELS[row.action] || row.action)}</dd>
          <dt>对象</dt><dd>${esc(row.targetLabel || '—')} ${row.targetType ? `（${esc(row.targetType)}${row.targetId ? ` #${esc(row.targetId)}` : ''}）` : ''}</dd>
          <dt>来源 / IP</dt><dd>${esc(row.source)} · ${esc(row.ip)}</dd>
          <dt>结果</dt><dd>${row.result === 'success' ? '成功' : `失败：${esc(row.error || '')}`}</dd>
        </dl>
        <div class="dev-title">变更前</div>
        <pre class="audit-detail">${esc(prettyJson(row.before))}</pre>
        <div class="dev-title" style="margin-top:12px">变更后</div>
        <pre class="audit-detail">${esc(prettyJson(row.after))}</pre>
      </div>
      <div class="modal-foot"><button class="btn" data-close>关闭</button></div>
    `, { wide: true });
  }

  // ---------- 系统设置 ----------
  function fmtBackupTime(at) {
    if (!at) return '暂无';
    try {
      return new Date(Number(at)).toLocaleString('zh-CN', {
        timeZone: 'Asia/Shanghai', hour12: false,
      });
    } catch (e) {
      return String(at);
    }
  }

  function fmtSize(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
    return `${(n / 1024 / 1024).toFixed(1)} MB`;
  }

  function renderBackupList(info) {
    if (!info) return '<div class="empty" style="padding:16px 0">备份状态暂不可用</div>';
    const items = info.items || [];
    if (!items.length) return '<div class="empty" style="padding:16px 0">还没有备份文件，可点右上角「立即备份」生成第一份</div>';
    return `
      <div class="table-wrap">
        <table class="data">
          <thead><tr><th>备份时间</th><th style="text-align:right">文件大小</th></tr></thead>
          <tbody>
            ${items.map((it) => `<tr><td>${esc(fmtBackupTime(it.at))}</td><td style="text-align:right">${fmtSize(it.size)}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  }

  async function renderSettings() {
    loadingView();
    try {
      const [data, backupData] = await Promise.all([
        api('/settings'),
        api('/backup').catch(() => null),
      ]);
      state.settings = data.settings;
      const s = data.settings;
      const readonly = !can('settings:update');
      $('#view').innerHTML = `
        <div class="page-head">
          <div>
            <h1>系统配置</h1>
            <p class="sub">修改后立即生效，所有变更都会写入审计日志</p>
          </div>
        </div>
        <div class="settings-grid">
          <div class="card">
            <div class="card-head"><div class="card-title">预订规则</div></div>
            <form id="settings-form">
              <div class="card-body">
                <div class="form-grid cols-2">
                  <div class="field"><label>时间槽长度</label>
                    <select class="input" id="st-slot" ${readonly ? 'disabled' : ''}>
                      ${[15, 20, 30, 45, 60].map((v) => `<option value="${v}" ${Number(s.slot_minutes) === v ? 'selected' : ''}>${v} 分钟</option>`).join('')}
                    </select></div>
                  <div class="field"><label>单次最长时长（分钟）</label>
                    <input type="number" class="input" id="st-max" min="5" max="1440" step="5" value="${esc(s.max_duration_minutes)}" ${readonly ? 'disabled' : ''}></div>
                  <div class="field"><label>默认办公开始</label>
                    <input type="time" class="input" id="st-work-start" value="${esc(s.work_start)}" ${readonly ? 'disabled' : ''}></div>
                  <div class="field"><label>默认办公结束</label>
                    <input type="time" class="input" id="st-work-end" value="${esc(s.work_end)}" ${readonly ? 'disabled' : ''}></div>
                  <div class="field"><label>审计保留月数</label>
                    <input type="number" class="input" id="st-retention" min="1" max="120" value="${esc(s.audit_retention_months)}" ${readonly ? 'disabled' : ''}></div>
                  <div class="field"><label>展示页会议主题</label>
                    <select class="input" id="st-display-title" ${readonly ? 'disabled' : ''}>
                      <option value="full" ${s.display_title_mode === 'full' ? 'selected' : ''}>显示完整主题</option>
                      <option value="short" ${s.display_title_mode === 'short' ? 'selected' : ''}>只显示简称（前 6 个字）</option>
                      <option value="hidden" ${s.display_title_mode === 'hidden' ? 'selected' : ''}>隐藏主题</option>
                    </select></div>
                </div>
                <div class="field" style="margin-top:16px">
                  <label>时间冲突策略</label>
                  <div style="display:flex;gap:10px;flex-wrap:wrap">
                    <label class="check" style="border:1px solid ${s.conflict_strategy === 'reject' ? '#93c5fd' : 'var(--line)'};padding:10px 14px;border-radius:10px">
                      <input type="radio" name="strategy" value="reject" ${s.conflict_strategy === 'reject' ? 'checked' : ''} ${readonly ? 'disabled' : ''}>
                      拒绝：直接提示冲突时段
                    </label>
                    <label class="check" style="border:1px solid ${s.conflict_strategy === 'waitlist' ? '#93c5fd' : 'var(--line)'};padding:10px 14px;border-radius:10px">
                      <input type="radio" name="strategy" value="waitlist" ${s.conflict_strategy === 'waitlist' ? 'checked' : ''} ${readonly ? 'disabled' : ''}>
                      排队候补：自动转正
                    </label>
                  </div>
                </div>
                <p class="hint" style="margin-top:14px">时间槽决定预订颗粒度；单次最长时长需为时间槽整数倍。候补队列在已有预订取消后按创建时间自动晋升。展示页主题可随时切换为完整、简称或隐藏，保存后展示端 30 秒内生效。</p>
                <div class="form-error" id="st-error" style="margin-top:10px"></div>
              </div>
              <div class="modal-foot" style="border-radius:0 0 14px 14px">
                <button type="submit" class="btn btn-primary" ${readonly ? 'disabled' : ''}>保存配置</button>
              </div>
            </form>
          </div>
          <div class="preview-box">
            <h3>当前生效规则</h3>
            <div class="preview-line"><span>时间槽</span><strong>${esc(s.slot_minutes)} 分钟</strong></div>
            <div class="preview-line"><span>单次最长</span><strong>${esc(s.max_duration_minutes)} 分钟</strong></div>
            <div class="preview-line"><span>默认办公时段</span><strong>${esc(s.work_start)}–${esc(s.work_end)}</strong></div>
            <div class="preview-line"><span>冲突策略</span><strong>${s.conflict_strategy === 'waitlist' ? '排队候补' : '拒绝'}</strong></div>
            <div class="preview-line"><span>展示页主题</span><strong>${s.display_title_mode === 'short' ? '简称' : s.display_title_mode === 'hidden' ? '隐藏' : '完整'}</strong></div>
            <div class="preview-line"><span>审计保留</span><strong>${esc(s.audit_retention_months)} 个月</strong></div>
            <p style="margin-top:16px;font-size:12px;opacity:.75;line-height:1.7">需要外部系统读取审计记录时，使用 X-Audit-Token 调用 /meeting/api/open/audit。</p>
          </div>
          <div class="card" style="grid-column:1/-1">
            <div class="card-head">
              <div class="card-title">数据备份</div>
              <button class="btn btn-sm" id="backup-now" ${readonly ? 'disabled' : ''}>立即备份</button>
            </div>
            <div class="card-body">
              <p class="hint">系统按间隔自动备份整库，备份文件保存在服务器数据目录下的 backups 里，可按份数上限自动清理旧文件。</p>
              <div class="form-grid cols-2" style="margin-top:12px">
                <div class="preview-line"><span>自动备份</span><strong>${backupData ? (backupData.enabled ? '已开启' : '已关闭') : '状态未知'}</strong></div>
                <div class="preview-line"><span>备份周期</span><strong>${backupData ? `每 ${backupData.intervalHours} 小时` : '—'}</strong></div>
                <div class="preview-line"><span>保留份数</span><strong>${backupData ? `${backupData.retention} 份` : '—'}</strong></div>
                <div class="preview-line"><span>最近备份</span><strong id="backup-last">${backupData && backupData.lastAt ? fmtBackupTime(backupData.lastAt) : '暂无'}</strong></div>
              </div>
              <div id="backup-list" style="margin-top:14px">${renderBackupList(backupData)}</div>
            </div>
          </div>
        </div>`;
      const backupBtn = document.getElementById('backup-now');
      if (backupBtn) {
        backupBtn.addEventListener('click', async () => {
          backupBtn.disabled = true;
          backupBtn.textContent = '备份中…';
          try {
            const result = await api('/backup/run', { method: 'POST' });
            const lastEl = document.getElementById('backup-last');
            if (lastEl) lastEl.textContent = fmtBackupTime(result.at);
            const listEl = document.getElementById('backup-list');
            if (listEl) listEl.innerHTML = renderBackupList(result);
            toast('已生成备份 ' + result.file, 'ok');
          } catch (err) {
            toast(err.message, 'error');
          } finally {
            backupBtn.disabled = false;
            backupBtn.textContent = '立即备份';
          }
        });
      }
      $('#settings-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const errEl = $('#st-error');
        errEl.textContent = '';
        const strategy = ($('input[name="strategy"]:checked') || {}).value || s.conflict_strategy;
        const body = {
          slot_minutes: Number($('#st-slot').value),
          max_duration_minutes: Number($('#st-max').value),
          work_start: $('#st-work-start').value,
          work_end: $('#st-work-end').value,
          audit_retention_months: Number($('#st-retention').value),
          conflict_strategy: strategy,
          display_title_mode: $('#st-display-title').value,
        };
        try {
          const res = await api('/settings', { method: 'PUT', body });
          toast(res.message || '已保存', 'success');
          state.grid = null;
          renderSettings();
        } catch (err) {
          errEl.textContent = err.message;
        }
      });
    } catch (err) {
      handleError(err);
    }
  }

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register(`${BASE}/sw.js`, { scope: `${BASE}/` }).catch(() => {});
    });
  }

  boot();
})();
