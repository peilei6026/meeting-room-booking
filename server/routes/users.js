'use strict';

const express = require('express');
const { db } = require('../db');
const { requirePermission } = require('../permissions');
const { badRequest, notFound, conflict } = require('../errors');
const { audit, auditFailure } = require('../audit');

const router = express.Router();

function serializeUser(row) {
  return {
    id: row.id,
    name: row.name,
    openId: row.open_id || '',
    email: row.email || '',
    department: row.department || '',
    avatar: row.avatar_url || '',
    roleId: row.role_id || null,
    roleName: row.role_name || '',
    roleCode: row.role_code || '',
    status: row.status,
    activeReservations: row.active_reservations || 0,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at || null,
  };
}

function loadUser(id) {
  return db.prepare(`
    SELECT u.*, r.name AS role_name, r.code AS role_code
    FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.id = ?
  `).get(id);
}

function assertRole(roleId) {
  if (!roleId) return null;
  const role = db.prepare('SELECT * FROM roles WHERE id = ?').get(Number(roleId));
  if (!role) throw badRequest('角色不存在');
  return role.id;
}

router.get('/', requirePermission('user:read'), (req, res) => {
  const rows = db.prepare(`
    SELECT u.*, r.name AS role_name, r.code AS role_code,
      (SELECT COUNT(*) FROM reservations x WHERE x.user_id = u.id AND x.status <> 'cancelled') AS active_reservations
    FROM users u LEFT JOIN roles r ON r.id = u.role_id
    ORDER BY u.created_at DESC, u.id DESC
  `).all();
  const roles = db.prepare('SELECT id, name, code FROM roles ORDER BY id').all();
  res.json({ items: rows.map(serializeUser), roles });
});

router.post('/', requirePermission('user:create'), (req, res, next) => {
  const meta = { module: 'user', action: 'create', targetType: 'user' };
  try {
    const body = req.body || {};
    const name = String(body.name || '').trim();
    if (!name) throw badRequest('请填写用户姓名');
    const openId = String(body.openId || '').trim();
    if (openId) {
      const exists = db.prepare('SELECT id FROM users WHERE open_id = ?').get(openId);
      if (exists) throw conflict('该飞书 open_id 已存在');
    }
    const roleId = assertRole(body.roleId);
    const status = body.status === 'disabled' ? 'disabled' : (roleId ? 'active' : 'pending');
    const now = Date.now();
    const info = db.prepare(`
      INSERT INTO users (open_id, name, avatar_url, email, department, role_id, status, created_at)
      VALUES (?, ?, '', ?, ?, ?, ?, ?)
    `).run(
      openId || null,
      name.slice(0, 40),
      String(body.email || '').slice(0, 100),
      String(body.department || '').slice(0, 60),
      roleId,
      status,
      now,
    );
    const user = serializeUser(loadUser(info.lastInsertRowid));
    meta.targetId = user.id;
    meta.targetLabel = user.name;
    audit(req, { ...meta, after: user });
    res.status(201).json({ user });
  } catch (err) {
    auditFailure(req, meta, err);
    next(err);
  }
});

router.put('/:id', requirePermission('user:update'), (req, res, next) => {
  const meta = { module: 'user', action: 'update', targetType: 'user' };
  try {
    const id = Number(req.params.id);
    const existing = loadUser(id);
    if (!existing) throw notFound('用户不存在');
    meta.targetId = id;
    meta.targetLabel = existing.name;
    const before = serializeUser(existing);

    const body = req.body || {};
    const name = body.name === undefined ? existing.name : String(body.name).trim();
    if (!name) throw badRequest('用户姓名不能为空');
    const roleId = body.roleId === undefined ? existing.role_id : assertRole(body.roleId);
    let status = body.status === undefined ? existing.status : String(body.status);
    if (!['pending', 'active', 'disabled'].includes(status)) throw badRequest('用户状态不正确');
    if (id === req.user.id && status === 'disabled') throw badRequest('不能停用自己的账号');
    if (roleId && status === 'pending') status = 'active';
    if (!roleId && status === 'active') status = 'pending';

    db.prepare(`
      UPDATE users SET name = ?, email = ?, department = ?, role_id = ?, status = ? WHERE id = ?
    `).run(
      name.slice(0, 40),
      body.email === undefined ? existing.email : String(body.email).slice(0, 100),
      body.department === undefined ? existing.department : String(body.department).slice(0, 60),
      roleId,
      status,
      id,
    );
    const user = serializeUser(loadUser(id));
    audit(req, {
      ...meta,
      before: { name: before.name, roleName: before.roleName, status: before.status },
      after: { name: user.name, roleName: user.roleName, status: user.status },
    });
    res.json({ user });
  } catch (err) {
    auditFailure(req, meta, err);
    next(err);
  }
});

router.delete('/:id', requirePermission('user:delete'), (req, res, next) => {
  const meta = { module: 'user', action: 'delete', targetType: 'user' };
  try {
    const id = Number(req.params.id);
    if (id === req.user.id) throw badRequest('不能删除自己的账号');
    const existing = loadUser(id);
    if (!existing) throw notFound('用户不存在');
    meta.targetId = id;
    meta.targetLabel = existing.name;
    const count = db.prepare('SELECT COUNT(*) AS c FROM reservations WHERE user_id = ?').get(id).c;
    if (count > 0) throw conflict('该用户存在历史预订记录，无法删除，请改为停用');
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    audit(req, { ...meta, before: serializeUser(existing) });
    res.json({ ok: true });
  } catch (err) {
    auditFailure(req, meta, err);
    next(err);
  }
});

module.exports = router;
