'use strict';

const express = require('express');
const { db } = require('../db');
const { requireActive } = require('../permissions');
const { badRequest, notFound } = require('../errors');
const { auditFailure } = require('../audit');

const router = express.Router();

const MAX_TITLE = 80;
const MAX_NOTE = 400;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseTitle(value) {
  const title = String(value == null ? '' : value).trim();
  if (!title) throw badRequest('待办内容不能为空');
  if (title.length > MAX_TITLE) throw badRequest(`待办内容不能超过 ${MAX_TITLE} 字`);
  return title;
}

function parseNote(value) {
  const note = String(value == null ? '' : value).trim();
  if (note.length > MAX_NOTE) throw badRequest(`备注不能超过 ${MAX_NOTE} 字`);
  return note;
}

function parseDate(value) {
  const date = String(value || '').trim();
  if (!DATE_RE.test(date)) throw badRequest('日期格式不正确');
  return date;
}

function mapTask(row) {
  return {
    id: row.id,
    date: row.task_date,
    title: row.title,
    note: row.note,
    done: row.done === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function loadOwnTask(userId, id) {
  const row = db.prepare('SELECT * FROM day_tasks WHERE id = ? AND user_id = ?').get(id, userId);
  if (!row) throw notFound('待办不存在');
  return row;
}

router.get('/tasks', requireActive, (req, res, next) => {
  try {
    const date = parseDate(req.query.date);
    const rows = db.prepare(
      'SELECT * FROM day_tasks WHERE user_id = ? AND task_date = ? ORDER BY done ASC, sort_order ASC, id ASC',
    ).all(req.user.id, date);
    res.json({ items: rows.map(mapTask) });
  } catch (err) {
    next(err);
  }
});

router.get('/month', requireActive, (req, res, next) => {
  try {
    const year = Number(req.query.year);
    const month = Number(req.query.month);
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      throw badRequest('年月格式不正确');
    }
    const prefix = `${year}-${String(month).padStart(2, '0')}`;
    const rows = db.prepare(
      'SELECT task_date, COUNT(*) AS total, SUM(done) AS done FROM day_tasks WHERE user_id = ? AND task_date LIKE ? GROUP BY task_date',
    ).all(req.user.id, `${prefix}%`);
    const byDate = {};
    for (const r of rows) byDate[r.task_date] = { total: r.total, done: r.done || 0 };
    res.json({ byDate });
  } catch (err) {
    next(err);
  }
});

router.post('/tasks', requireActive, (req, res, next) => {
  try {
    const body = req.body || {};
    const date = parseDate(body.date);
    const title = parseTitle(body.title);
    const note = parseNote(body.note);
    const at = Date.now();
    const order = at / 1000;
    const info = db.prepare(`
      INSERT INTO day_tasks (user_id, task_date, title, note, done, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, 0, ?, ?, ?)
    `).run(req.user.id, date, title, note, order, at, at);
    const row = db.prepare('SELECT * FROM day_tasks WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ task: mapTask(row) });
  } catch (err) {
    auditFailure(req, { module: 'calendar', action: 'create', error: err });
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
    if ('done' in patch) {
      fields.push('done = ?');
      values.push(patch.done ? 1 : 0);
    }

    if (!fields.length) throw badRequest('没有需要更新的内容');
    fields.push('updated_at = ?');
    values.push(Date.now());
    values.push(current.id);
    db.prepare(`UPDATE day_tasks SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    const row = db.prepare('SELECT * FROM day_tasks WHERE id = ?').get(current.id);
    res.json({ task: mapTask(row) });
  } catch (err) {
    auditFailure(req, { module: 'calendar', action: 'update', error: err });
    next(err);
  }
});

router.delete('/tasks/:id', requireActive, (req, res, next) => {
  try {
    const current = loadOwnTask(req.user.id, Number(req.params.id));
    db.prepare('DELETE FROM day_tasks WHERE id = ?').run(current.id);
    res.json({ ok: true });
  } catch (err) {
    auditFailure(req, { module: 'calendar', action: 'delete', error: err });
    next(err);
  }
});

module.exports = router;
