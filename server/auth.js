'use strict';

const crypto = require('crypto');
const config = require('./config');
const { db } = require('./db');
const { buildUserPermissions, rolePermissionList } = require('./permissions');
const { ApiError, badRequest } = require('./errors');
const { audit } = require('./audit');

const COOKIE_NAME = 'meeting_session';
const COOKIE_PATH = config.basePath || '/';
const SESSION_TTL_MS = Math.max(1, config.sessionTtlDays) * 24 * 60 * 60 * 1000;

const stmtGetSession = db.prepare('SELECT * FROM sessions WHERE token = ?');
const stmtDeleteSession = db.prepare('DELETE FROM sessions WHERE token = ?');
const stmtTouchSession = db.prepare('UPDATE sessions SET expires_at = ? WHERE token = ?');
const stmtUserById = db.prepare(`
  SELECT u.*, r.code AS role_code, r.name AS role_name
  FROM users u LEFT JOIN roles r ON r.id = u.role_id
  WHERE u.id = ?
`);
const stmtUserByOpenId = db.prepare(`
  SELECT u.*, r.code AS role_code, r.name AS role_name
  FROM users u LEFT JOIN roles r ON r.id = u.role_id
  WHERE u.open_id = ?
`);

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch (err) {
      out[key] = value;
    }
  }
  return out;
}

function describeUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    openId: user.open_id || '',
    avatar: user.avatar_url || '',
    email: user.email || '',
    department: user.department || '',
    roleId: user.role_id || null,
    roleCode: user.role_code || '',
    roleName: user.role_name || '',
    status: user.status,
    permissions: Array.from(user.permissions || []),
    createdAt: user.created_at,
    lastLoginAt: user.last_login_at,
  };
}

function attachUser(req, res, next) {
  try {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[COOKIE_NAME];
    if (!token) return next();
    const session = stmtGetSession.get(token);
    if (!session) return next();
    const now = Date.now();
    if (session.expires_at <= now) {
      stmtDeleteSession.run(token);
      return next();
    }
    if (session.expires_at - now < SESSION_TTL_MS / 2) {
      stmtTouchSession.run(now + SESSION_TTL_MS, token);
    }
    const user = stmtUserById.get(session.user_id);
    if (!user) {
      stmtDeleteSession.run(token);
      return next();
    }
    user.permissions = buildUserPermissions(user);
    req.user = user;
    req.sessionToken = token;
    return next();
  } catch (err) {
    return next(err);
  }
}

function setSessionCookie(res, token) {
  res.cookie(COOKIE_NAME, token, {
    path: COOKIE_PATH,
    httpOnly: true,
    sameSite: 'lax',
    maxAge: SESSION_TTL_MS,
  });
}

function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, { path: COOKIE_PATH, httpOnly: true, sameSite: 'lax' });
}

function createSession(userId, req, res) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  db.prepare(`
    INSERT INTO sessions (token, user_id, created_at, expires_at, ip, user_agent)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    token,
    userId,
    now,
    now + SESSION_TTL_MS,
    req.ip || '',
    String(req.headers['user-agent'] || '').slice(0, 300),
  );
  setSessionCookie(res, token);
  // 顺手清理过期会话
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
  return token;
}

function destroySession(req, res) {
  if (req.sessionToken) stmtDeleteSession.run(req.sessionToken);
  clearSessionCookie(res);
}

function reloadUser(userId) {
  const user = stmtUserById.get(userId);
  if (!user) return null;
  user.permissions = buildUserPermissions(user);
  return user;
}

/** 登录成功后写审计（此时 req.user 可能尚未设置，显式传行动者） */
function auditLogin(req, user, result, error) {
  audit(req, {
    module: 'auth',
    action: 'login',
    targetType: 'user',
    targetId: user ? user.id : '',
    targetLabel: user ? user.name : '',
    actorName: user ? user.name : '匿名',
    actorOpenId: user ? user.open_id : '',
    actorRole: user && user.role_id ? user.role_name || '' : '',
    result,
    error: error || '',
    source: 'web',
  });
}

function cleanupOAuthStates() {
  db.prepare('DELETE FROM oauth_states WHERE created_at < ?').run(Date.now() - 10 * 60 * 1000);
}

function createOAuthState(nextPath) {
  cleanupOAuthStates();
  const state = crypto.randomBytes(16).toString('hex');
  db.prepare('INSERT INTO oauth_states (state, created_at, next_path) VALUES (?, ?, ?)')
    .run(state, Date.now(), String(nextPath || '').slice(0, 200));
  return state;
}

function consumeOAuthState(state) {
  if (!state) return null;
  const row = db.prepare('SELECT * FROM oauth_states WHERE state = ?').get(state);
  if (!row) return null;
  db.prepare('DELETE FROM oauth_states WHERE state = ?').run(state);
  if (Date.now() - row.created_at > 10 * 60 * 1000) return null;
  return row;
}

function feishuAuthorizeUrl(state) {
  const url = new URL(`${config.feishu.apiBase}/open-apis/authen/v1/authorize`);
  url.searchParams.set('app_id', config.feishu.appId);
  url.searchParams.set('redirect_uri', config.feishu.redirectUri);
  url.searchParams.set('state', state);
  return url.toString();
}

async function exchangeFeishuCode(code) {
  const resp = await fetch(`${config.feishu.apiBase}/open-apis/authen/v2/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      client_id: config.feishu.appId,
      client_secret: config.feishu.appSecret,
      code,
      redirect_uri: config.feishu.redirectUri,
    }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || (data.code !== undefined && data.code !== 0) || !data.access_token) {
    throw new ApiError(502, 'FEISHU_TOKEN_FAILED',
      data.error_description || data.msg || data.error || '飞书授权码换取 token 失败');
  }
  return data.access_token;
}

