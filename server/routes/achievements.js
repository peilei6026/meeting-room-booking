'use strict';

const express = require('express');
const { db } = require('../db');
const { requireActive } = require('../permissions');
const time = require('../time');

const router = express.Router();

/** 连续专注天数：从今天（或昨天）往前数，遇到断档即止 */
function streakOf(userId, today) {
  const dates = db.prepare(
    'SELECT DISTINCT session_date FROM pomodoro_sessions WHERE user_id = ? ORDER BY session_date DESC',
  ).all(userId).map((r) => r.session_date);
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
}

router.get('/', requireActive, (req, res, next) => {
  try {
    const userId = req.user.id;
    const today = time.formatDate(Date.now());
    const monthKey = today.slice(0, 7);
    const [year, month] = monthKey.split('-').map(Number);
    const monthFrom = time.dayStart(`${monthKey}-01`);
    const nextMonth = month === 12 ? 1 : month + 1;
    const nextYear = month === 12 ? year + 1 : year;
    const monthTo = time.dayStart(`${nextYear}-${String(nextMonth).padStart(2, '0')}-01`);

    const pomoTotal = (db.prepare('SELECT COUNT(*) AS c FROM pomodoro_sessions WHERE user_id = ?').get(userId).c) || 0;
    const streak = streakOf(userId, today);

    const meetingsMonth = (db.prepare(
      `SELECT COUNT(*) AS c FROM reservations
       WHERE user_id = ? AND status = 'confirmed' AND start_at >= ? AND start_at < ?`,
    ).get(userId, monthFrom, monthTo).c) || 0;

    const checkin = db.prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN check_in_at <= start_at + 300000 THEN 1 ELSE 0 END) AS ontime
       FROM reservations
       WHERE user_id = ? AND check_in_at IS NOT NULL AND status != 'cancelled'`,
    ).get(userId);
    const checkinTotal = checkin.total || 0;
    const checkinOnTime = checkin.ontime || 0;
    const ontimeRate = checkinTotal ? Math.round((checkinOnTime / checkinTotal) * 100) : 0;

    const dayDone = (db.prepare('SELECT COUNT(*) AS c FROM day_tasks WHERE user_id = ? AND done = 1').get(userId).c) || 0;
    const quadDone = (db.prepare('SELECT COUNT(*) AS c FROM quadrant_tasks WHERE user_id = ? AND done = 1').get(userId).c) || 0;
    const tasksDone = dayDone + quadDone;

    const badges = [
      { key: 'focus-first', title: '专注起步', hint: '完成第 1 个番茄', current: Math.min(pomoTotal, 1), target: 1, done: pomoTotal >= 1 },
      { key: 'focus-50', title: '专注达人', hint: '累计 50 个番茄', current: Math.min(pomoTotal, 50), target: 50, done: pomoTotal >= 50 },
      { key: 'streak-7', title: '七日不断', hint: '连续 7 天都有专注', current: Math.min(streak, 7), target: 7, done: streak >= 7 },
      { key: 'meeting-10', title: '会议常客', hint: '本月开满 10 场会', current: Math.min(meetingsMonth, 10), target: 10, done: meetingsMonth >= 10 },
      {
        key: 'on-time',
        title: '守时之星',
        hint: '签到 5 次且准时率 ≥ 90%',
        current: Math.min(checkinTotal, 5),
        target: 5,
        done: checkinTotal >= 5 && ontimeRate >= 90,
      },
      { key: 'list-clear', title: '清单清道夫', hint: '完成 20 条待办', current: Math.min(tasksDone, 20), target: 20, done: tasksDone >= 20 },
    ];

    res.json({
      badges,
      stats: { pomoTotal, streak, meetingsMonth, checkinTotal, checkinOnTime, ontimeRate, tasksDone },
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
