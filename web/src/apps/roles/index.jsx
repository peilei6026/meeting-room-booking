import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { toast, Modal } from '../../lib/ui.jsx';
import { can, fetchMe } from '../../lib/format.js';

function RoleModal({ role, groups, onClose, onDone }) {
  const editing = Boolean(role);
  const [name, setName] = useState(role ? role.name : '');
  const [code, setCode] = useState(role ? role.code : '');
  const [desc, setDesc] = useState(role ? role.description : '');
  const [selected, setSelected] = useState(new Set(role ? role.permissions : []));
  const [err, setErr] = useState('');

  function toggle(key) {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSelected(next);
  }

  function toggleGroup(group, on) {
    const next = new Set(selected);
    group.items.forEach((i) => { if (on) next.add(i.key); else next.delete(i.key); });
    setSelected(next);
  }

  async function submit(e) {
    e.preventDefault();
    setErr('');
    const body = {
      name: name.trim(),
      description: desc.trim(),
      permissions: Array.from(selected),
    };
    if (!body.name) {
      setErr('请填写角色名称');
      return;
    }
    try {
      if (editing) {
        await api(`/roles/${role.id}`, { method: 'PUT', body });
      } else {
        body.code = code.trim();
        await api('/roles', { method: 'POST', body });
      }
      toast(editing ? '已保存' : '已创建', 'success');
      onDone();
    } catch (e2) {
      setErr(e2.message);
    }
  }

  return (
    <Modal onClose={onClose} wide>
      <div className="modal-head">
        <div className="modal-title">{editing ? '编辑角色权限' : '新增角色'}</div>
        <button className="modal-close" type="button" onClick={onClose}>×</button>
      </div>
      <form onSubmit={submit}>
        <div className="modal-body">
          <div className="form-grid cols-2">
            <div className="field">
              <label>角色名称 <span style={{ color: 'var(--danger)' }}>*</span></label>
              <input className="input" maxLength={40} placeholder="如：行政管理员" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="field">
              <label>角色标识</label>
              <input className="input" maxLength={32} disabled={editing} placeholder="如：admin_assistant" value={code} onChange={(e) => setCode(e.target.value)} />
            </div>
          </div>
          <div className="field" style={{ marginTop: 14 }}>
            <label>描述</label>
            <input className="input" maxLength={200} value={desc} onChange={(e) => setDesc(e.target.value)} />
          </div>
          <div style={{ marginTop: 16 }}>
            <div className="dev-title">权限点</div>
            <div className="perm-groups">
              {groups.map((g) => {
                const all = g.items.every((i) => selected.has(i.key));
                return (
                  <div className="perm-group" key={g.module}>
                    <div className="perm-group-head">
                      <span>{g.label}</span>
                      <label className="check" style={{ fontWeight: 400 }}>
                        <input type="checkbox" checked={all} onChange={(e) => toggleGroup(g, e.target.checked)} /> 全选
                      </label>
                    </div>
                    <div className="perm-items">
                      {g.items.map((item) => (
                        <label className="check" key={item.key}>
                          <input type="checkbox" checked={selected.has(item.key)} onChange={() => toggle(item.key)} />
                          {item.label}
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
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

let savedRoles = null;
let savedGroups = null;

function RolesPage() {
  const [roles, setRoles] = useState(savedRoles);
  const [groups, setGroups] = useState(savedGroups || []);
  const [me, setMe] = useState(null);
  const [err, setErr] = useState('');
  const [editing, setEditing] = useState(null);
  const [pendingDel, setPendingDel] = useState(null);

  async function load() {
    try {
      const [roleData, permData] = await Promise.all([
        api('/roles'),
        savedGroups ? Promise.resolve({ groups: savedGroups }) : api('/roles/permissions'),
      ]);
      savedRoles = roleData.items;
      savedGroups = permData.groups;
      setRoles(roleData.items);
      setGroups(permData.groups);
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
      await api(`/roles/${pendingDel.id}`, { method: 'DELETE' });
      toast('已删除', 'success');
      setPendingDel(null);
      load();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  if (err) return <div className="empty"><strong>加载失败</strong>{err}</div>;
  if (!roles) return <div className="empty">正在加载…</div>;

  const permLabel = {};
  groups.forEach((g) => g.items.forEach((i) => { permLabel[i.key] = `${g.label}·${i.label}`; }));
  const totalPerms = groups.reduce((n, g) => n + g.items.length, 0);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>角色与权限</h1>
          <p className="sub">角色由权限点组合而成，权限点细化到模块的增删改查</p>
        </div>
        {can(me, 'role:create') ? (
          <button className="btn btn-primary" type="button" onClick={() => setEditing({})}>+ 新增角色</button>
        ) : null}
      </div>

      <div className="legend">
        <span>共 <b>{roles.length}</b> 个角色</span>
        <span><b>{totalPerms}</b> 个权限点</span>
        <span>内置角色不可删除，超级管理员拥有全部权限</span>
      </div>

      <div className="role-grid">
        {roles.map((role) => (
          <div className="card role-card" key={role.id}>
            <div className="role-top">
              <div>
                <div className="role-name">{role.name}</div>
                <div className="role-code">{role.code}</div>
              </div>
              <div>
                {role.isBuiltin
                  ? <span className="badge badge-gray">内置</span>
                  : <span className="badge badge-blue">自定义</span>}
              </div>
            </div>
            <div className="role-desc">{role.description || '暂无描述'}</div>
            <div className="role-perms">
              {role.permissions.includes('*')
                ? <span className="badge badge-teal">全部权限</span>
                : (role.permissions.length
                  ? (
                    <>
                      {role.permissions.slice(0, 5).map((p) => <span className="tag" key={p}>{permLabel[p] || p}</span>)}
                      {role.permissions.length > 5 ? <span className="tag">+{role.permissions.length - 5}</span> : null}
                    </>
                  )
                  : <span className="badge badge-amber">未配置权限</span>)}
            </div>
            <div className="role-foot">
              <span className="cell-sub">{role.userCount} 位用户</span>
              <div className="row-actions">
                {role.code === 'super_admin'
                  ? null
                  : <button className="btn btn-sm" type="button" onClick={() => setEditing({ role })}>编辑权限</button>}
                {role.isBuiltin
                  ? null
                  : <button className="btn btn-sm btn-danger" type="button" onClick={() => setPendingDel(role)}>删除</button>}
              </div>
            </div>
          </div>
        ))}
      </div>

      {editing ? (
        <RoleModal
          role={editing.role || null}
          groups={groups}
          onClose={() => setEditing(null)}
          onDone={() => { setEditing(null); load(); }}
        />
      ) : null}

      {pendingDel ? (
        <Modal onClose={() => setPendingDel(null)}>
          <div className="modal-head">
            <div className="modal-title">删除角色</div>
            <button className="modal-close" type="button" onClick={() => setPendingDel(null)}>×</button>
          </div>
          <div className="modal-body">
            <p style={{ margin: 0 }}>确认删除角色「{pendingDel.name}」吗？</p>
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
  reactRoot.render(<RolesPage />);
}

export function unmount() {
  if (!reactRoot) return;
  reactRoot.unmount();
  reactRoot = null;
}
