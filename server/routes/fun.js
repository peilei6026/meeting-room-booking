const express = require('express');
const { db } = require('../db');
const { requireActive } = require('../permissions');
const { badRequest } = require('../errors');

const router = express.Router();

const STAGES = [
  { min: 0, name: '蛋', emoji: '🥚' },
  { min: 40, name: '幼崽', emoji: '🐣' },
  { min: 120, name: '少年', emoji: '🐥' },
  { min: 260, name: '成年', emoji: '🐼' },
  { min: 460, name: '大佬', emoji: '🦄' },
];

const ACTIONS = [
  { key: 'feed', label: '喂一口', emoji: '🥕' },
  { key: 'pat', label: '撸一撸', emoji: '🫳' },
  { key: 'play', label: '陪它玩', emoji: '🎾' },
];

function dayStr(ts) {
  return new Date(Number(ts) + 8 * 3600000).toISOString().slice(0, 10);
}

function shiftDay(str, n) {
  const [y, m, d] = str.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0) + n * 86400000);
  return dt.toISOString().slice(0, 10);
}

function stageOf(xp) {
  let idx = 0;
  STAGES.forEach((s, i) => { if (xp >= s.min) idx = i; });
  const cur = STAGES[idx];
  const next = STAGES[idx + 1] || null;
  return {
    key: idx,
    name: cur.name,
    emoji: cur.emoji,
    nextName: next ? next.name : null,
    nextAt: next ? next.min : null,
    progress: next ? Math.round(((xp - cur.min) / (next.min - cur.min)) * 100) : 100,
    toNext: next ? next.min - xp : 0,
  };
}

function petSnapshot(userId) {
  const today = dayStr(Date.now());
  const count = (sql, ...args) => {
    try { return Number(db.prepare(sql).get(...args).n || 0); } catch (err) { return 0; }
  };
  const sessions = count('SELECT COUNT(*) AS n FROM reservations WHERE user_id = ?', userId);
  const pomos = count('SELECT COUNT(*) AS n FROM pomodoro_sessions WHERE user_id = ?', userId);
  const habits = count('SELECT COUNT(*) AS n FROM habit_logs WHERE user_id = ?', userId);
  const tasksDone = count('SELECT COUNT(*) AS n FROM day_tasks WHERE user_id = ? AND done = 1', userId);
  const pats = count('SELECT COUNT(*) AS n FROM pet_logs WHERE user_id = ?', userId);
  const xp = sessions * 3 + pomos * 5 + habits * 4 + tasksDone * 3 + pats * 8;
  const stage = stageOf(xp);

  const todayRows = db.prepare('SELECT action FROM pet_logs WHERE user_id = ? AND action_date = ?').all(userId, today);
  const doneToday = new Set(todayRows.map((r) => r.action));

  // 连续互动天数
  const rows = db.prepare('SELECT DISTINCT action_date FROM pet_logs WHERE user_id = ? AND action_date >= ?').all(userId, shiftDay(today, -400));
  const days = new Set(rows.map((r) => r.action_date));
  let streak = 0;
  let cursor = days.has(today) ? today : shiftDay(today, -1);
  while (days.has(cursor)) { streak += 1; cursor = shiftDay(cursor, -1); }

  const allDone = doneToday.size >= ACTIONS.length;
  const mood = allDone ? '今天被伺候得很舒服' : (doneToday.size ? '心情不错，还想要' : '有点无聊，来陪陪我');

  return {
    xp, stage, actions: ACTIONS.map((a) => ({ ...a, done: doneToday.has(a.key) })),
    doneCount: doneToday.size,
    total: ACTIONS.length,
    streak,
    mood,
    sources: { sessions, pomos, habits, tasksDone, pats },
  };
}

router.get('/pet', requireActive, (req, res, next) => {
  try {
    res.json(petSnapshot(req.user.id));
  } catch (err) {
    next(err);
  }
});

router.post('/pet/action', requireActive, (req, res, next) => {
  try {
    const key = String((req.body || {}).action || '');
    if (!ACTIONS.some((a) => a.key === key)) throw badRequest('未知的互动');
    const today = dayStr(Date.now());
    const exists = db.prepare('SELECT id FROM pet_logs WHERE user_id = ? AND action = ? AND action_date = ?').get(req.user.id, key, today);
    if (exists) throw badRequest('今天已经做过了，明天再来');
    db.prepare('INSERT INTO pet_logs (user_id, action, action_date, created_at) VALUES (?, ?, ?, ?)').run(req.user.id, key, today, Date.now());
    res.json(petSnapshot(req.user.id));
  } catch (err) {
    next(err);
  }
});

function daysUntil(dateStr) {
  const today = dayStr(Date.now());
  const a = Date.parse(today + 'T00:00:00Z');
  const b = Date.parse(dateStr + 'T00:00:00Z');
  return Math.round((b - a) / 86400000);
}

router.get('/countdowns', requireActive, (req, res, next) => {
  try {
    const items = db.prepare('SELECT id, title, target_date, emoji FROM countdowns WHERE user_id = ?').all(req.user.id)
      .map((r) => ({ id: r.id, title: r.title, emoji: r.emoji || '📌', targetDate: r.target_date, days: daysUntil(r.target_date) }))
      .sort((x, y) => x.days - y.days);
    res.json({ today: dayStr(Date.now()), items });
  } catch (err) {
    next(err);
  }
});

router.post('/countdowns', requireActive, (req, res, next) => {
  try {
    const body = req.body || {};
    const title = String(body.title || '').trim().slice(0, 20);
    const targetDate = String(body.targetDate || '');
    const emoji = String(body.emoji || '📌').slice(0, 4);
    if (!title) throw badRequest('给它起个名字');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) throw badRequest('日期格式不对');
    const n = db.prepare('SELECT COUNT(*) AS n FROM countdowns WHERE user_id = ?').get(req.user.id).n;
    if (n >= 8) throw badRequest('最多记 8 个，删掉旧的再加');
    db.prepare('INSERT INTO countdowns (user_id, title, target_date, emoji, created_at) VALUES (?, ?, ?, ?, ?)').run(req.user.id, title, targetDate, emoji, Date.now());
    const items = db.prepare('SELECT id, title, target_date, emoji FROM countdowns WHERE user_id = ?').all(req.user.id)
      .map((r) => ({ id: r.id, title: r.title, emoji: r.emoji || '📌', targetDate: r.target_date, days: daysUntil(r.target_date) }))
      .sort((x, y) => x.days - y.days);
    res.json({ today: dayStr(Date.now()), items });
  } catch (err) {
    next(err);
  }
});

router.delete('/countdowns/:id', requireActive, (req, res, next) => {
  try {
    const row = db.prepare('SELECT id FROM countdowns WHERE id = ? AND user_id = ?').get(Number(req.params.id), req.user.id);
    if (!row) throw badRequest('没找到这个倒数日');
    db.prepare('DELETE FROM countdowns WHERE id = ?').run(row.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
