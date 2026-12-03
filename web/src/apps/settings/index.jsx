import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { toast, Modal } from '../../lib/ui.jsx';
import { can, fmtDateTime, fmtSize } from '../../lib/format.js';

const SLOT_OPTIONS = [15, 20, 30, 45, 60];

const FEATURE_ITEMS = [
  ['feature_invitees', '参会人与受邀会议', '预订时勾选参会人，受邀的会进入对方的「我的会」和今天页'],
  ['feature_series', '周期预订', '一次为之后 N 周同一时段建会，冲突的那周自动跳过'],
  ['feature_checkin', '签到与超时释放', '会前 15 分钟可签到；开始 15 分钟后无人签到可释放，候补自动转正'],
  ['feature_busy', '同事忙闲', '预订页可看同事当天占用，选参会人时提示时间冲突'],
  ['feature_utilization', '会议室利用率', '今天页展示利用率、分时高峰与空闲房间'],
  ['feature_pomodoro', '番茄时间', '侧边栏 25 分钟专注 + 5 分钟休息计时器'],
  ['feature_search', '全局搜索', '侧边栏搜索会议 / 待办 / 会议室'],
  ['feature_celebrate', '番茄完成庆祝', '专注计时结束时飘花并播放一声轻提示，仪式感而已'],
];

const THEME_OPTIONS = [
  ['auto', '跟随系统'],
  ['light', '浅色'],
  ['dark', '深色'],
];

const PALETTE_OPTIONS = [
  ['blue', '星河蓝', '#2563eb'],
  ['green', '松石绿', '#0f766e'],
  ['purple', '紫晶', '#7c3aed'],
  ['orange', '暖橙', '#ea580c'],
  ['rose', '绯红', '#e11d48'],
];

