'use strict';

const express = require('express');
const { db } = require('../db');
const { requireActive } = require('../permissions');
const { badRequest } = require('../errors');
const time = require('../time');

const router = express.Router();

const DEFAULT_MINUTES = 25;
const MAX_MINUTES = 120;

router.get('/stats', requireActive, (req, res, next) => {
  try {
    const today = time.formatDate(Date.now());
    const daysRaw = Number(req.query.days);
    const days = Number.isFinite(daysRaw) && daysRaw > 0 ? Math.min(120, Math.max(1, Math.round(daysRaw))) : 7;
    const from = time.addDays(today, -(days - 1));
    const rows = db.prepare(
      `SELECT session_date, COUNT(*) AS count, SUM(minutes) AS minutes
       FROM pomodoro_sessions
       WHERE user_id = ? AND session_date >= ? AND session_date <= ?
       GROUP BY session_date`,
    ).all(req.user.id, from, today);
    const byDate = rows.map((r) => ({ date: r.session_date, count: r.count, minutes: r.minutes || 0 }));
    const todayStat = byDate.find((x) => x.date === today) || { count: 0, minutes: 0 };
    const weekRows = db.prepare(
      `SELECT COUNT(*) AS count, SUM(minutes) AS minutes
       FROM pomodoro_sessions
       WHERE user_id = ? AND session_date >= ? AND session_date <= ?`,
    ).get(req.user.id, time.addDays(today, -6), today);
    const week = { count: weekRows.count || 0, minutes: weekRows.minutes || 0 };
    const total = db.prepare(
      'SELECT COUNT(*) AS count, SUM(minutes) AS minutes FROM pomodoro_sessions WHERE user_id = ?',
    ).get(req.user.id);
    const streak = (() => {
      const dates = db.prepare(
        'SELECT DISTINCT session_date FROM pomodoro_sessions WHERE user_id = ? ORDER BY session_date DESC',
      ).all(req.user.id).map((r) => r.session_date);
      let cursor = dates.includes(today) ? today : time.addDays(today, -1);
      let n = 0;
      for (const d of dates) {
        if (d === cursor) {
          n += 1;
          cursor = time.addDays(cursor, -1);
        } else if (d < cursor) {
          break;
        }
      }
      return n;
    })();
    res.json({
      today,
      todayCount: todayStat.count,
      todayMinutes: todayStat.minutes,
      weekCount: week.count,
      weekMinutes: week.minutes,
      totalCount: total.count || 0,
      totalMinutes: total.minutes || 0,
      streak,
      days,
      byDate,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/sessions', requireActive, (req, res, next) => {
  try {
    const raw = Number(req.body && req.body.minutes);
    const minutes = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : DEFAULT_MINUTES;
    if (minutes < 1 || minutes > MAX_MINUTES) throw badRequest(`专注分钟应在 1-${MAX_MINUTES} 之间`);
    const now = Date.now();
    db.prepare(
      'INSERT INTO pomodoro_sessions (user_id, session_date, minutes, ended_at, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(req.user.id, time.formatDate(now), minutes, now, now);
    res.status(201).json({ ok: true, date: time.formatDate(now), minutes });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
