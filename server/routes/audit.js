'use strict';

const crypto = require('crypto');
const express = require('express');
const config = require('../config');
const { db } = require('../db');
const { requirePermission } = require('../permissions');
const { badRequest, ApiError } = require('../errors');
const { audit, clientIp } = require('../audit');
const time = require('../time');

const router = express.Router();

function parseJson(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (err) {
    return text;
  }
}

function serialize(row) {
  return {
    id: row.id,
    at: row.at,
    atText: time.formatFull(row.at),
    actorName: row.actor_name,
    actorOpenId: row.actor_open_id,
    actorRole: row.actor_role,
    module: row.module,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    targetLabel: row.target_label,
    before: parseJson(row.before_json),
    after: parseJson(row.after_json),
    ip: row.ip,
    source: row.source,
    result: row.result,
    error: row.error,
  };
}

function buildFilter(q) {
  const where = [];
  const params = [];
  const add = (clause, ...values) => {
    where.push(clause);
    params.push(...values);
  };
  if (q.from) {
    if (!time.isValidDateStr(q.from)) throw badRequest('开始日期格式不正确');
    add('at >= ?', time.dayStart(q.from));
  }
  if (q.to) {
    if (!time.isValidDateStr(q.to)) throw badRequest('结束日期格式不正确');
    add('at < ?', time.dayStart(time.addDays(q.to, 1)));
  }
  if (q.module) add('module = ?', String(q.module));
  if (q.action) add('action = ?', String(q.action));
  if (q.result === 'success' || q.result === 'fail') add('result = ?', q.result);
  if (q.source) add('source = ?', String(q.source));
  if (q.actor) {
    const like = `%${String(q.actor).trim()}%`;
    add('(actor_name LIKE ? OR actor_open_id LIKE ?)', like, like);
  }
  if (q.target) {
    const target = String(q.target).trim();
    add('(target_label LIKE ? OR target_id = ?)', `%${target}%`, target);
  }
  return { clause: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

function pageParams(q) {
  const page = Math.max(1, Number(q.page) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(q.pageSize) || 20));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

function queryAudit(q) {
  const { clause, params } = buildFilter(q);
  const { page, pageSize, offset } = pageParams(q);
  const total = db.prepare(`SELECT COUNT(*) AS c FROM audit_logs ${clause}`).get(...params).c;
  const rows = db.prepare(`
    SELECT * FROM audit_logs ${clause} ORDER BY at DESC, id DESC LIMIT ? OFFSET ?
  `).all(...params, pageSize, offset);
  return { total, page, pageSize, items: rows.map(serialize) };
}

router.get('/audit/meta', requirePermission('audit:read'), (req, res) => {
  const modules = db.prepare('SELECT DISTINCT module FROM audit_logs ORDER BY module').all()
    .map((r) => r.module);
  const actions = db.prepare('SELECT DISTINCT module, action FROM audit_logs ORDER BY module, action').all();
  const actors = db.prepare(`
    SELECT actor_open_id, actor_name, COUNT(*) AS c
    FROM audit_logs GROUP BY actor_open_id, actor_name
    ORDER BY c DESC LIMIT 100
  `).all();
  res.json({ modules, actions, actors });
});

router.get('/audit', requirePermission('audit:read'), (req, res, next) => {
  try {
    res.json(queryAudit(req.query));
  } catch (err) {
    next(err);
  }
});

function csvCell(value) {
  const text = value === undefined || value === null ? '' : String(value);
  return `"${text.replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
}

function jsonCell(text) {
  if (!text) return '';
  try {
    return JSON.stringify(JSON.parse(text));
  } catch (err) {
    return String(text);
  }
}

router.get('/audit/export.csv', requirePermission('audit:export'), (req, res, next) => {
  try {
    const { clause, params } = buildFilter(req.query);
    const rows = db.prepare(`
      SELECT * FROM audit_logs ${clause} ORDER BY at DESC, id DESC LIMIT 50000
    `).all(...params);

    audit(req, {
      module: 'audit',
      action: 'export',
      targetType: 'audit',
      targetLabel: '审计日志导出',
      after: { count: rows.length, filters: req.query },
    });

    const filename = `audit-${time.formatDate(Date.now())}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.write('\uFEFF');
    res.write([
      '操作时间', '操作人', 'Open ID', '操作时角色', '模块', '动作',
      '对象类型', '对象ID', '对象名称', '变更前', '变更后', 'IP', '来源', '结果', '失败原因',
    ].map(csvCell).join(',') + '\r\n');
    for (const row of rows) {
      res.write([
        time.formatFull(row.at), row.actor_name, row.actor_open_id, row.actor_role,
        row.module, row.action, row.target_type, row.target_id, row.target_label,
        jsonCell(row.before_json), jsonCell(row.after_json), row.ip, row.source,
        row.result === 'success' ? '成功' : '失败', row.error,
      ].map(csvCell).join(',') + '\r\n');
    }
    res.end();
  } catch (err) {
    next(err);
  }
});

// ---------- 对外只读查询 API ----------
const rateBuckets = new Map();

function checkRateLimit(ip) {
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || now - bucket.start > 60 * 1000) {
    rateBuckets.set(ip, { start: now, count: 1 });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= 60;
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

router.get('/open/audit', (req, res, next) => {
  try {
    if (!config.auditOpenApiToken) {
      throw new ApiError(503, 'OPEN_API_DISABLED', '开放审计接口未配置 AUDIT_OPEN_API_TOKEN');
    }
    const token = String(req.headers['x-audit-token'] || '');
    if (!token || !safeEqual(token, config.auditOpenApiToken)) {
      throw new ApiError(401, 'UNAUTHORIZED', 'X-Audit-Token 无效');
    }
    const ip = clientIp(req);
    if (!checkRateLimit(ip)) {
      throw new ApiError(429, 'RATE_LIMITED', '请求过于频繁，请稍后再试');
    }
    req.auditSource = 'api';
    const result = queryAudit({ ...req.query, pageSize: Math.min(200, Number(req.query.pageSize) || 50) });
    res.json({ ...result, generatedAt: Date.now() });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
