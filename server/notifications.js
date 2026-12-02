'use strict';

const { db, getSetting } = require('./db');
const time = require('./time');

// 会前提醒默认提前量（分钟）；实际以系统配置 remind_minutes 为准
const REMIND_MINUTES = 15;

function create({ userId, type, title, body, refType, refId }) {
  const now = Date.now();
  const info = db.prepare(`
    INSERT INTO notifications (user_id, type, title, body, ref_type, ref_id, read_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
  `).run(userId, type, String(title || '').slice(0, 80), String(body || '').slice(0, 200),
    refType || '', refId == null ? null : Number(refId), now);
  return Number(info.lastInsertRowid);
}

/** 扫描即将开始的已确认预订，为其补一条未读会前提醒（按预订去重） */
function sweepReminders() {
  const now = Date.now();
  const remindMin = Math.max(1, Number(getSetting('remind_minutes', String(REMIND_MINUTES))) || REMIND_MINUTES);
  const remindMs = remindMin * 60 * 1000;
  const upcoming = db.prepare(`
    SELECT r.id, r.user_id, r.start_at, r.end_at, r.title,
           rooms.name AS room_name, rooms.location AS room_location
    FROM reservations r
    JOIN rooms ON rooms.id = r.room_id
    WHERE r.status = 'confirmed'
      AND r.start_at > ? AND r.start_at - ? <= ?
  `).all(now, now, remindMs);

  for (const r of upcoming) {
    const exists = db.prepare(
      "SELECT id FROM notifications WHERE ref_type = 'reservation' AND ref_id = ? AND type = 'reminder' AND user_id = ?",
    ).get(r.id, r.user_id);
    if (exists) continue;
    const startText = time.formatTime(r.start_at);
    const endText = time.formatTime(r.end_at);
    create({
      userId: r.user_id,
      type: 'reminder',
      title: '会议即将开始',
      body: `${startText}–${endText} · ${r.room_name}${r.room_location ? ` · ${r.room_location}` : ''} · ${r.title}`,
      refType: 'reservation',
      refId: r.id,
    });
  }
}

function serialize(row) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    refType: row.ref_type,
    refId: row.ref_id,
    read: row.read_at != null,
    createdAt: row.created_at,
  };
}

function listForUser(userId, { limit = 50 } = {}) {
  sweepReminders();
  const rows = db.prepare(`
    SELECT * FROM notifications
    WHERE user_id = ?
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `).all(userId, Number(limit) || 50);
  const unread = db.prepare(
    'SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read_at IS NULL',
  ).get(userId).c;
  return { items: rows.map(serialize), unreadCount: unread };
}

function markRead(id, userId) {
  db.prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL')
    .run(Date.now(), Number(id), userId);
}

function markAllRead(userId) {
  db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL')
    .run(Date.now(), userId);
}

module.exports = { create, sweepReminders, listForUser, markRead, markAllRead, REMIND_MINUTES };
