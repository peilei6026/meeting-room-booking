const express = require('express');
const { db } = require('../db');
const { requireActive } = require('../permissions');
const { badRequest } = require('../errors');

const router = express.Router();

const HABITS = [
  { key: 'water', label: '喝够水', emoji: '💧', hint: '今天 6 杯' },
  { key: 'stretch', label: '起身动一动', emoji: '🧍', hint: '离开椅子 5 分钟' },
  { key: 'review', label: '下班前复盘', emoji: '📝', hint: '写下今天的一件事' },
];

function dayStr(ts) {
  return new Date(Number(ts) + 8 * 3600000).toISOString().slice(0, 10);
}

function shiftDay(str, n) {
  const [y, m, d] = str.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0) + n * 86400000);
  return dt.toISOString().slice(0, 10);
}

function snapshot(userId, date) {
  const done = new Set(
    db.prepare('SELECT habit_key FROM habit_logs WHERE user_id = ? AND log_date = ?').all(userId, date).map((r) => r.habit_key),
  );
  const items = HABITS.map((h) => ({ ...h, done: done.has(h.key) }));
  const doneCount = items.filter((i) => i.done).length;

  // 连续满勤天数：今天还没做全就从昨天算起，别把刚过零点的人打回零
  const rows = db.prepare('SELECT habit_key, log_date FROM habit_logs WHERE user_id = ? AND log_date >= ?').all(userId, shiftDay(date, -400));
  const map = {};
  rows.forEach((r) => { (map[r.log_date] = map[r.log_date] || new Set()).add(r.habit_key); });
  let streak = 0;
  let cursor = (map[date] && map[date].size >= HABITS.length) ? date : shiftDay(date, -1);
  while (map[cursor] && map[cursor].size >= HABITS.length) {
    streak += 1;
    cursor = shiftDay(cursor, -1);
  }
  return { date, items, doneCount, total: HABITS.length, streak };
}

router.get('/', requireActive, (req, res, next) => {
  try {
    const today = dayStr(Date.now());
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? String(req.query.date) : today;
    res.json(snapshot(req.user.id, date));
  } catch (err) {
    next(err);
  }
});

router.post('/toggle', requireActive, (req, res, next) => {
  try {
    const body = req.body || {};
    const key = String(body.key || '');
    if (!HABITS.some((h) => h.key === key)) throw badRequest('未知的习惯');
    const today = dayStr(Date.now());
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date || '')) ? String(body.date) : today;
    if (date > today) throw badRequest('不能给未来打卡');
    const exists = db.prepare('SELECT id FROM habit_logs WHERE user_id = ? AND habit_key = ? AND log_date = ?').get(req.user.id, key, date);
    if (exists) {
      db.prepare('DELETE FROM habit_logs WHERE id = ?').run(exists.id);
    } else {
      db.prepare('INSERT INTO habit_logs (user_id, habit_key, log_date, created_at) VALUES (?, ?, ?, ?)').run(req.user.id, key, date, Date.now());
    }
    res.json(snapshot(req.user.id, date));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
