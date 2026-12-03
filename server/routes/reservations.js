'use strict';

const express = require('express');
const { db } = require('../db');
const { requireActive, requirePermission, hasPermission } = require('../permissions');
const {
  createReservation, updateReservation, cancelReservation, getReservationById,
  listReservations, getBookingGrid, getRules, parseRoom,
  getBusyByDate, getUtilization,
  checkInReservation, releaseReservation, createSeries,
} = require('../reservations');
const { badRequest, notFound, forbidden } = require('../errors');
const { audit, auditFailure } = require('../audit');
const time = require('../time');
const notify = require('../notifications');

const feed = require('../feed');
const router = express.Router();

router.get('/grid', requireActive, (req, res, next) => {
  try {
    const date = req.query.date || time.todayStr();
    if (!time.isValidDateStr(date)) throw badRequest('日期格式不正确');
    res.json(getBookingGrid(date, req.user.id));
  } catch (err) {
    next(err);
  }
});

router.get('/', requireActive, (req, res, next) => {
  try {
    const scope = req.query.scope === 'all' ? 'all' : (req.query.scope === 'invited' ? 'invited' : 'mine');
    if (scope === 'all' && !hasPermission(req, 'reservation:read')) {
      throw forbidden('无权查看全部预订');
    }
    const date = req.query.date || '';
    const dateFrom = req.query.dateFrom || '';
    const dateTo = req.query.dateTo || '';
    if (date && !time.isValidDateStr(date)) throw badRequest('日期格式不正确');
    if (dateFrom && !time.isValidDateStr(dateFrom)) throw badRequest('开始日期格式不正确');
    if (dateTo && !time.isValidDateStr(dateTo)) throw badRequest('结束日期格式不正确');
    const items = listReservations({
      date,
      dateFrom,
      dateTo,
      roomId: req.query.roomId ? Number(req.query.roomId) : null,
      status: req.query.status || '',
      scope,
      userId: req.user.id,
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

router.get('/busy', requireActive, (req, res, next) => {
  try {
    const date = req.query.date || time.todayStr();
    if (!time.isValidDateStr(date)) throw badRequest('日期格式不正确');
    res.json(getBusyByDate(date));
  } catch (err) {
    next(err);
  }
});

router.get('/utilization', requireActive, (req, res, next) => {
  try {
    const dateFrom = req.query.dateFrom || time.todayStr();
    const dateTo = req.query.dateTo || dateFrom;
    if (!time.isValidDateStr(dateFrom)) throw badRequest('开始日期格式不正确');
    if (!time.isValidDateStr(dateTo)) throw badRequest('结束日期格式不正确');
    if (time.dayStart(dateTo) < time.dayStart(dateFrom)) throw badRequest('结束日期不能早于开始日期');
    const span = (time.dayStart(dateTo) - time.dayStart(dateFrom)) / time.DAY_MS;
    if (span > 92) throw badRequest('统计区间最长 92 天');
    res.json(getUtilization(dateFrom, dateTo));
  } catch (err) {
    next(err);
  }
});

// 本月预订榜：按已确认场次排出谁最常用会议室
router.get('/leaderboard', requireActive, (req, res, next) => {
  try {
    const from = String(req.query.dateFrom || '');
    const to = String(req.query.dateTo || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      throw badRequest('日期格式应为 YYYY-MM-DD');
    }
    const rangeStart = Date.parse(`${from}T00:00:00+08:00`);
    const rangeEnd = Date.parse(`${to}T23:59:59+08:00`);
    const items = db.prepare(`
      SELECT u.id AS userId, u.name,
             COUNT(*) AS sessions,
             SUM(r.end_at - r.start_at) AS millis,
             SUM(COALESCE(r.attendees, 0)) AS people
      FROM reservations r JOIN users u ON u.id = r.user_id
      WHERE r.status = 'confirmed' AND r.start_at < ? AND r.end_at > ?
      GROUP BY u.id ORDER BY sessions DESC, millis DESC LIMIT 8
    `).all(rangeEnd, rangeStart).map((row, i) => ({
      rank: i + 1,
      userId: row.userId,
      name: row.name,
      sessions: row.sessions,
      minutes: Math.round((row.millis || 0) / 60000),
      people: row.people || 0,
    }));
    const total = db.prepare(`
      SELECT COUNT(*) AS c FROM reservations
      WHERE status = 'confirmed' AND start_at < ? AND end_at > ?
    `).get(rangeEnd, rangeStart).c || 0;
    res.json({ dateFrom: from, dateTo: to, total, items });
  } catch (err) {
    next(err);
  }
});

// 日历订阅地址与导出：把「我的会」同步进手机 / Outlook 日历
router.get('/feed-url', requireActive, (req, res, next) => {
  try {
    const token = feed.ensureToken(req.user.id);
    const base = req.baseUrl.replace(/\/api\/reservations$/, '');
    res.json({
      token,
      path: `${base}/api/public/calendar/${token}.ics`,
      downloadPath: `${base}/api/reservations/mine.ics`,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/mine.ics', requireActive, (req, res, next) => {
  try {
    const rows = db.prepare(`
      SELECT r.*, rooms.name AS room_name, rooms.location AS room_location
      FROM reservations r LEFT JOIN rooms ON rooms.id = r.room_id
      WHERE r.user_id = ? AND r.status IN ('confirmed', 'waitlist') AND r.end_at >= ?
      ORDER BY r.start_at LIMIT 500
    `).all(req.user.id, Date.now() - 86400000);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="my-meetings.ics"');
    res.send(feed.buildIcs(rows.map(feed.normalize), `我的会议 · ${req.user.name || ''}`));
  } catch (err) {
    next(err);
  }
});

router.get('/:id/ics', requireActive, (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const row = db.prepare(`
      SELECT r.*, rooms.name AS room_name, rooms.location AS room_location
      FROM reservations r LEFT JOIN rooms ON rooms.id = r.room_id WHERE r.id = ?
    `).get(id);
    if (!row) throw notFound('预订不存在');
    if (row.user_id !== req.user.id && !hasPermission(req, 'reservation:read')) {
      throw forbidden('无权查看他人预订');
    }
    const item = feed.normalize(row);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="meeting-${id}.ics"`);
    res.send(feed.buildIcs([item], item.title));
  } catch (err) {
    next(err);
  }
});

router.get('/:id', requireActive, (req, res, next) => {
  try {
    const item = getReservationById(Number(req.params.id));
    if (!item) throw notFound('预订不存在');
    if (item.userId !== req.user.id && !hasPermission(req, 'reservation:read')) {
      throw forbidden('无权查看他人预订');
    }
    res.json({ reservation: item });
  } catch (err) {
    next(err);
  }
});

router.post('/series', requirePermission('reservation:create'), (req, res, next) => {
  const meta = { module: 'reservation', action: 'create-series', targetType: 'reservation' };
  try {
    const body = req.body || {};
    const roomRow = db.prepare('SELECT * FROM rooms WHERE id = ?').get(Number(body.roomId));
    if (!roomRow) throw notFound('会议室不存在');
    const room = parseRoom(roomRow);
    if (room.status !== 'active') throw badRequest('该会议室已停用');
    meta.targetLabel = String(body.title || '').slice(0, 60);

    const { created, skipped } = createSeries({ user: req.user, room, input: body });
    meta.targetId = created.length ? created[0].id : '';
    audit(req, {
      ...meta,
      after: {
        title: meta.targetLabel,
        created: created.length,
        skipped: skipped.length,
        dates: created.map((c) => c.date).join(','),
      },
    });
    for (const item of created) {
      notify.create({
        userId: req.user.id,
        type: 'created',
        title: '周期预订成功',
        body: `${item.date} ${item.startTime}–${item.endTime} · ${item.roomName} · ${item.title}`,
        refType: 'reservation',
        refId: item.id,
      });
      for (const person of item.invitees || []) {
        notify.create({
          userId: person.userId,
          type: 'info',
          title: '会议邀请',
          body: `${item.date} ${item.startTime}–${item.endTime} · ${item.roomName} · ${item.title}（预订人 ${item.userName}）`,
          refType: 'reservation',
          refId: item.id,
        });
      }
    }
    res.status(201).json({
      created,
      skipped,
      message: created.length
        ? `已订好 ${created.length} 场${skipped.length ? `，${skipped.length} 场因冲突跳过` : ''}`
        : '这几周该时段都已被占用',
      rules: getRules(),
    });
  } catch (err) {
    auditFailure(req, meta, err);
    next(err);
  }
});

router.post('/:id/checkin', requireActive, (req, res, next) => {
  const meta = { module: 'reservation', action: 'checkin', targetType: 'reservation' };
  try {
    const id = Number(req.params.id);
    const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
    if (!row) throw notFound('预订不存在');
    const isParticipant = row.user_id === req.user.id || db.prepare(
      'SELECT 1 FROM reservation_invitees WHERE reservation_id = ? AND user_id = ?',
    ).get(id, req.user.id);
    if (!isParticipant && !hasPermission(req, 'reservation:update')) {
      throw forbidden('无权为他人预订签到');
    }
    meta.targetId = id;
    meta.targetLabel = row.title;
    const reservation = checkInReservation({ id, operatorId: req.user.id });
    audit(req, { ...meta, after: { checkInAt: reservation.checkInAt } });
    res.json({ reservation, message: '已签到' });
  } catch (err) {
    auditFailure(req, meta, err);
    next(err);
  }
});

router.post('/:id/release', requireActive, (req, res, next) => {
  const meta = { module: 'reservation', action: 'release', targetType: 'reservation' };
  try {
    const id = Number(req.params.id);
    const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
    if (!row) throw notFound('预订不存在');
    const isOwner = row.user_id === req.user.id;
    if (!isOwner && !hasPermission(req, 'reservation:delete')) {
      throw forbidden('无权释放他人预订');
    }
    meta.targetId = id;
    meta.targetLabel = row.title;
    const { reservation, promoted } = releaseReservation({
      id,
      operatorId: req.user.id,
      reason: (req.body || {}).reason,
    });
    audit(req, {
      ...meta,
      before: { status: 'confirmed' },
      after: { status: reservation.status, cancelReason: reservation.cancelReason, promotedCount: promoted.length },
    });
    for (const item of promoted) {
      notify.create({
        userId: item.userId,
        type: 'promoted',
        title: '候补已转正',
        body: `${item.date} ${item.startTime}–${item.endTime} · ${item.roomName} · ${item.title}`,
        refType: 'reservation',
        refId: item.id,
      });
    }
    res.json({
      reservation,
      promoted,
      message: promoted.length ? `已释放，${promoted.length} 个候补已转正` : '已释放房间',
    });
  } catch (err) {
    auditFailure(req, meta, err);
    next(err);
  }
});

router.post('/', requirePermission('reservation:create'), (req, res, next) => {
  const meta = { module: 'reservation', action: 'create', targetType: 'reservation' };
  try {
    const body = req.body || {};
    const roomRow = db.prepare('SELECT * FROM rooms WHERE id = ?').get(Number(body.roomId));
    if (!roomRow) throw notFound('会议室不存在');
    const room = parseRoom(roomRow);
    if (room.status !== 'active') throw badRequest('该会议室已停用');
    meta.targetLabel = String(body.title || '').slice(0, 60);

    const reservation = createReservation({ user: req.user, room, input: body });
    meta.targetId = reservation.id;
    audit(req, {
      ...meta,
      after: {
        id: reservation.id, room: reservation.roomName, title: reservation.title,
        date: reservation.date, start: reservation.startTime, end: reservation.endTime,
        status: reservation.status,
        invitees: (reservation.invitees || []).map((i) => i.name).join('、'),
      },
    });
    if (reservation.status === 'confirmed') {
      for (const person of reservation.invitees || []) {
        notify.create({
          userId: person.userId,
          type: 'info',
          title: '会议邀请',
          body: `${reservation.date} ${reservation.startTime}–${reservation.endTime} · ${reservation.roomName} · ${reservation.title}（预订人 ${reservation.userName}）`,
          refType: 'reservation',
          refId: reservation.id,
        });
      }
    }
    notify.create({
      userId: req.user.id,
      type: reservation.status === 'waitlist' ? 'waitlist' : 'created',
      title: reservation.status === 'waitlist' ? '已进入候补队列' : '预订成功',
      body: `${reservation.date} ${reservation.startTime}–${reservation.endTime} · ${reservation.roomName} · ${reservation.title}`,
      refType: 'reservation',
      refId: reservation.id,
    });
    res.status(201).json({
      reservation,
      waitlisted: reservation.status === 'waitlist',
      message: reservation.status === 'waitlist'
        ? `该时段已被占用，已进入候补队列（第 ${reservation.queuePosition} 位）`
        : '预订成功',
      rules: getRules(),
    });
  } catch (err) {
    auditFailure(req, meta, err);
    next(err);
  }
});

router.put('/:id', requireActive, (req, res, next) => {
  const meta = { module: 'reservation', action: 'update', targetType: 'reservation' };
  try {
    const id = Number(req.params.id);
    const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
    if (!row) throw notFound('预订不存在');
    const isOwner = row.user_id === req.user.id;
    if (!isOwner && !hasPermission(req, 'reservation:update')) {
      throw forbidden('无权修改他人预订');
    }
    if (row.status === 'cancelled') throw badRequest('已取消的预订不能修改');
    meta.targetId = id;
    meta.targetLabel = row.title;
    const before = getReservationById(id);

    const reservation = updateReservation({ id, user: req.user, input: req.body || {} });
    audit(req, {
      ...meta,
      before: {
        title: before.title, date: before.date, start: before.startTime,
        end: before.endTime, attendees: before.attendees,
      },
      after: {
        title: reservation.title, date: reservation.date, start: reservation.startTime,
        end: reservation.endTime, attendees: reservation.attendees,
      },
    });
    res.json({ reservation, message: '修改成功' });
  } catch (err) {
    auditFailure(req, meta, err);
    next(err);
  }
});

router.post('/:id/cancel', requireActive, (req, res, next) => {
  const meta = { module: 'reservation', action: 'cancel', targetType: 'reservation' };
  try {
    const id = Number(req.params.id);
    const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
    if (!row) throw notFound('预订不存在');
    const isOwner = row.user_id === req.user.id;
    if (!isOwner && !hasPermission(req, 'reservation:delete')) {
      throw forbidden('无权取消他人预订');
    }
    meta.targetId = id;
    meta.targetLabel = row.title;
    const before = getReservationById(id);

    const { reservation, promoted } = cancelReservation({
      id,
      operatorId: req.user.id,
      reason: (req.body || {}).reason,
    });

    audit(req, {
      ...meta,
      before: { status: before.status, date: before.date, start: before.startTime, end: before.endTime },
      after: {
        status: reservation.status, cancelReason: reservation.cancelReason,
        promotedCount: promoted.length,
      },
    });
    for (const item of promoted) {
      audit(req, {
        module: 'reservation',
        action: 'promote',
        targetType: 'reservation',
        targetId: item.id,
        targetLabel: item.title,
        actorName: '系统（候补自动晋升）',
        actorOpenId: 'system',
        actorRole: 'system',
        before: { status: 'waitlist' },
        after: { status: 'confirmed', date: item.date, start: item.startTime, end: item.endTime },
      });
      notify.create({
        userId: item.userId,
        type: 'promoted',
        title: '候补已转正',
        body: `${item.date} ${item.startTime}–${item.endTime} · ${item.roomName} · ${item.title}`,
        refType: 'reservation',
        refId: item.id,
      });
    }
    res.json({
      reservation,
      promoted,
      message: promoted.length
        ? `已取消，${promoted.length} 个候补预订已自动转正`
        : '已取消预订',
    });
  } catch (err) {
    auditFailure(req, meta, err);
    next(err);
  }
});

module.exports = router;
