'use strict';

const express = require('express');
const { db } = require('../db');
const {
  requirePermission, PERMISSION_GROUPS, ALL_PERMISSION_KEYS,
} = require('../permissions');
const { badRequest, notFound, conflict, forbidden } = require('../errors');
const { audit, auditFailure } = require('../audit');

const router = express.Router();

function serializeRole(row) {
  const permissions = db.prepare('SELECT permission FROM role_permissions WHERE role_id = ?')
    .all(row.id).map((r) => r.permission);
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description || '',
    isBuiltin: Boolean(row.is_builtin),
    permissions,
    userCount: row.user_count || 0,
    createdAt: row.created_at,
  };
}

function loadRole(id) {
  return db.prepare(`
    SELECT r.*, (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id) AS user_count
    FROM roles r WHERE r.id = ?
  `).get(id);
}

function normalizePermissions(input) {
  if (!Array.isArray(input)) return [];
  const set = new Set();
  for (const item of input) {
    if (ALL_PERMISSION_KEYS.includes(item)) set.add(item);
  }
  return Array.from(set);
}

function replacePermissions(roleId, permissions) {
  const del = db.prepare('DELETE FROM role_permissions WHERE role_id = ?');
  const ins = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission) VALUES (?, ?)');
  del.run(roleId);
  for (const p of permissions) ins.run(roleId, p);
}

router.get('/permissions', requirePermission('role:read'), (req, res) => {
  res.json({ groups: PERMISSION_GROUPS });
});

router.get('/', requirePermission('role:read'), (req, res) => {
  const rows = db.prepare(`
    SELECT r.*, (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id) AS user_count
    FROM roles r ORDER BY r.id
  `).all();
  res.json({ items: rows.map(serializeRole) });
});

router.post('/', requirePermission('role:create'), (req, res, next) => {
  const meta = { module: 'role', action: 'create', targetType: 'role' };
  try {
    const body = req.body || {};
    const code = String(body.code || '').trim();
    const name = String(body.name || '').trim();
    if (!/^[a-z][a-z0-9_]{1,31}$/.test(code)) {
      throw badRequest('角色标识需为 2–32 位小写字母、数字或下划线，且以字母开头');
    }
    if (!name) throw badRequest('请填写角色名称');
    if (db.prepare('SELECT id FROM roles WHERE code = ?').get(code)) throw conflict('角色标识已存在');

    const permissions = normalizePermissions(body.permissions);
    const run = db.transaction(() => {
      const info = db.prepare(`
        INSERT INTO roles (code, name, description, is_builtin, created_at) VALUES (?, ?, ?, 0, ?)
      `).run(code, name.slice(0, 40), String(body.description || '').slice(0, 200), Date.now());
      replacePermissions(info.lastInsertRowid, permissions);
      return info.lastInsertRowid;
    });
    const role = serializeRole(loadRole(run()));
    meta.targetId = role.id;
    meta.targetLabel = role.name;
    audit(req, { ...meta, after: role });
    res.status(201).json({ role });
  } catch (err) {
    auditFailure(req, meta, err);
    next(err);
  }
});

router.put('/:id', requirePermission('role:update'), (req, res, next) => {
  const meta = { module: 'role', action: 'update', targetType: 'role' };
  try {
    const id = Number(req.params.id);
    const existing = loadRole(id);
    if (!existing) throw notFound('角色不存在');
    if (existing.code === 'super_admin') throw forbidden('超级管理员角色不可修改');
    meta.targetId = id;
    meta.targetLabel = existing.name;
    const before = serializeRole(existing);

    const body = req.body || {};
    const name = body.name === undefined ? existing.name : String(body.name).trim();
    if (!name) throw badRequest('角色名称不能为空');
    const permissions = body.permissions === undefined
      ? before.permissions
      : normalizePermissions(body.permissions);

    const run = db.transaction(() => {
      db.prepare('UPDATE roles SET name = ?, description = ? WHERE id = ?').run(
        name.slice(0, 40),
        body.description === undefined ? existing.description : String(body.description).slice(0, 200),
        id,
      );
      replacePermissions(id, permissions);
    });
    run();
    const role = serializeRole(loadRole(id));
    audit(req, {
      ...meta,
      before: { name: before.name, permissions: before.permissions },
      after: { name: role.name, permissions: role.permissions },
    });
    res.json({ role });
  } catch (err) {
    auditFailure(req, meta, err);
    next(err);
  }
});

router.delete('/:id', requirePermission('role:delete'), (req, res, next) => {
  const meta = { module: 'role', action: 'delete', targetType: 'role' };
  try {
    const id = Number(req.params.id);
    const existing = loadRole(id);
    if (!existing) throw notFound('角色不存在');
    if (existing.is_builtin) throw forbidden('内置角色不可删除');
    if (existing.user_count > 0) throw conflict('该角色仍有用户使用，无法删除');
    meta.targetId = id;
    meta.targetLabel = existing.name;
    db.prepare('DELETE FROM roles WHERE id = ?').run(id);
    audit(req, { ...meta, before: serializeRole(existing) });
    res.json({ ok: true });
  } catch (err) {
    auditFailure(req, meta, err);
    next(err);
  }
});

module.exports = router;
