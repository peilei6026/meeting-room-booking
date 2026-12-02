'use strict';

/**
 * 生成当天演示预订（本地演示/展示页调试用，可重复执行）
 * 用法: npm run seed:demo
 */

const { db } = require('../server/db');
const { findConflicts, parseRoom } = require('../server/reservations');
const time = require('../server/time');

const today = time.todayStr();
const rooms = db.prepare("SELECT * FROM rooms WHERE status = 'active' ORDER BY sort_order, id").all()
  .map(parseRoom);
const user = db.prepare("SELECT * FROM users WHERE status = 'active' ORDER BY id LIMIT 1").get();

if (!rooms.length || !user) {
  console.log('缺少会议室或可用用户，请先启动一次服务以完成初始化');
  process.exit(1);
}

const plans = [
  { room: 0, start: '10:00', end: '11:00', title: '产品周会', attendees: 6 },
  { room: 1, start: '14:00', end: '15:30', title: '设计评审', attendees: 5 },
  { room: 2, start: '16:00', end: '17:00', title: '客户沟通', attendees: 3 },
  { room: 3, start: '17:30', end: '19:00', title: '全员分享', attendees: 24 },
];

let created = 0;
for (const plan of plans) {
  const room = rooms[plan.room];
  if (!room) continue;
  const startAt = time.toTs(today, plan.start);
  const endAt = time.toTs(today, plan.end);
  if (startAt <= Date.now()) continue;
  if (time.timeToMinutes(plan.start) < time.timeToMinutes(room.openStart)
    || time.timeToMinutes(plan.end) > time.timeToMinutes(room.openEnd)) continue;
  if (findConflicts(room.id, startAt, endAt).length) continue;
  const now = Date.now();
  db.prepare(`
    INSERT INTO reservations
      (room_id, user_id, title, attendees, start_at, end_at, status, note, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'confirmed', '演示数据', ?, ?)
  `).run(room.id, user.id, plan.title, plan.attendees, startAt, endAt, now, now);
  created += 1;
}

console.log(`已生成 ${created} 条当天演示预订（${today}）`);
