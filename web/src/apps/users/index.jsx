import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { toast, Modal } from '../../lib/ui.jsx';
import { can, fetchMe, fmtDateTime } from '../../lib/format.js';

const PHONE_RE = /^1[3-9]\d{9}$/;

function UserModal({ user, roles, onClose, onDone }) {
  const editing = Boolean(user);
  const value = user || { name: '', phone: '', department: '', email: '', position: '', employeeNo: '', remark: '', roleId: '', status: 'pending', openId: '' };
  const [name, setName] = useState(value.name || '');
  const [phone, setPhone] = useState(value.phone || '');
  const [password, setPassword] = useState('');
  const [dept, setDept] = useState(value.department || '');
  const [position, setPosition] = useState(value.position || '');
  const [employeeNo, setEmployeeNo] = useState(value.employeeNo || '');
  const [remark, setRemark] = useState(value.remark || '');
  const [email, setEmail] = useState(value.email || '');
  const [openId, setOpenId] = useState(value.openId || '');
  const [roleId, setRoleId] = useState(value.roleId ? String(value.roleId) : '');
  const [status, setStatus] = useState(value.status || 'pending');
  const [err, setErr] = useState('');

  async function submit(e) {
    e.preventDefault();
    setErr('');
    const body = {
      name: name.trim(),
      phone: phone.trim(),
      email: email.trim(),
      department: dept.trim(),
      position: position.trim(),
      employeeNo: employeeNo.trim(),
      remark: remark.trim(),
      roleId: roleId ? Number(roleId) : null,
      status,
    };
    if (password) body.password = password;
    if (!body.name) {
      setErr('请填写姓名');
      return;
    }
    if (!PHONE_RE.test(body.phone)) {
      setErr('请填写正确的 11 位手机号');
      return;
    }
    if (!editing && !password) {
      setErr('请设置初始登录密码（至少 6 位）');
      return;
    }
    if (password && password.length < 6) {
      setErr('密码至少 6 位');
      return;
    }
    try {
      if (editing) {
        await api(`/users/${user.id}`, { method: 'PUT', body });
      } else {
        body.openId = openId.trim();
        await api('/users', { method: 'POST', body });
      }
      toast(editing ? '已保存' : '已创建', 'success');
      onDone();
    } catch (e2) {
      setErr(e2.message);
    }
  }

  return (
    <Modal onClose={onClose}>
      <div className="modal-head">
        <div className="modal-title">{editing ? '编辑用户' : '新增用户'}</div>
        <button className="modal-close" type="button" onClick={onClose}>×</button>
      </div>
      <form onSubmit={submit}>
        <div className="modal-body">
          <div className="form-grid cols-2">
            <div className="field">
              <label>姓名 <span style={{ color: 'var(--danger)' }}>*</span></label>
              <input className="input" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="field">
              <label>登录手机号 <span style={{ color: 'var(--danger)' }}>*</span></label>
              <input className="input" type="tel" inputMode="numeric" maxLength={11} placeholder="11 位手机号" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
            <div className="field">
              <label>登录密码 {editing ? '' : <span style={{ color: 'var(--danger)' }}>*</span>}</label>
              <input className="input" type="password" autoComplete="new-password" placeholder={editing ? '留空表示不修改' : '至少 6 位'} value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <div className="field">
              <label>部门</label>
              <input className="input" value={dept} onChange={(e) => setDept(e.target.value)} />
            </div>
            <div className="field">
              <label>职位</label>
              <input className="input" maxLength={40} value={position} onChange={(e) => setPosition(e.target.value)} />
            </div>
            <div className="field">
              <label>工号</label>
              <input className="input" maxLength={40} value={employeeNo} onChange={(e) => setEmployeeNo(e.target.value)} />
            </div>
            <div className="field">
              <label>邮箱</label>
              <input className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="field">
              <label>飞书 Open ID</label>
              <input className="input" disabled={editing} placeholder="ou_xxx（用飞书登录时才需要）" value={openId} onChange={(e) => setOpenId(e.target.value)} />
            </div>
            <div className="field">
              <label>角色</label>
              <select className="input" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
                <option value="">未分配（待分配）</option>
                {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label>状态</label>
              <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="active">启用</option>
                <option value="pending">待分配</option>
                <option value="disabled">停用</option>
              </select>
            </div>
          </div>
          <div className="field" style={{ marginTop: 12 }}>
            <label>备注</label>
            <textarea className="input" maxLength={200} rows={2} value={remark} onChange={(e) => setRemark(e.target.value)} />
          </div>
          <p className="hint" style={{ marginTop: 12 }}>
            手机号就是登录账号，密码至少 6 位；分配角色后账号自动启用，停用后无法登录。
          </p>
          <div className="form-error" style={{ marginTop: 10 }}>{err}</div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>取消</button>
          <button type="submit" className="btn btn-primary">{editing ? '保存' : '创建'}</button>
        </div>
      </form>
    </Modal>
  );
}

let savedUsers = null;

function UsersPage() {
  const [items, setItems] = useState(savedUsers);
  const [roles, setRoles] = useState([]);
  const [me, setMe] = useState(null);
  const [err, setErr] = useState('');
  const [keyword, setKeyword] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [editing, setEditing] = useState(null);
  const [pendingDel, setPendingDel] = useState(null);

  async function load() {
    try {
      const data = await api('/users');
      savedUsers = data.items;
      setItems(data.items);
      setRoles(data.roles || []);
      setErr('');
    } catch (e) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    fetchMe().then(setMe);
    load();
  }, []);

  async function doDelete() {
    try {
      await api(`/users/${pendingDel.id}`, { method: 'DELETE' });
      toast('已删除', 'success');
      setPendingDel(null);
      load();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  if (err) return <div className="empty"><strong>加载失败</strong>{err}</div>;
  if (!items) return <div className="empty">正在加载…</div>;

  const kw = keyword.trim().toLowerCase();
  const filtered = items.filter((u) => {
    if (kw && !(`${u.name || ''}${u.phone || ''}${u.department || ''}${u.position || ''}${u.employeeNo || ''}`.toLowerCase().includes(kw))) return false;
    if (roleFilter === '__none__' && u.roleId) return false;
    if (roleFilter && roleFilter !== '__none__' && String(u.roleId) !== roleFilter) return false;
    if (statusFilter && u.status !== statusFilter) return false;
    return true;
  });

  const counts = {
    all: items.length,
    active: items.filter((u) => u.status === 'active').length,
    pending: items.filter((u) => u.status === 'pending' || !u.roleId).length,
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>用户与角色</h1>
          <p className="sub">手机号登录，账号在此开通并分配角色；停用后立即失效</p>
        </div>
        {can(me, 'user:create') ? (
          <button className="btn btn-primary" type="button" onClick={() => setEditing({})}>+ 新增用户</button>
        ) : null}
      </div>

      <div className="card">
        <div className="card-head">
          <div className="card-title">全部用户</div>
          <div className="badge badge-gray">共 {counts.all} 人 · 启用 {counts.active} · 待分配 {counts.pending}</div>
        </div>
        <div className="card-body">
          <div className="filter-bar filter-users">
            <div className="field grow">
              <label>搜索</label>
              <div className="input-wrap">
                <input className="input" placeholder="姓名 / 手机号 / 部门" value={keyword} onChange={(e) => setKeyword(e.target.value)} />
                {keyword ? (
                  <button className="input-clear" type="button" aria-label="清除搜索" onClick={() => setKeyword('')}>×</button>
                ) : null}
              </div>
            </div>
            <div className="field">
              <label>角色</label>
              <select className="input" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
                <option value="">全部角色</option>
                <option value="__none__">未分配</option>
                {roles.map((r) => <option key={r.id} value={String(r.id)}>{r.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label>状态</label>
              <select className="input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">全部状态</option>
                <option value="active">启用</option>
                <option value="pending">待分配</option>
                <option value="disabled">停用</option>
              </select>
            </div>
            <div className="field actions">
              <button className="btn btn-sm btn-ghost" type="button" onClick={() => { setKeyword(''); setRoleFilter(''); setStatusFilter(''); }}>重置筛选</button>
            </div>
          </div>
        </div>
        <div className="table-wrap" role="region" aria-label="用户列表" tabIndex={0}>
          <table className="data">
            <thead>
              <tr>
                <th>用户</th>
                <th style={{ width: 150 }}>登录手机号</th>
                <th style={{ width: 140 }}>角色</th>
                <th style={{ width: 96 }}>状态</th>
                <th style={{ width: 170 }}>最近登录</th>
                <th className="actions" style={{ width: 150 }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length ? filtered.map((u) => (
                <tr key={u.id}>
                  <td data-label="用户">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div className="avatar" style={{ width: 30, height: 30, fontSize: 12 }}>{(u.name || '?').slice(0, 1)}</div>
                      <div>
                        <div className="cell-title">{u.name}</div>
                        <div className="cell-sub">{[u.department, u.position].filter(Boolean).join(' · ') || '—'}{u.employeeNo ? ` · 工号 ${u.employeeNo}` : ''}</div>
                      </div>
                    </div>
                  </td>
                  <td data-label="手机号"><span className="cell-sub" style={{ fontFamily: 'monospace' }}>{u.phone || '—'}</span></td>
                  <td data-label="角色">{u.roleName
                    ? <span className="badge badge-teal">{u.roleName}</span>
                    : <span className="badge badge-amber">未分配</span>}</td>
                  <td data-label="状态">{u.status === 'active'
                    ? <span className="badge badge-green">启用</span>
                    : u.status === 'pending'
                      ? <span className="badge badge-amber">待分配</span>
                      : <span className="badge badge-gray">停用</span>}</td>
                  <td className="cell-sub" data-label="最近登录">{u.lastLoginAt ? fmtDateTime(u.lastLoginAt) : '从未登录'}</td>
                  <td className="actions" data-label="">
                    <div className="row-actions">
                      <button className="btn btn-sm" type="button" onClick={() => setEditing({ user: u })}>编辑</button>
                      <button className="btn btn-sm btn-danger" type="button" onClick={() => setPendingDel(u)}>删除</button>
                    </div>
                  </td>
                </tr>
              )) : (
                <tr><td colSpan={6} data-label="">
                  <div className="empty">
                    <strong>没有匹配的用户</strong>
                    <span>调整搜索或筛选条件后重试</span>
                    <div className="empty-actions">
                      <button className="btn btn-sm" type="button" onClick={() => { setKeyword(''); setRoleFilter(''); setStatusFilter(''); }}>清除筛选</button>
                    </div>
                  </div>
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editing ? (
        <UserModal
          user={editing.user || null}
          roles={roles}
          onClose={() => setEditing(null)}
          onDone={() => { setEditing(null); load(); }}
        />
      ) : null}

      {pendingDel ? (
        <Modal onClose={() => setPendingDel(null)}>
          <div className="modal-head">
            <div className="modal-title">删除用户</div>
            <button className="modal-close" type="button" onClick={() => setPendingDel(null)}>×</button>
          </div>
          <div className="modal-body">
            <p style={{ margin: 0 }}>确认删除「{pendingDel.name}」吗？若存在历史预订将无法删除，建议改为停用。</p>
          </div>
          <div className="modal-foot">
            <button className="btn" type="button" onClick={() => setPendingDel(null)}>取消</button>
            <button className="btn btn-danger" type="button" onClick={doDelete}>删除</button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

let reactRoot = null;

export function mount(el) {
  if (reactRoot) return;
  reactRoot = createRoot(el);
  reactRoot.render(<UsersPage />);
}

export function unmount() {
  if (!reactRoot) return;
  reactRoot.unmount();
  reactRoot = null;
}
