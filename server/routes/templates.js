'use strict';

const express = require('express');
const { db } = require('../db');
const { requireActive, requirePermission } = require('../permissions');
const { parseRoom, createReservation } = require('../reservations');
const { badRequest, notFound, conflict } = require('../errors');
const { audit, auditFailure } = require('../audit');
const time = require('../time');

const router = express.Router();
const WEEKDAY_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const MAX_TITLE = 60;

const baseSelect = `
  SELECT t.*, rooms.name AS room_name, rooms.location AS room_location, rooms.capacity AS room_capacity
  FROM meeting_templates t
  JOIN rooms ON rooms.id = t.room_id
`;

function mapTemplate(row) {
  return {
    id: row.id,
    title: row.title,
    roomId: row.room_id,
    roomName: row.room_name || '',
    roomLocation: row.room_location || '',
    roomCapacity: row.room_capacity || 0,
    attendees: row.attendees,
    weekday: row.weekday,
    weekdayText: WEEKDAY_CN[row.weekday] || '',
    startTime: row.start_time,
    endTime: row.end_time,
    note: row.note || '',
    active: row.active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function weekdayIndex(dateStr) {
  return new Date(time.dayStart(dateStr) + time.OFFSET_MS).getUTCDay();
}

/** 从 fromDate 起，最近一个符合 weekday、且开始时间还没过的日期 */
function nextDateOf(weekday, startTime, fromDate) {
  for (let i = 0; i <= 7; i += 1) {
    const date = time.addDays(fromDate, i);
    if (weekdayIndex(date) !== weekday) continue;
    if (time.toTs(date, startTime) > Date.now() + 60 * 1000) return date;
  }
  return time.addDays(fromDate, 7);
}

function loadInput(body) {
  const title = String((body && body.title) || '').trim();
  if (!title) throw badRequest('请填写会议主题');
  if (title.length > MAX_TITLE) throw badRequest(`会议主题不能超过 ${MAX_TITLE} 字`);

  const roomId = Number(body.roomId);
  const roomRow = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
  if (!roomRow) throw notFound('会议室不存在');
  if (roomRow.status !== 'active') throw badRequest('该会议室已停用');
  const room = parseRoom(roomRow);

  const attendees = body.attendees == null || body.attendees === '' ? 0 : Number(body.attendees);
  if (!Number.isInteger(attendees) || attendees < 0) throw badRequest('参会人数必须是非负整数');
  if (room.capacity > 0 && attendees > room.capacity) {
    throw badRequest(`参会人数超过会议室容纳上限（${room.capacity} 人）`);
  }

  let weekday;
  if (body.weekday !== undefined && body.weekday !== null && body.weekday !== '') {
    weekday = Number(body.weekday);
  } else if (time.isValidDateStr(body.date)) {
    weekday = weekdayIndex(body.date);
  } else {
    throw badRequest('请选择例会所在的星期');
  }
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw badRequest('星期取值应为 0-6');

  const startTime = String(body.startTime || '');
  const endTime = String(body.endTime || '');
  if (!time.isValidTimeStr(startTime) || !time.isValidTimeStr(endTime)) {
    throw badRequest('时间格式不正确（HH:MM）');
  }
  if (time.timeToMinutes(endTime) <= time.timeToMinutes(startTime)) {
    throw badRequest('结束时间必须晚于开始时间');
  }
  if (limitExceeded(room, startTime, endTime)) {
    throw badRequest(`该会议室开放时段为 ${room.openStart}–${room.openEnd}`);
  }

  const note = String(body.note || '').trim().slice(0, 200);
  return { title, roomId, attendees, weekday, startTime, endTime, note };
}

function limitExceeded(room, startTime, endTime) {
  return time.timeToMinutes(startTime) < time.timeToMinutes(room.openStart)
    || time.timeToMinutes(endTime) > time.timeToMinutes(room.openEnd);
}

function loadOwn(userId, id) {
  const row = db.prepare(`${baseSelect} WHERE t.id = ? AND t.user_id = ?`).get(id, userId);
  if (!row) throw notFound('例会模板不存在');
  return row;
}

router.get('/', requireActive, (req, res, next) => {
  try {
    const rows = db.prepare(`${baseSelect} WHERE t.user_id = ? ORDER BY t.weekday, t.start_time, t.id`)
      .all(req.user.id);
    res.json({ items: rows.map(mapTemplate) });
  } catch (err) {
    next(err);
  }
});

router.post('/', requirePermission('reservation:create'), (req, res, next) => {
  const meta = { module: 'template', action: 'create', targetType: 'template' };
  try {
    const data = loadInput(req.body || {});
    const now = Date.now();
    const info = db.prepare(`
      INSERT INTO meeting_templates
        (user_id, title, room_id, attendees, weekday, start_time, end_time, note, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(req.user.id, data.title, data.roomId, data.attendees, data.weekday,
      data.startTime, data.endTime, data.note, now, now);
    meta.targetId = info.lastInsertRowid;
    meta.targetLabel = data.title;
    audit(req, {
      ...meta,
      after: {
        title: data.title, weekday: WEEKDAY_CN[data.weekday],
        start: data.startTime, end: data.endTime,
      },
    });
    const row = db.prepare(`${baseSelect} WHERE t.id = ?`).get(info.lastInsertRowid);
    res.status(201).json({ template: mapTemplate(row) });
  } catch (err) {
    auditFailure(req, meta, err);
    next(err);
  }
});

router.put('/:id', requireActive, (req, res, next) => {
  const meta = { module: 'template', action: 'update', targetType: 'template' };
  try {
    const id = Number(req.params.id);
    const current = loadOwn(req.user.id, id);
    const data = loadInput(req.body || {});
    meta.targetId = id;
    meta.targetLabel = data.title;
    db.prepare(`
      UPDATE meeting_templates
      SET title = ?, room_id = ?, attendees = ?, weekday = ?, start_time = ?, end_time = ?, note = ?, updated_at = ?
      WHERE id = ?
    `).run(data.title, data.roomId, data.attendees, data.weekday,
      data.startTime, data.endTime, data.note, Date.now(), id);
    audit(req, {
      ...meta,
      before: { title: current.title, weekday: WEEKDAY_CN[current.weekday], start: current.start_time, end: current.end_time },
      after: { title: data.title, weekday: WEEKDAY_CN[data.weekday], start: data.startTime, end: data.endTime },
    });
    const row = db.prepare(`${baseSelect} WHERE t.id = ?`).get(id);
    res.json({ template: mapTemplate(row) });
  } catch (err) {
    auditFailure(req, meta, err);
    next(err);
  }
});

router.delete('/:id', requireActive, (req, res, next) => {
  const meta = { module: 'template', action: 'delete', targetType: 'template' };
  try {
    const id = Number(req.params.id);
    const current = loadOwn(req.user.id, id);
    meta.targetId = id;
    meta.targetLabel = current.title;
    db.prepare('DELETE FROM meeting_templates WHERE id = ?').run(id);
    audit(req, meta);
    res.json({ ok: true });
  } catch (err) {
    auditFailure(req, meta, err);
    next(err);
  }
});

/** 一键预订下一次例会；可传 date 覆盖目标日期 */
router.post('/:id/book', requirePermission('reservation:create'), (req, res, next) => {
  const meta = { module: 'reservation', action: 'create', targetType: 'reservation' };
  try {
    const id = Number(req.params.id);
    const row = loadOwn(req.user.id, id);
    const roomRow = db.prepare('SELECT * FROM rooms WHERE id = ?').get(row.room_id);
    if (!roomRow) throw notFound('例会关联的会议室不存在');
    if (roomRow.status !== 'active') throw badRequest('例会关联的会议室已停用，请先编辑例会');
    const room = parseRoom(roomRow);

    const body = req.body || {};
    let date;
    if (body.date) {
      if (!time.isValidDateStr(body.date)) throw badRequest('日期格式不正确');
      date = body.date;
    } else {
      date = nextDateOf(row.weekday, row.start_time, time.todayStr());
    }
    if (time.toTs(date, row.start_time) < Date.now() - 60 * 1000) {
      throw badRequest('该日期的时间已经过去，请换一天');
    }

    meta.targetLabel = row.title;
    let reservation;
    try {
      reservation = createReservation({
        user: req.user,
        room,
        input: {
          title: row.title,
          attendees: row.attendees,
          date,
          startTime: row.start_time,
          endTime: row.end_time,
          note: row.note,
        },
      });
    } catch (err) {
      if (err.code === 'CONFLICT') {
        const suggestDate = time.addDays(date, 7);
        throw conflict(`该时段已被占用，可以改订 ${suggestDate}`, {
          ...(err.extra || {}),
          suggestDate,
          suggestStartTime: row.start_time,
          suggestEndTime: row.end_time,
        });
      }
      throw err;
    }

    meta.targetId = reservation.id;
    audit(req, {
      ...meta,
      after: {
        id: reservation.id, room: reservation.roomName, title: reservation.title,
        date: reservation.date, start: reservation.startTime, end: reservation.endTime,
        status: reservation.status, templateId: id,
      },
    });
    res.status(201).json({
      reservation,
      date,
      weekdayText: WEEKDAY_CN[row.weekday],
      message: reservation.status === 'waitlist'
        ? `该时段已被占用，已进入候补队列（第 ${reservation.queuePosition} 位）`
        : `已预订 ${date} ${row.start_time}–${row.end_time}`,
    });
  } catch (err) {
    auditFailure(req, meta, err);
    next(err);
  }
});

module.exports = router;
