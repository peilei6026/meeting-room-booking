'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const config = require('./config');

fs.mkdirSync(config.dataDir, { recursive: true });
const dbFile = path.join(config.dataDir, 'meeting.db');
const db = new Database(dbFile);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

const AUDIT_COLUMNS = `
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  actor_name TEXT NOT NULL DEFAULT '',
  actor_open_id TEXT NOT NULL DEFAULT '',
  actor_role TEXT NOT NULL DEFAULT '',
  module TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  target_label TEXT NOT NULL DEFAULT '',
  before_json TEXT,
  after_json TEXT,
  ip TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'web',
  result TEXT NOT NULL DEFAULT 'success',
  error TEXT NOT NULL DEFAULT ''
`;

db.exec(`
CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_builtin INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  PRIMARY KEY (role_id, permission)
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  open_id TEXT UNIQUE,
  name TEXT NOT NULL,
  avatar_url TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  role_id INTEGER REFERENCES roles(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  last_login_at INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ip TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  capacity INTEGER NOT NULL DEFAULT 0,
  equipment TEXT NOT NULL DEFAULT '[]',
  open_start TEXT NOT NULL DEFAULT '08:00',
  open_end TEXT NOT NULL DEFAULT '20:00',
  status TEXT NOT NULL DEFAULT 'active',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  attendees INTEGER NOT NULL DEFAULT 0,
  start_at INTEGER NOT NULL,
  end_at INTEGER NOT NULL,
  status TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  cancelled_at INTEGER,
  cancelled_by INTEGER,
  cancel_reason TEXT NOT NULL DEFAULT '',
  promoted_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_reservations_room_time
  ON reservations(room_id, status, start_at, end_at);
CREATE INDEX IF NOT EXISTS idx_reservations_user ON reservations(user_id, start_at);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (${AUDIT_COLUMNS});
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_logs(at);
CREATE INDEX IF NOT EXISTS idx_audit_module ON audit_logs(module, action);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_logs(actor_open_id);

CREATE TABLE IF NOT EXISTS audit_logs_archive (${AUDIT_COLUMNS});
CREATE INDEX IF NOT EXISTS idx_audit_archive_at ON audit_logs_archive(at);

CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  next_path TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS app_migrations (
  id TEXT PRIMARY KEY,
  applied_at INTEGER NOT NULL
);
`);

const DEFAULT_SETTINGS = {
  slot_minutes: '30',
  max_duration_minutes: '180',
  conflict_strategy: 'reject',
  work_start: '08:00',
  work_end: '20:00',
  audit_retention_months: '12',
  display_title_mode: 'full',
};

const BUILTIN_ROLES = [
  {
    code: 'super_admin',
    name: '超级管理员',
    description: '拥有全部权限，可管理用户、角色与系统配置',
    permissions: ['*'],
  },
  {
    code: 'room_admin',
    name: '会议室管理员',
    description: '管理全公司会议室与预订，可查看审计（不可导出），无用户与系统设置权限',
    permissions: [
      'room:create', 'room:read', 'room:update', 'room:delete',
      'reservation:create', 'reservation:read', 'reservation:update', 'reservation:delete',
      'audit:read',
    ],
  },
  {
    code: 'employee',
    name: '普通员工',
    description: '仅可创建、查看、修改、取消自己的预订',
    permissions: ['reservation:create'],
  },
  {
    code: 'display',
    name: '展示端',
    description: '公共展示页为免登录只读，本角色仅用于标识',
    permissions: ['display:view'],
  },
];

const seed = db.transaction(() => {
  const now = Date.now();
  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)',
  );
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) insertSetting.run(key, value, now);

  const findRole = db.prepare('SELECT id FROM roles WHERE code = ?');
  const insertRole = db.prepare(
    'INSERT INTO roles (code, name, description, is_builtin, created_at) VALUES (?, ?, ?, 1, ?)',
  );
  const insertPerm = db.prepare(
    'INSERT OR IGNORE INTO role_permissions (role_id, permission) VALUES (?, ?)',
  );
  for (const role of BUILTIN_ROLES) {
    let row = findRole.get(role.code);
    if (!row) {
      const info = insertRole.run(role.code, role.name, role.description, now);
      row = { id: info.lastInsertRowid };
      for (const p of role.permissions) insertPerm.run(row.id, p);
    }
  }
});

seed();

function runMigration(id, fn) {
  if (db.prepare('SELECT id FROM app_migrations WHERE id = ?').get(id)) return;
  const apply = db.transaction(() => {
    fn();
    db.prepare('INSERT INTO app_migrations (id, applied_at) VALUES (?, ?)').run(id, Date.now());
  });
  apply();
}

// 2026-12 决策：CSV 导出仅超级管理员，会议室管理员仅可查看审计
runMigration('2026-12-audit-export-super-admin-only', () => {
  db.prepare(`
    DELETE FROM role_permissions
    WHERE permission = 'audit:export'
      AND role_id IN (SELECT id FROM roles WHERE code = 'room_admin')
  `).run();
});

function getSetting(key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  db.prepare(`
    INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, String(value), Date.now());
}

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const out = {};
  for (const row of rows) out[row.key] = row.value;
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    if (!(key in out)) out[key] = value;
  }
  return out;
}

/** 本地开发：无飞书凭证时播种演示账号与会议室 */
function seedDevData() {
  if (!config.devLogin) return;
  const userCount = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  if (userCount === 0) {
    const roleId = (code) => db.prepare('SELECT id FROM roles WHERE code = ?').get(code).id;
    const now = Date.now();
    const insertUser = db.prepare(`
      INSERT INTO users (open_id, name, avatar_url, email, department, role_id, status, created_at)
      VALUES (?, ?, '', ?, ?, ?, ?, ?)
    `);
    insertUser.run('dev_super', '张超管', 'zhang@example.com', '信息技术部', roleId('super_admin'), 'active', now);
    insertUser.run('dev_room', '李会务', 'li@example.com', '行政部', roleId('room_admin'), 'active', now);
    insertUser.run('dev_emp', '王小明', 'wang@example.com', '产品部', roleId('employee'), 'active', now);
    insertUser.run('dev_new', '赵新人', 'zhao@example.com', '市场部', null, 'pending', now);
  }

  const roomCount = db.prepare('SELECT COUNT(*) AS c FROM rooms').get().c;
  if (roomCount === 0) {
    const now = Date.now();
    const insertRoom = db.prepare(`
      INSERT INTO rooms (name, location, capacity, equipment, open_start, open_end, status, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
    `);
    insertRoom.run('星辰会议室', '3F-301', 12, JSON.stringify(['投影', '视频会议', '白板']), '08:00', '20:00', 1, now, now);
    insertRoom.run('云杉会议室', '3F-305', 8, JSON.stringify(['电视', '白板']), '08:00', '20:00', 2, now, now);
    insertRoom.run('远山洽谈室', '5F-502', 6, JSON.stringify(['投影']), '09:00', '18:00', 3, now, now);
    insertRoom.run('多功能厅', '1F-101', 30, JSON.stringify(['投影', '音响', '视频会议']), '08:00', '21:00', 4, now, now);
  }
}

seedDevData();

module.exports = { db, dbFile, getSetting, setSetting, getSettings, DEFAULT_SETTINGS, BUILTIN_ROLES };
