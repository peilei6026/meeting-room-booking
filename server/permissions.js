'use strict';

const { db } = require('./db');
const { ApiError } = require('./errors');

const PERMISSION_GROUPS = [
  {
    module: 'room',
    label: '会议室',
    items: [
      { key: 'room:create', label: '新增会议室' },
      { key: 'room:read', label: '查看会议室' },
      { key: 'room:update', label: '编辑会议室' },
      { key: 'room:delete', label: '删除会议室' },
    ],
  },
  {
    module: 'reservation',
    label: '预订',
    items: [
      { key: 'reservation:create', label: '创建预订（含本人）' },
      { key: 'reservation:read', label: '查看全部预订' },
      { key: 'reservation:update', label: '修改他人预订' },
      { key: 'reservation:delete', label: '取消他人预订' },
    ],
  },
  {
    module: 'user',
    label: '用户管理',
    items: [
      { key: 'user:create', label: '新增用户' },
      { key: 'user:read', label: '查看用户' },
      { key: 'user:update', label: '编辑用户/分配角色' },
      { key: 'user:delete', label: '删除用户' },
    ],
  },
  {
    module: 'role',
    label: '角色管理',
    items: [
      { key: 'role:create', label: '新增角色' },
      { key: 'role:read', label: '查看角色' },
      { key: 'role:update', label: '编辑角色权限' },
      { key: 'role:delete', label: '删除角色' },
    ],
  },
  {
    module: 'audit',
    label: '审计',
    items: [
      { key: 'audit:read', label: '查询审计日志' },
      { key: 'audit:export', label: '导出审计 CSV（默认仅超级管理员）' },
    ],
  },
  {
    module: 'settings',
    label: '系统设置',
    items: [
      { key: 'settings:read', label: '查看系统设置' },
      { key: 'settings:update', label: '修改系统设置' },
    ],
  },
  {
    module: 'display',
    label: '展示端',
    items: [{ key: 'display:view', label: '访问公共展示页' }],
  },
];

const ALL_PERMISSION_KEYS = PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => i.key));
const PERMISSION_LABELS = Object.fromEntries(
  PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => [i.key, `${g.label}·${i.label}`])),
);

const selectPermissions = db.prepare(
  'SELECT permission FROM role_permissions WHERE role_id = ?',
);

function buildUserPermissions(user) {
  const set = new Set();
  if (!user || !user.role_id) return set;
  if (user.role_code === 'super_admin') {
    ALL_PERMISSION_KEYS.forEach((key) => set.add(key));
    return set;
  }
  for (const row of selectPermissions.all(user.role_id)) {
    if (row.permission === '*') {
      ALL_PERMISSION_KEYS.forEach((key) => set.add(key));
    } else if (ALL_PERMISSION_KEYS.includes(row.permission)) {
      set.add(row.permission);
    }
  }
  return set;
}

function rolePermissionList(roleId) {
  return selectPermissions.all(roleId).map((r) => r.permission);
}

function requireAuth(req, res, next) {
  if (!req.user) return next(new ApiError(401, 'UNAUTHORIZED', '请先登录'));
  return next();
}

function requireActive(req, res, next) {
  if (!req.user) return next(new ApiError(401, 'UNAUTHORIZED', '请先登录'));
  if (req.user.status === 'disabled') {
    return next(new ApiError(403, 'ACCOUNT_DISABLED', '账号已被停用，请联系管理员'));
  }
  if (req.user.status !== 'active') {
    return next(new ApiError(403, 'PENDING_ROLE', '账号待管理员分配角色'));
  }
  return next();
}

function requirePermission(key) {
  return (req, res, next) => {
    if (!req.user) return next(new ApiError(401, 'UNAUTHORIZED', '请先登录'));
    if (req.user.status !== 'active') {
      return next(new ApiError(403, 'PENDING_ROLE', '账号待管理员分配角色'));
    }
    if (!req.user.permissions.has(key)) {
      return next(new ApiError(403, 'FORBIDDEN', `缺少权限：${PERMISSION_LABELS[key] || key}`));
    }
    return next();
  };
}

function hasPermission(req, key) {
  return Boolean(req.user && req.user.permissions.has(key));
}

module.exports = {
  PERMISSION_GROUPS,
  ALL_PERMISSION_KEYS,
  PERMISSION_LABELS,
  buildUserPermissions,
  rolePermissionList,
  requireAuth,
  requireActive,
  requirePermission,
  hasPermission,
};