async function fetchFeishuUser(accessToken) {
  const resp = await fetch(`${config.feishu.apiBase}/open-apis/authen/v1/user_info`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || (data.code !== undefined && data.code !== 0) || !data.data) {
    throw new ApiError(502, 'FEISHU_USERINFO_FAILED', data.msg || '获取飞书用户信息失败');
  }
  return data.data;
}

function upsertFeishuUser(profile) {
  const openId = profile.open_id || profile.union_id;
  if (!openId) throw new ApiError(502, 'FEISHU_USERINFO_FAILED', '飞书返回的用户信息缺少 open_id');
  const name = profile.name || profile.en_name || '飞书用户';
  const avatar = profile.avatar_big || profile.avatar_url || profile.avatar_middle || '';
  const email = profile.enterprise_email || profile.email || '';
  const now = Date.now();
  const existing = stmtUserByOpenId.get(openId);
  if (existing) {
    db.prepare(`
      UPDATE users SET name = ?, avatar_url = ?, email = ?, last_login_at = ? WHERE id = ?
    `).run(name, avatar, email, now, existing.id);
    return reloadUser(existing.id);
  }
  const info = db.prepare(`
    INSERT INTO users (open_id, name, avatar_url, email, department, role_id, status, created_at, last_login_at)
    VALUES (?, ?, ?, ?, '', NULL, 'pending', ?, ?)
  `).run(openId, name, avatar, email, now, now);
  return reloadUser(info.lastInsertRowid);
}

function listDevUsers() {
  if (!config.devLogin) return [];
  return db.prepare(`
    SELECT u.id, u.open_id, u.name, u.status, r.name AS role_name
    FROM users u LEFT JOIN roles r ON r.id = u.role_id
    WHERE u.open_id LIKE 'dev_%'
    ORDER BY u.id
  `).all();
}

function devLoginAs(payload, req, res) {
  if (!config.devLogin) {
    throw new ApiError(403, 'DEV_LOGIN_DISABLED', '本地模拟登录未开启');
  }
  const openId = String(payload.openId || '').trim();
  const name = String(payload.name || '').trim();
  let user = null;
  if (openId) {
    user = stmtUserByOpenId.get(openId);
    if (!user) throw badRequest('模拟账号不存在');
  } else if (name) {
    const now = Date.now();
    const info = db.prepare(`
      INSERT INTO users (open_id, name, avatar_url, email, department, role_id, status, created_at, last_login_at)
      VALUES (?, ?, '', '', '', NULL, 'pending', ?, ?)
    `).run(`dev_${now}`, name.slice(0, 40), now, now);
    user = stmtUserById.get(info.lastInsertRowid);
  } else {
    throw badRequest('请选择一个模拟账号');
  }
  user = reloadUser(user.id);
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), user.id);
  createSession(user.id, req, res);
  auditLogin(req, user, 'success');
  return user;
}

module.exports = {
  COOKIE_NAME,
  parseCookies,
  attachUser,
  describeUser,
  createSession,
  destroySession,
  reloadUser,
  auditLogin,
  createOAuthState,
  consumeOAuthState,
  feishuAuthorizeUrl,
  exchangeFeishuCode,
  fetchFeishuUser,
  upsertFeishuUser,
  listDevUsers,
  devLoginAs,
  rolePermissionList,
};
