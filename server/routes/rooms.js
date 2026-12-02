'use strict';

const express = require('express');
const { db, getSettings } = require('../db');
const { requireActive, requirePermission, hasPermission } = require('../permissions');
const { parseRoom, getRules } = require('../reservations');
const { badRequest, notFound, conflict } = require('../errors');
const { audit, auditFailure, pick } = require('../audit');
const time = require('../time');

const router = express.Router();

const ROOM_FIELDS = [
  'name', 'location', 'capacity', 'equipment', 'open_start', 'open_end', 'status', 'sort_order',
];

function normalizeRoomInput(body) {
  const name = String(body.name || '').trim();
  if (!name) throw badRequest('请填写会议室名称');
  if (name.length > 40) throw badRequest('会议室名称不能超过 40 个字符');

  const location = String(body.location || '').trim();
  if (location.length > 60) throw badRequest('位置不能超过 60 个字符');

  const capacity = body.capacity === undefined || body.capacity === '' ? 0 : Number(body.capacity);
  if (!Number.isInteger(capacity) || capacity < 0 || capacity > 500) {
    throw badRequest('容纳人数需为 0–500 的整数');
  }

  let equipment = [];
  if (Array.isArray(body.equipment)) {
    equipment = body.equipment.map((x) => String(x).trim()).filter(Boolean);
  } else if (typeof body.equipment === 'string' && body.equipment.trim()) {
    equipment = body.equipment.split(/[,，、\s]+/).map((x) => x.trim()).filter(Boolean);
  }
  if (equipment.length > 12) throw badRequest('设备最多 12 项');
  if (equipment.some((x) => x.length > 20)) throw badRequest('设备名称过长');

  const defaults = getSettings();
  const openStart = String(body.openStart || defaults.work_start || '08:00');
  const openEnd = String(body.openEnd || defaults.work_end || '20:00');
  if (!time.isValidTimeStr(openStart) || !time.isValidTimeStr(openEnd)) {
    throw badRequest('开放时段格式不正确');
  }
  if (time.timeToMinutes(openStart) >= time.timeToMinutes(openEnd)) {
    throw badRequest('开放开始时间必须早于结束时间');
  }

  const status = body.status === 'disabled' ? 'disabled' : 'active';
  const sortOrder = Number.isInteger(Number(body.sortOrder)) ? Number(body.sortOrder) : 0;

  return {
    name,
    location,
    capacity,
    equipment: JSON.stringify(Array.from(new Set(equipment))),
    open_start: openStart,
    open_end: openEnd,
    status,
    sort_order: sortOrder,
  };
}

router.get('/', requireActive, (req, res) => {
  const includeDisabled = hasPermission(req, 'room:read') && req.query.includeDisabled === '1';
  const rows = db.prepare(`
    SELECT * FROM rooms ${includeDisabled ? '' : "WHERE status = 'active'"} ORDER BY sort_order, id
  `).all();
  res.json({
    rooms: rows.map(parseRoom),
    canManage: hasPermission(req, 'room:create') || hasPermission(req, 'room:update')
      || hasPermission(req, 'room:delete'),
    rules: getRules(),
  });
});

router.post('/', requirePermission('room:create'), (req, res, next) => {
  const meta = { module: 'room', action: 'create', targetType: 'room' };
  try {
    const data = normalizeRoomInput(req.body || {});
    const now = Date.now();
    const info = db.prepare(`
      INSERT INTO rooms (name, location, capacity, equipment, open_start, open_end, status, sort_order, created_at, updated_at)
      VALUES (@name, @location, @capacity, @equipment, @open_start, @open_end, @status, @sort_order, @created_at, @updated_at)
    `).run({ ...data, created_at: now, updated_at: now });
    const room = parseRoom(db.prepare('SELECT * FROM rooms WHERE id = ?').get(info.lastInsertRowid));
    audit(req, { ...meta, targetId: room.id, targetLabel: room.name, after: room });
    res.status(201).json({ room });
  } catch (err) {
    auditFailure(req, meta, err);
    next(err);
  }
});

router.put('/:id', requirePermission('room:update'), (req, res, next) => {
  const meta = { module: 'room', action: 'update', targetType: 'room' };
  try {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM rooms WHERE id = ?').get(id);
    if (!existing) throw notFound('会议室不存在');
    meta.targetId = id;
    meta.targetLabel = existing.name;
    const before = parseRoom(existing);

    const data = normalizeRoomInput({ ...before, ...req.body });
    db.prepare(`
      UPDATE rooms SET name=@name, location=@location, capacity=@capacity, equipment=@equipment,
        open_start=@open_start, open_end=@open_end, status=@status, sort_order=@sort_order, updated_at=@updated_at
      WHERE id=@id
    `).run({ ...data, updated_at: Date.now(), id });
    const room = parseRoom(db.prepare('SELECT * FROM rooms WHERE id = ?').get(id));
    audit(req, { ...meta, before: pick(before, ROOM_FIELDS), after: pick(room, ROOM_FIELDS) });
    res.json({ room });
  } catch (err) {
    auditFailure(req, meta, err);
    next(err);
  }
});

router.delete('/:id', requirePermission('room:delete'), (req, res, next) => {
  const meta = { module: 'room', action: 'soft_delete', targetType: 'room' };
  try {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM rooms WHERE id = ?').get(id);
    if (!existing) throw notFound('会议室不存在');
    meta.targetId = id;
    meta.targetLabel = existing.name;
    if (existing.status === 'disabled') throw badRequest('该会议室已停用');

    const upcoming = db.prepare(`
      SELECT COUNT(*) AS c FROM reservations
      WHERE room_id = ? AND status IN ('confirmed', 'waitlist') AND end_at > ?
    `).get(id, Date.now()).c;
    if (upcoming > 0) throw conflict('该会议室仍有未结束的预订，请先取消后再停用');

    db.prepare("UPDATE rooms SET status = 'disabled', updated_at = ? WHERE id = ?").run(Date.now(), id);
    const room = parseRoom(db.prepare('SELECT * FROM rooms WHERE id = ?').get(id));
    audit(req, {
      ...meta,
      before: pick(parseRoom(existing), ROOM_FIELDS),
      after: pick(room, ROOM_FIELDS),
    });
    res.json({ ok: true, room, message: '已停用，历史预订与审计记录保留' });
  } catch (err) {
    auditFailure(req, meta, err);
    next(err);
  }
});

module.exports = router;
