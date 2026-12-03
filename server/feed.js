const crypto = require('crypto');
const { db } = require('./db');

/** 给用户准备一个长期有效的日历订阅口令，已存在就复用 */
function ensureToken(userId) {
  const row = db.prepare('SELECT cal_token FROM users WHERE id = ?').get(userId);
  if (row && row.cal_token) return row.cal_token;
  const token = crypto.randomBytes(16).toString('hex');
  db.prepare('UPDATE users SET cal_token = ? WHERE id = ?').run(token, userId);
  return token;
}

function normalize(row) {
  return {
    id: row.id,
    title: row.title || '会议',
    startAt: Number(row.start_at),
    endAt: Number(row.end_at),
    roomName: row.room_name || '',
    roomLocation: row.room_location || '',
    status: row.status,
    note: row.note || '',
    attendees: row.attendees || 0,
  };
}

/** 按订阅口令取这个人还没结束的会议 */
function rowsForToken(token) {
  if (!token || !/^[a-f0-9]{32}$/.test(token)) return null;
  const user = db.prepare('SELECT id, name FROM users WHERE cal_token = ?').get(token);
  if (!user) return null;
  const rows = db.prepare(`
    SELECT r.*, rooms.name AS room_name, rooms.location AS room_location
    FROM reservations r LEFT JOIN rooms ON rooms.id = r.room_id
    WHERE r.user_id = ? AND r.status IN ('confirmed', 'waitlist') AND r.end_at >= ?
    ORDER BY r.start_at LIMIT 500
  `).all(user.id, Date.now() - 86400000);
  return { user, items: rows.map(normalize) };
}

function icsDate(ts) {
  const d = new Date(Number(ts));
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`;
}

function esc(text) {
  return String(text == null ? '' : text)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function eventLines(item) {
  const place = [item.roomName, item.roomLocation].filter(Boolean).join(' ');
  const desc = [item.status === 'waitlist' ? '候补中' : '已确认', item.attendees ? `${item.attendees} 人` : '', item.note]
    .filter(Boolean).join(' · ');
  return [
    'BEGIN:VEVENT',
    `UID:meeting-${item.id}@xinghe`,
    `DTSTAMP:${icsDate(Date.now())}`,
    `DTSTART:${icsDate(item.startAt)}`,
    `DTEND:${icsDate(item.endAt)}`,
    `SUMMARY:${esc(item.title)}`,
    `LOCATION:${esc(place)}`,
    `DESCRIPTION:${esc(desc)}`,
    `STATUS:${item.status === 'waitlist' ? 'TENTATIVE' : 'CONFIRMED'}`,
    'END:VEVENT',
  ];
}

/** 一个整的日历文件：手机、Outlook、Google 日历都能直接订阅 */
function buildIcs(items, calName) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//XingHe//Meeting Room//CN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc(calName || '我的会议')}`,
    'X-WR-TIMEZONE:Asia/Shanghai',
  ];
  items.forEach((item) => { lines.push(...eventLines(item)); });
  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

module.exports = { ensureToken, rowsForToken, buildIcs, normalize };
