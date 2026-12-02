'use strict';

const express = require('express');
const { db } = require('../db');
const { requireActive } = require('../permissions');
const { badRequest, notFound } = require('../errors');
const { auditFailure } = require('../audit');

const router = express.Router();

const MAX_TITLE = 80;
const MAX_NOTE = 400;
const QUADRANTS = [1, 2, 3, 4];

function parseTitle(value) {
  const title = String(value == null ? '' : value).trim();
  if (!title) throw badRequest('任务内容不能为空');
  if (title.length > MAX_TITLE) throw badRequest(`任务内容不能超过 ${MAX_TITLE} 字`);
  return title;
}

function parseNote(value) {
  const note = String(value == null ? '' : value).trim();
  if (note.length > MAX_NOTE) throw badRequest(`备注不能超过 ${MAX_NOTE} 字`);
  return note;
}

function parseQuadrant(value, fallback) {
  if (value === undefined || value === null || value === '') {
    if (fallback === undefined) throw badRequest('请选择象限');
    return fallback;
  }
  const n = Number(value);
  if (!QUADRANTS.includes(n)) throw badRequest('象限取值应为 1-4');
  return n;
}

function parseProgress(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 100) throw badRequest('进度取值应为 0-100 的整数');
  return n;
}

function parseDue(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw badRequest('截止时间格式不正确');
  return Math.floor(n);
}

function mapTask(row) {
  return {
    id: row.id,
    title: row.title,
    note: row.note,
    quadrant: row.quadrant,
    done: row.done === 1,
    progress: row.progress || 0,
    dueAt: row.due_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function nextOrder(userId, quadrant) {
  const row = db.prepare(
    'SELECT MAX(sort_order) AS m FROM quadrant_tasks WHERE user_id = ? AND quadrant = ?',
  ).get(userId, quadrant);
  return (row && row.m) == null ? 0 : Math.round((row.m + 1) * 100) / 100;
}

function loadOwnTask(userId, id) {
  const row = db.prepare('SELECT * FROM quadrant_tasks WHERE id = ? AND user_id = ?').get(id, userId);
  if (!row) throw notFound('任务不存在');
  return row;
}

router.get('/tasks', requireActive, (req, res, next) => {
  try {
    const rows = db.prepare(
      'SELECT * FROM quadrant_tasks WHERE user_id = ? ORDER BY quadrant ASC, sort_order ASC, id ASC',
    ).all(req.user.id);
    res.json({ items: rows.map(mapTask) });
  } catch (err) {
    next(err);
  }
});

router.post('/tasks', requireActive, (req, res, next) => {
  try {
    const title = parseTitle(req.body && req.body.title);
    const note = parseNote(req.body && req.body.note);
    const quadrant = parseQuadrant(req.body && req.body.quadrant, 1);
    const dueAt = parseDue(req.body && req.body.dueAt);
    const rawProgress = req.body && req.body.progress;
    const progress = rawProgress == null || rawProgress === '' ? 0 : parseProgress(rawProgress);
    const done = progress >= 100 ? 1 : 0;
    const at = Date.now();
    const order = nextOrder(req.user.id, quadrant);
    const info = db.prepare(`
      INSERT INTO quadrant_tasks (user_id, title, note, quadrant, done, progress, due_at, sort_order, created_at, updated_at, completed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(req.user.id, title, note, quadrant, done, progress, dueAt, order, at, at, done ? at : null);
    const row = db.prepare('SELECT * FROM quadrant_tasks WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ task: mapTask(row) });
  } catch (err) {
    auditFailure(req, { module: 'quadrant', action: 'create', error: err });
    next(err);
  }
});

router.patch('/tasks/:id', requireActive, (req, res, next) => {
  try {
    const current = loadOwnTask(req.user.id, Number(req.params.id));
    const patch = req.body || {};
    const fields = [];
    const values = [];

    if ('title' in patch) {
      fields.push('title = ?');
      values.push(parseTitle(patch.title));
    }
    if ('note' in patch) {
      fields.push('note = ?');
      values.push(parseNote(patch.note));
    }
    if ('dueAt' in patch) {
      fields.push('due_at = ?');
      values.push(parseDue(patch.dueAt));
    }
    if ('quadrant' in patch) {
      const quadrant = parseQuadrant(patch.quadrant);
      if (quadrant !== current.quadrant) {
        fields.push('quadrant = ?');
        values.push(quadrant);
        if (patch.sortOrder === undefined) {
          fields.push('sort_order = ?');
          values.push(nextOrder(req.user.id, quadrant));
        }
      }
    }
    if ('progress' in patch) {
      const progress = parseProgress(patch.progress);
      fields.push('progress = ?');
      values.push(progress);
      // 进度到 100 视为做完，自动归档；退回到 100 以下则回到待办
      const done = progress >= 100 ? 1 : 0;
      fields.push('done = ?');
      values.push(done);
      fields.push('completed_at = ?');
      values.push(done ? Date.now() : null);
    } else if ('done' in patch) {
      const done = patch.done ? 1 : 0;
      fields.push('done = ?');
      values.push(done);
      fields.push('completed_at = ?');
      values.push(done ? Date.now() : null);
      // 取消完成时进度清零，避免出现「100% 但未完成」的矛盾状态
      if (!done) {
        fields.push('progress = ?');
        values.push(0);
      }
    }
    if ('sortOrder' in patch) {
      const order = Number(patch.sortOrder);
      if (!Number.isFinite(order)) throw badRequest('排序值格式不正确');
      fields.push('sort_order = ?');
      values.push(order);
    }

    if (!fields.length) throw badRequest('没有需要更新的内容');
    fields.push('updated_at = ?');
    values.push(Date.now());
    values.push(current.id);
    db.prepare(`UPDATE quadrant_tasks SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    const row = db.prepare('SELECT * FROM quadrant_tasks WHERE id = ?').get(current.id);
    res.json({ task: mapTask(row) });
  } catch (err) {
    auditFailure(req, { module: 'quadrant', action: 'update', error: err });
    next(err);
  }
});

router.delete('/tasks/:id', requireActive, (req, res, next) => {
  try {
    const current = loadOwnTask(req.user.id, Number(req.params.id));
    db.prepare('DELETE FROM quadrant_tasks WHERE id = ?').run(current.id);
    res.json({ ok: true });
  } catch (err) {
    auditFailure(req, { module: 'quadrant', action: 'delete', error: err });
    next(err);
  }
});

module.exports = router;
