'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const config = require('./config');
const { hashPassword } = require('./password');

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
  phone TEXT,
  password_hash TEXT,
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

CREATE TABLE IF NOT EXISTS reservation_invitees (
  reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (reservation_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_invitees_user ON reservation_invitees(user_id);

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

CREATE TABLE IF NOT EXISTS quadrant_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  quadrant INTEGER NOT NULL DEFAULT 1,
  done INTEGER NOT NULL DEFAULT 0,
  progress INTEGER NOT NULL DEFAULT 0,
  due_at INTEGER,
  sort_order REAL NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_quadrant_user ON quadrant_tasks(user_id, quadrant, sort_order);

CREATE TABLE IF NOT EXISTS meeting_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  attendees INTEGER NOT NULL DEFAULT 0,
  weekday INTEGER NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_template_user ON meeting_templates(user_id, weekday);

CREATE TABLE IF NOT EXISTS day_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_date TEXT NOT NULL,
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  done INTEGER NOT NULL DEFAULT 0,
  sort_order REAL NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_day_tasks_user_date ON day_tasks(user_id, task_date, sort_order);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'info',
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  ref_type TEXT NOT NULL DEFAULT '',
  ref_id INTEGER,
  read_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at, created_at);

CREATE TABLE IF NOT EXISTS pomodoro_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_date TEXT NOT NULL,
  minutes INTEGER NOT NULL DEFAULT 25,
  ended_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pomodoro_user_date ON pomodoro_sessions(user_id, session_date);

-- 每日小习惯打卡（喝水 / 起身 / 复盘）
CREATE TABLE IF NOT EXISTS habit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  habit_key TEXT NOT NULL,
  log_date TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_habit_unique ON habit_logs(user_id, habit_key, log_date);

CREATE TABLE IF NOT EXISTS countdowns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  target_date TEXT NOT NULL,
  emoji TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pet_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  action_date TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pet_unique ON pet_logs(user_id, action, action_date);
`);

// 兼容历史库：补上手机号 / 密码列（老库只有 open_id）
const userColumns = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
if (!userColumns.includes('phone')) db.exec('ALTER TABLE users ADD COLUMN phone TEXT');
if (!userColumns.includes('password_hash')) db.exec('ALTER TABLE users ADD COLUMN password_hash TEXT');
if (!userColumns.includes('pref_theme')) db.exec("ALTER TABLE users ADD COLUMN pref_theme TEXT NOT NULL DEFAULT 'auto'");
if (!userColumns.includes('pref_palette')) db.exec("ALTER TABLE users ADD COLUMN pref_palette TEXT NOT NULL DEFAULT ''");
if (!userColumns.includes('position')) db.exec("ALTER TABLE users ADD COLUMN position TEXT NOT NULL DEFAULT ''");
if (!userColumns.includes('employee_no')) db.exec("ALTER TABLE users ADD COLUMN employee_no TEXT NOT NULL DEFAULT ''");
if (!userColumns.includes('remark')) db.exec("ALTER TABLE users ADD COLUMN remark TEXT NOT NULL DEFAULT ''");
if (!userColumns.includes('cal_token')) db.exec('ALTER TABLE users ADD COLUMN cal_token TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone ON users(phone) WHERE phone IS NOT NULL');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_cal_token ON users(cal_token) WHERE cal_token IS NOT NULL');

// 兼容历史库：四象限任务补上进度列
const quadColumns = db.prepare('PRAGMA table_info(quadrant_tasks)').all().map((c) => c.name);
if (!quadColumns.includes('progress')) {
  db.exec('ALTER TABLE quadrant_tasks ADD COLUMN progress INTEGER NOT NULL DEFAULT 0');
}

// 兼容历史库：预订补上签到时间（增量列）
const reservationColumns = db.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name);
if (!reservationColumns.includes('check_in_at')) {
  db.exec('ALTER TABLE reservations ADD COLUMN check_in_at INTEGER');
}

const DEFAULT_SETTINGS = {
  slot_minutes: '30',
  max_duration_minutes: '180',
  conflict_strategy: 'reject',
  work_start: '08:00',
  work_end: '20:00',
  audit_retention_months: '12',
  remind_minutes: '15',
  display_title_mode: 'full',
  default_theme: 'auto',
  default_palette: 'blue',
  no_checkin_release_minutes: '15',
  feature_invitees: '1',
  feature_series: '1',
  feature_checkin: '1',
  feature_busy: '1',
  feature_utilization: '1',
  feature_pomodoro: '1',
  feature_search: '1',
  feature_celebrate: '1',
};

/** 功能开关：配置键 ← → 前端标识，默认全开，配成 0 即关闭 */
const FEATURE_SETTINGS = {
  invitees: 'feature_invitees',
  series: 'feature_series',
  checkin: 'feature_checkin',
  busy: 'feature_busy',
  utilization: 'feature_utilization',
  pomodoro: 'feature_pomodoro',
  search: 'feature_search',
  celebrate: 'feature_celebrate',
};

function featuresOf(settings) {
  const source = settings || {};
  const out = {};
  for (const [name, key] of Object.entries(FEATURE_SETTINGS)) {
    out[name] = String(source[key] === undefined ? '1' : source[key]) !== '0';
  }
  return out;
}

const THEME_MODES = ['auto', 'light', 'dark'];
const PALETTES = ['blue', 'green', 'purple', 'orange', 'rose'];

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

}

// 默认会议室（首次启动库中为空时预置；可用 .env 的 DEFAULT_ROOMS=JSON 数组覆盖）
const DEFAULT_ROOMS = [
  { name: '星辰会议室', location: '3F-301', capacity: 12, equipment: ['投影', '视频会议', '白板'], open_start: '08:00', open_end: '20:00' },
  { name: '云杉会议室', location: '3F-305', capacity: 8, equipment: ['电视', '白板'], open_start: '08:00', open_end: '20:00' },
  { name: '远山洽谈室', location: '5F-502', capacity: 6, equipment: ['投影'], open_start: '09:00', open_end: '18:00' },
  { name: '多功能厅', location: '1F-101', capacity: 30, equipment: ['投影', '音响', '视频会议'], open_start: '08:00', open_end: '21:00' },
];

function insertDefaultRooms(rooms) {
  const now = Date.now();
  const insertRoom = db.prepare(`
    INSERT INTO rooms (name, location, capacity, equipment, open_start, open_end, status, sort_order, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
  `);
  rooms.forEach((room, i) => {
    const name = String(room.name || '').trim() || `会议室 ${i + 1}`;
    insertRoom.run(
      name.slice(0, 40),
      String(room.location || '').slice(0, 60),
      Number(room.capacity) || 0,
      JSON.stringify(Array.isArray(room.equipment) ? room.equipment : []),
      String(room.open_start || '08:00'),
      String(room.open_end || '20:00'),
      i + 1,
      now,
      now,
    );
  });
  console.log(`[meeting] 已预置 ${rooms.length} 间默认会议室`);
}

/** 默认会议室：库中没有任何会议室时预置，生产环境同样生效（不只限开发模式） */
function seedDefaultRooms() {
  const roomCount = db.prepare('SELECT COUNT(*) AS c FROM rooms').get().c;
  if (roomCount > 0) return;

  let rooms = DEFAULT_ROOMS;
  const raw = String(process.env.DEFAULT_ROOMS || '').trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length) rooms = parsed;
    } catch (err) {
      console.warn('[meeting] DEFAULT_ROOMS 不是合法 JSON 数组，已改用内置默认会议室');
    }
  }
  insertDefaultRooms(rooms);
}

/** 首个超级管理员引导：库中无任何用户时，用 .env 的 INIT_ADMIN_PHONE / INIT_ADMIN_PASSWORD 建号 */
function ensureInitialAdmin() {
  const userCount = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  if (userCount > 0) return;

  const phone = String(process.env.INIT_ADMIN_PHONE || '').trim();
  const password = String(process.env.INIT_ADMIN_PASSWORD || '').trim();
  if (!phone || !password) return;

  const role = db.prepare("SELECT id FROM roles WHERE code = 'super_admin'").get();
  if (!role) return;

  const now = Date.now();
  db.prepare(`
    INSERT INTO users (open_id, phone, password_hash, name, avatar_url, email, department, role_id, status, created_at)
    VALUES (NULL, ?, ?, ?, '', '', '', ?, 'active', ?)
  `).run(
    phone,
    hashPassword(password),
    String(process.env.INIT_ADMIN_NAME || '管理员').slice(0, 40),
    role.id,
    now,
  );
  console.log(`[meeting] 已创建首个超级管理员：${phone}`);
}

seedDevData();
seedDefaultRooms();
ensureInitialAdmin();

module.exports = {
  db, dbFile, getSetting, setSetting, getSettings, DEFAULT_SETTINGS, BUILTIN_ROLES,
  THEME_MODES, PALETTES, FEATURE_SETTINGS, featuresOf,
};
