'use strict';

const { db } = require('./db');

const insertAudit = db.prepare(`
  INSERT INTO audit_logs
    (at, actor_name, actor_open_id, actor_role, module, action,
     target_type, target_id, target_label, before_json, after_json, ip, source, result, error)
  VALUES
    (@at, @actor_name, @actor_open_id, @actor_role, @module, @action,
     @target_type, @target_id, @target_label, @before_json, @after_json, @ip, @source, @result, @error)
`);

function clientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  let ip = Array.isArray(xff) ? xff[0] : (xff ? String(xff).split(',')[0].trim() : '');
  if (!ip) ip = (req.socket && req.socket.remoteAddress) || '';
  return String(ip).replace(/^::ffff:/, '');
}

function toJson(value) {
  if (value === undefined || value === null) return null;
  let text;
  try {
    text = JSON.stringify(value);
  } catch (err) {
    text = String(value);
  }
  return text.length > 8000 ? `${text.slice(0, 8000)}…(截断)` : text;
}

/** 只保留需要留痕的字段，避免把内部字段写进审计 */
function pick(obj, keys) {
  if (!obj) return null;
  const out = {};
  for (const key of keys) {
    if (obj[key] !== undefined) out[key] = obj[key];
  }
  return out;
}

function audit(req, meta) {
  const user = req.user;
  const row = {
    at: meta.at || Date.now(),
    actor_name: meta.actorName || (user ? user.name : '匿名'),
    actor_open_id: meta.actorOpenId || (user ? user.open_id || '' : ''),
    actor_role: meta.actorRole || (user ? user.role_name || '' : ''),
    module: meta.module,
    action: meta.action,
    target_type: meta.targetType || '',
    target_id: meta.targetId === undefined || meta.targetId === null ? '' : String(meta.targetId),
    target_label: meta.targetLabel || '',
    before_json: toJson(meta.before),
    after_json: toJson(meta.after),
    ip: meta.ip || clientIp(req),
    source: meta.source || req.auditSource || 'web',
    result: meta.result || 'success',
    error: meta.error ? String(meta.error).slice(0, 1000) : '',
  };
  insertAudit.run(row);
  return row;
}

function auditFailure(req, meta, err) {
  audit(req, {
    ...meta,
    result: 'fail',
    error: (err && err.message) || String(err || '未知错误'),
  });
}

module.exports = { audit, auditFailure, clientIp, pick, toJson };