function BackupTable({ info }) {
  if (!info) return <div className="empty" style={{ padding: '16px 0' }}>备份状态暂不可用</div>;
  const items = info.items || [];
  if (!items.length) {
    return <div className="empty" style={{ padding: '16px 0' }}>还没有备份文件，可点右上角「立即备份」生成第一份</div>;
  }
  return (
    <div className="table-wrap">
      <table className="data">
        <thead><tr><th>备份时间</th><th style={{ textAlign: 'right' }}>文件大小</th></tr></thead>
        <tbody>
          {items.map((it, i) => (
            <tr key={`${it.at}-${i}`}>
              <td>{fmtDateTime(it.at)}</td>
              <td style={{ textAlign: 'right' }}>{fmtSize(it.size)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

let savedSettings = null;

function SettingsPage() {
  const [settings, setSettings] = useState(savedSettings);
  const [backup, setBackup] = useState(null);
  const [me, setMe] = useState(null);
  const [isNarrow, setIsNarrow] = useState(() => (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches));
  const [folded, setFolded] = useState({ features: true, appearance: true, backup: true });
  const [err, setErr] = useState('');
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [defaults, setDefaults] = useState({ theme: 'auto', palette: 'blue' });
  const [prefs, setPrefs] = useState({ theme: 'auto', palette: '' });
  const [pwd, setPwd] = useState({ oldPassword: '', newPassword: '', confirmPassword: '' });
  const [pwdErr, setPwdErr] = useState('');
  const [permRoles, setPermRoles] = useState([]);

  function applyLocalTheme(theme, palette) {
    const resolved = palette || defaults.palette;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const dark = theme === 'dark' || (theme === 'auto' && mq.matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    document.documentElement.setAttribute('data-palette', resolved);
  }

  async function load() {
    try {
      const [data, backupData, meData, rolesData] = await Promise.all([
        api('/settings'),
        api('/backup').catch(() => null),
        api('/auth/me'),
        api('/roles').catch(() => null),
      ]);
      if (rolesData && Array.isArray(rolesData.items)) {
        setPermRoles(rolesData.items
          .filter((r) => Array.isArray(r.permissions) && r.permissions.includes('settings:update'))
          .map((r) => r.name));
      }
      savedSettings = data.settings;
      setSettings(data.settings);
      setBackup(backupData);
      setForm({ ...data.settings });
      setMe(meData.user);
      setDefaults({
        theme: data.settings.default_theme || meData.defaultTheme || 'auto',
        palette: data.settings.default_palette || meData.defaultPalette || 'blue',
      });
      setPrefs({
        theme: meData.user.prefTheme || 'auto',
        palette: meData.user.prefPalette || '',
      });
      setErr('');
    } catch (e) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function save(e) {
    e.preventDefault();
    setErr('');
    const body = {
      slot_minutes: Number(form.slot_minutes),
      max_duration_minutes: Number(form.max_duration_minutes),
      work_start: form.work_start,
      work_end: form.work_end,
      audit_retention_months: Number(form.audit_retention_months),
      remind_minutes: Number(form.remind_minutes),
      conflict_strategy: form.conflict_strategy,
      display_title_mode: form.display_title_mode,
    };
    try {
      const res = await api('/settings', { method: 'PUT', body });
      toast(res.message || '已保存', 'success');
      load();
    } catch (e2) {
      setErr(e2.message);
    }
  }

  async function saveFeatures(e) {
    e.preventDefault();
    setErr('');
    const body = {};
    for (const [key] of FEATURE_ITEMS) body[key] = form[key] === '1' ? '1' : '0';
    try {
      const res = await api('/settings', { method: 'PUT', body });
      setSettings(res.settings);
      setForm({ ...res.settings });
      toast(res.message || '功能开关已保存', 'success');
    } catch (e2) {
      setErr(e2.message);
    }
  }

  async function runBackup() {
    setBusy(true);
    try {
      const result = await api('/backup/run', { method: 'POST' });
      setBackup((b) => ({ ...(b || {}), lastAt: result.at, items: result.items || (b && b.items) }));
      toast(`已生成备份 ${result.file}`, 'success');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  /** 外观即时生效：先应用本地主题，再落库，失败回滚到服务端值 */
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = (e) => setIsNarrow(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  /** 窄屏把长卡默认收起，点标题右侧按钮展开，避免一屏塞满表单 */
  function foldBtn(key) {
    if (!isNarrow) return null;
    const closed = folded[key];
    return (
      <button
        className="card-fold"
        type="button"
        aria-expanded={!closed}
        onClick={() => setFolded((v) => ({ ...v, [key]: !v[key] }))}
      >
        {closed ? '展开' : '收起'}
      </button>
    );
  }

  async function applyThemePref(patch) {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    applyLocalTheme(next.theme, next.palette);
    try {
      const res = await api('/auth/prefs', { method: 'PUT', body: { theme: next.theme, palette: next.palette } });
      setMe(res.user);
    } catch (e2) {
      toast(e2.message, 'error');
    }
    if (can(me, 'settings:update')) {
      try {
        await api('/settings', {
          method: 'PUT',
          body: { default_theme: next.theme, default_palette: next.palette || (settings && settings.default_palette) || 'blue' },
        });
      } catch (err) { /* 默认值仅管理员可写，失败不打断个人外观 */ }
    }
    toast('外观已更新', 'success');
  }

  async function changePwd(e) {
    e.preventDefault();
    setPwdErr('');
    try {
      await api('/auth/password', { method: 'POST', body: pwd });
      toast('密码已修改', 'success');
      setPwd({ oldPassword: '', newPassword: '', confirmPassword: '' });
    } catch (e2) {
      setPwdErr(e2.message);
    }
  }

  if (err && !settings) return <div className="empty"><strong>加载失败</strong>{err}</div>;
  if (!settings || !form) return <div className="empty">正在加载…</div>;

  const readonly = !can(me, 'settings:update');
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>系统配置</h1>
          <p className="sub">修改后立即生效，所有变更都会写入审计日志</p>
        </div>
      </div>

      <div className="settings-grid">
        <div className="card">
          <div className="card-head"><div className="card-title">预订规则</div></div>
          <form onSubmit={save}>
            <div className="card-body">
              <div className="form-grid cols-2">
                <div className="field">
                  <label>时间槽长度</label>
                  <select className="input" disabled={readonly} value={form.slot_minutes} onChange={set('slot_minutes')}>
                    {SLOT_OPTIONS.map((v) => <option key={v} value={v}>{v} 分钟</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>单次最长时长（分钟）</label>
                  <input className="input" type="number" min={5} max={1440} step={5} disabled={readonly} value={form.max_duration_minutes} onChange={set('max_duration_minutes')} />
                </div>
                <div className="field">
                  <label>默认办公开始</label>
                  <input className="input" type="time" disabled={readonly} value={form.work_start} onChange={set('work_start')} />
                </div>
                <div className="field">
                  <label>默认办公结束</label>
                  <input className="input" type="time" disabled={readonly} value={form.work_end} onChange={set('work_end')} />
                </div>
                <div className="field">
                  <label>审计保留月数</label>
                  <input className="input" type="number" min={1} max={120} disabled={readonly} value={form.audit_retention_months} onChange={set('audit_retention_months')} />
                </div>
                <div className="field">
                  <label>会前提醒（分钟）</label>
                  <input className="input" type="number" min={1} max={120} step={5} disabled={readonly} value={form.remind_minutes} onChange={set('remind_minutes')} />
                </div>
                <div className="field">
                  <label>展示页会议主题</label>
                  <select className="input" disabled={readonly} value={form.display_title_mode} onChange={set('display_title_mode')}>
                    <option value="full">显示完整主题</option>
                    <option value="short">只显示简称（前 6 个字）</option>
                    <option value="hidden">隐藏主题</option>
                  </select>
                </div>
              </div>
              <div className="field" style={{ marginTop: 16 }}>
                <label>时间冲突策略</label>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {[['reject', '拒绝：直接提示冲突时段'], ['waitlist', '排队候补：自动转正']].map(([value, label]) => (
                    <label
                      className="check"
                      key={value}
                      style={{
                        border: `1px solid ${form.conflict_strategy === value ? '#93c5fd' : 'var(--line)'}`,
                        padding: '10px 14px',
                        borderRadius: 10,
                      }}
                    >
                      <input
                        type="radio"
                        name="strategy"
                        value={value}
                        checked={form.conflict_strategy === value}
                        disabled={readonly}
                        onChange={() => setForm({ ...form, conflict_strategy: value })}
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </div>
              <p className="hint" style={{ marginTop: 14 }}>
                时间槽决定预订颗粒度；单次最长时长需为时间槽整数倍。候补队列在已有预订取消后按创建时间自动晋升。
                展示页主题可随时切换为完整、简称或隐藏，保存后展示端 30 秒内生效。
              </p>
              <div className="form-error" style={{ marginTop: 10 }}>{err}</div>
            </div>
            <div className="modal-foot" style={{ borderRadius: '0 0 14px 14px' }}>
              <button type="submit" className="btn btn-primary" disabled={readonly}>保存配置</button>
            </div>
          </form>
        </div>

        <div className="preview-box">
          <h3>当前生效规则</h3>
          <div className="preview-line"><span>时间槽</span><strong>{settings.slot_minutes} 分钟</strong></div>
          <div className="preview-line"><span>单次最长</span><strong>{settings.max_duration_minutes} 分钟</strong></div>
          <div className="preview-line"><span>默认办公时段</span><strong>{settings.work_start}–{settings.work_end}</strong></div>
          <div className="preview-line"><span>冲突策略</span><strong>{settings.conflict_strategy === 'waitlist' ? '排队候补' : '拒绝'}</strong></div>
          <div className="preview-line">
            <span>展示页主题</span>
            <strong>{settings.display_title_mode === 'short' ? '简称' : settings.display_title_mode === 'hidden' ? '隐藏' : '完整'}</strong>
          </div>
          <div className="preview-line"><span>审计保留</span><strong>{settings.audit_retention_months} 个月</strong></div>
          <div className="preview-line"><span>会前提醒</span><strong>{settings.remind_minutes || 15} 分钟</strong></div>
          <p style={{ fontSize: 12, opacity: 0.75, lineHeight: 1.7 }}>
            需要外部系统读取审计记录时，使用 X-Audit-Token 调用 /meeting/api/open/audit。
          </p>
        </div>

        <div className={`card${isNarrow && folded.features ? ' is-collapsed' : ''}`} style={{ gridColumn: '1 / -1' }}>
          <div className="card-head">
            <div className="card-title">功能开关</div>
            <span className="hint">关掉的功能会从界面隐藏，接口也会拒绝调用</span>
            {foldBtn('features')}
          </div>
          <form onSubmit={saveFeatures}>
            <div className="card-body">
              <div className="feat-grid">
                {FEATURE_ITEMS.map(([key, label, hint]) => (
                  <label key={key} className={`feat-row${form[key] === '1' ? ' is-on' : ''}`}>
                    <input
                      type="checkbox"
                      checked={form[key] === '1'}
                      disabled={readonly}
                      onChange={(e) => setForm({ ...form, [key]: e.target.checked ? '1' : '0' })}
                    />
                    <span>
                      <strong>{label}</strong>
                      <span className="feat-hint">{hint}</span>
                    </span>
                  </label>
                ))}
              </div>
              <p className="hint" style={{ marginTop: 12 }}>
                默认全部开启。关闭后仅影响新界面与接口调用，已有数据不会删除，重新打开即可恢复。
              </p>
            </div>
            <div className="modal-foot" style={{ borderRadius: '0 0 14px 14px' }}>
              <button type="submit" className="btn btn-primary" disabled={readonly}>保存功能开关</button>
            </div>
          </form>
        </div>

<div className="card" style={{ gridColumn: '1 / -1' }}>
          <div className="card-head">
            <div className="card-title">权限设定</div>
            <span className="hint">系统配置的读写权限由角色决定，统一在「角色与权限」页维护</span>
          </div>
          <div className="card-body">
            <div className="perm-grid">
              <div className="perm-row">
                <strong>当前账号</strong>
                <span>{me ? `${me.name} · ${me.roleName || '未分配角色'}` : '—'}
                  {readonly ? ' · 只读' : ' · 可修改'}</span>
              </div>
              <div className="perm-row"><strong>settings:read</strong><span>查看本页配置与保存结果</span></div>
              <div className="perm-row"><strong>settings:update</strong><span>修改预订规则、功能开关与系统默认外观</span></div>
              <div className="perm-row">
                <strong>持有 settings:update 的角色</strong>
                <span>{permRoles.length ? permRoles.join('、') : '超级管理员'}</span>
              </div>
            </div>
            <p className="hint" style={{ marginTop: 12 }}>
              没有 settings:update 的账号进入本页只能查看，表单与保存按钮全部禁用；功能开关关闭后只影响界面与接口调用，不会删除数据。
            </p>
          </div>
          <div className="modal-foot" style={{ borderRadius: '0 0 14px 14px' }}>
            <a className="btn" href="#/roles">去角色与权限页配置</a>
          </div>
        </div>

        <div className={`card${isNarrow && folded.appearance ? ' is-collapsed' : ''}`} style={{ gridColumn: '1 / -1' }}>
          <div className="card-head">
            <div className="card-title">外观偏好</div>
            <span className="hint">点一下立即生效并保存，没有保存按钮；新成员默认沿用同一套</span>
            {foldBtn('appearance')}
          </div>
          <div className="card-body">
            <div className="appearance-block">
              <label className="field-label">主题模式</label>
              <div className="seg-row" role="radiogroup" aria-label="主题模式">
                {THEME_OPTIONS.map(([value, label]) => (
                  <label key={value} className={`seg ${prefs.theme === value ? 'active' : ''}`}>
                    <input
                      type="radio"
                      name="pref-theme"
                      value={value}
                      checked={prefs.theme === value}
                      onChange={() => applyThemePref({ theme: value })}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </div>

            <div className="appearance-block">
              <label className="field-label">品牌配色</label>
              <div className="swatch-row">
                <button
                  type="button"
                  className={`swatch ${prefs.palette === '' ? 'active' : ''}`}
                  onClick={() => applyThemePref({ palette: '' })}
                >
                  <span className="swatch-dot swatch-default" />
                  跟随系统
                </button>
                {PALETTE_OPTIONS.map(([value, label, color]) => (
                  <button
                    type="button"
                    key={value}
                    className={`swatch ${prefs.palette === value ? 'active' : ''}`}
                    onClick={() => applyThemePref({ palette: value })}
                  >
                    <span className="swatch-dot" style={{ background: color }} />
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="card" style={{ gridColumn: '1 / -1' }}>
          <div className="card-head"><div className="card-title">修改密码</div></div>
          <form onSubmit={changePwd}>
            <div className="card-body">
              <div className="form-grid cols-3">
                <div className="field">
                  <label>当前密码</label>
                  <input
                    className="input"
                    type="password"
                    autoComplete="current-password"
                    value={pwd.oldPassword}
                    onChange={(e) => setPwd({ ...pwd, oldPassword: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label>新密码（6–64 位）</label>
                  <input
                    className="input"
                    type="password"
                    autoComplete="new-password"
                    value={pwd.newPassword}
                    onChange={(e) => setPwd({ ...pwd, newPassword: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label>确认新密码</label>
                  <input
                    className="input"
                    type="password"
                    autoComplete="new-password"
                    value={pwd.confirmPassword}
                    onChange={(e) => setPwd({ ...pwd, confirmPassword: e.target.value })}
                  />
                </div>
              </div>
              <div className="form-error" style={{ marginTop: 10 }}>{pwdErr}</div>
            </div>
            <div className="modal-foot" style={{ borderRadius: '0 0 14px 14px' }}>
              <button type="submit" className="btn btn-primary">更新密码</button>
            </div>
          </form>
        </div>

        <div className={`card${isNarrow && folded.backup ? ' is-collapsed' : ''}`} style={{ gridColumn: '1 / -1' }}>
          <div className="card-head">
            <div className="card-title">数据备份</div>
            {foldBtn('backup')}
            <button className="btn btn-sm" type="button" disabled={readonly || busy} onClick={runBackup}>
              {busy ? '备份中…' : '立即备份'}
            </button>
          </div>
          <div className="card-body">
            <p className="hint">
              系统按间隔自动备份整库，备份文件保存在服务器数据目录下的 backups 里，可按份数上限自动清理旧文件。
            </p>
            <div className="form-grid cols-2" style={{ marginTop: 12 }}>
              <div className="preview-line">
                <span>自动备份</span>
                <strong>{backup ? (backup.enabled ? '已开启' : '已关闭') : '状态未知'}</strong>
              </div>
              <div className="preview-line">
                <span>备份周期</span>
                <strong>{backup ? `每 ${backup.intervalHours} 小时` : '—'}</strong>
              </div>
              <div className="preview-line">
                <span>保留份数</span>
                <strong>{backup ? `${backup.retention} 份` : '—'}</strong>
              </div>
              <div className="preview-line">
                <span>最近备份</span>
                <strong>{backup && backup.lastAt ? fmtDateTime(backup.lastAt) : '暂无'}</strong>
              </div>
            </div>
            <div style={{ marginTop: 14 }}><BackupTable info={backup} /></div>
          </div>
        </div>
      </div>
    </>
  );
}

let reactRoot = null;

export function mount(el) {
  if (reactRoot) return;
  reactRoot = createRoot(el);
  reactRoot.render(<SettingsPage />);
}

export function unmount() {
  if (!reactRoot) return;
  reactRoot.unmount();
  reactRoot = null;
}
