'use strict';

const { db, getSettings, featuresOf } = require('./db');
const { ApiError, badRequest, conflict: conflictError, notFound } = require('./errors');
const time = require('./time');

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function getRules() {
  const s = getSettings();
  const slotMinutes = clampInt(s.slot_minutes, 5, 240, 30);
  return {
    slotMinutes,
    maxDurationMinutes: clampInt(s.max_duration_minutes, slotMinutes, 1440, 180),
    conflictStrategy: s.conflict_strategy === 'waitlist' ? 'waitlist' : 'reject',
    workStart: time.isValidTimeStr(s.work_start) ? s.work_start : '08:00',
    workEnd: time.isValidTimeStr(s.work_end) ? s.work_end : '20:00',
    auditRetentionMonths: clampInt(s.audit_retention_months, 1, 120, 12),
    displayTitleMode: ['full', 'short', 'hidden'].includes(s.display_title_mode)
      ? s.display_title_mode : 'full',
    noCheckinReleaseMinutes: clampInt(s.no_checkin_release_minutes, 0, 120, 15),
    features: featuresOf(s),
  };
}

/** 功能开关校验：关掉的功能在接口层直接拒绝，避免绕过前端直调 */
function requireFeature(name, label) {
  const features = featuresOf(getSettings());
  if (!features[name]) {
    throw badRequest(`${label}功能已在系统配置中关闭`);
  }
}

/** 展示端会议主题脱敏：完整 / 简称（前 6 个字）/ 隐藏 */
function maskTitle(title, mode) {
  const text = String(title || '');
  if (mode === 'hidden') return '';
  if (mode === 'short') {
    const chars = Array.from(text);
    return chars.length > 6 ? `${chars.slice(0, 6).join('')}…` : text;
  }
  return text;
}

function parseRoom(row) {
  if (!row) return null;
  let equipment = [];
  try {
    const parsed = JSON.parse(row.equipment || '[]');
    if (Array.isArray(parsed)) equipment = parsed.map(String);
  } catch (err) {
    equipment = [];
  }
  return {
    id: row.id,
    name: row.name,
    location: row.location,
    capacity: row.capacity,
    equipment,
    openStart: row.open_start,
    openEnd: row.open_end,
    status: row.status,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function displayEndTime(startAt, endAt) {
  const startDate = time.formatDate(startAt);
  const endDate = time.formatDate(endAt);
  if (endDate !== startDate) {
    if (endAt === time.toTs(time.addDays(startDate, 1), '00:00')) return '24:00';
    return `${endDate} ${time.formatTime(endAt)}`;
  }
  return time.formatTime(endAt);
}

function serializeReservation(row) {
  if (!row) return null;
  return {
    id: row.id,
    roomId: row.room_id,
    roomName: row.room_name || '',
    roomLocation: row.room_location || '',
    userId: row.user_id,
    userName: row.user_name || '',
    title: row.title,
    attendees: row.attendees,
    note: row.note || '',
    startAt: row.start_at,
    endAt: row.end_at,
    date: time.formatDate(row.start_at),
    startTime: time.formatTime(row.start_at),
    endTime: displayEndTime(row.start_at, row.end_at),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    cancelledAt: row.cancelled_at || null,
    cancelReason: row.cancel_reason || '',
    promotedAt: row.promoted_at || null,
    queuePosition: row.queue_position || null,
    checkInAt: row.check_in_at || null,
    invitees: [],
  };
}

/** 批量取参会人，避免按行查询造成 N+1 */
function attachInvitees(items) {
  if (!items || !items.length) return items;
  const ids = items.map((i) => i.id).filter((n) => Number.isInteger(n));
  if (!ids.length) return items;
  const params = ids;
  const rows = db.prepare(`
    SELECT ri.reservation_id, ri.user_id, u.name, u.department, u.position
    FROM reservation_invitees ri
    JOIN users u ON u.id = ri.user_id
    WHERE ri.reservation_id IN (${ids.map(() => '?').join(',')})
    ORDER BY u.name
  `).all(...params);
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.reservation_id)) map.set(row.reservation_id, []);
    map.get(row.reservation_id).push({
      userId: row.user_id,
      name: row.name || '',
      department: row.department || '',
      position: row.position || '',
    });
  }
  for (const item of items) item.invitees = map.get(item.id) || [];
  return items;
}

/** 规范化参会人入参：去重、去掉预订人自己、只保留有效启用账号 */
function normalizeInviteeIds(raw, ownerId) {
  if (!featuresOf(getSettings()).invitees) return raw === undefined ? null : [];
  if (raw === undefined) return null; // 未传表示不改动
  const list = Array.isArray(raw) ? raw : [];
  const ids = [...new Set(list.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))]
    .filter((id) => id !== Number(ownerId));
  if (!ids.length) return [];
  const rows = db.prepare(`
    SELECT id FROM users
    WHERE id IN (${ids.map(() => '?').join(',')}) AND status = 'active'
  `).all(...ids);
  const ok = new Set(rows.map((r) => r.id));
  return ids.filter((id) => ok.has(id));
}

function setInvitees(reservationId, ids) {
  db.prepare('DELETE FROM reservation_invitees WHERE reservation_id = ?').run(reservationId);
  const now = Date.now();
  const insert = db.prepare(
    'INSERT OR IGNORE INTO reservation_invitees (reservation_id, user_id, created_at) VALUES (?, ?, ?)',
  );
  for (const userId of ids) insert.run(reservationId, userId, now);
}

const baseSelect = `
  SELECT r.*, u.name AS user_name, rooms.name AS room_name, rooms.location AS room_location
  FROM reservations r
  JOIN users u ON u.id = r.user_id
  JOIN rooms ON rooms.id = r.room_id
`;

function findConflicts(roomId, startAt, endAt, excludeId) {
  const sql = `${baseSelect}
    WHERE r.room_id = ? AND r.status = 'confirmed' AND r.start_at < ? AND r.end_at > ?
    ${excludeId ? 'AND r.id <> ?' : ''}
    ORDER BY r.start_at`;
  const params = excludeId ? [roomId, endAt, startAt, excludeId] : [roomId, endAt, startAt];
  return db.prepare(sql).all(...params).map(serializeReservation);
}

function queuePositionOf(row) {
  if (row.status !== 'waitlist') return null;
  const c = db.prepare(`
    SELECT COUNT(*) AS c FROM reservations
    WHERE room_id = ? AND status = 'waitlist'
      AND (created_at < ? OR (created_at = ? AND id <= ?))
  `).get(row.room_id, row.created_at, row.created_at, row.id);
  return c.c;
}

function getReservationById(id) {
  const row = db.prepare(`${baseSelect} WHERE r.id = ?`).get(id);
  if (!row) return null;
  const item = serializeReservation(row);
  item.queuePosition = queuePositionOf(row);
  attachInvitees([item]);
  return item;
}

function validateBooking({ room, title, attendees, date, startTime, endTime, rules }) {
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) throw badRequest('请填写会议主题');
  if (cleanTitle.length > 60) throw badRequest('会议主题不能超过 60 个字符');

  if (!time.isValidDateStr(date)) throw badRequest('日期格式不正确');
  if (!time.isValidTimeStr(startTime) || !time.isValidTimeStr(endTime)) {
    throw badRequest('时间格式不正确');
  }

  const startAt = time.toTs(date, startTime);
  const endAt = time.toTs(date, endTime);
  if (!(endAt > startAt)) throw badRequest('结束时间必须晚于开始时间');

  const dayStart = time.dayStart(date);
  if (endAt > dayStart + time.DAY_MS) throw badRequest('不支持跨天预订');

  const duration = endAt - startAt;
  const slotMs = rules.slotMinutes * time.MINUTE_MS;
  if (duration % slotMs !== 0) {
    throw badRequest(`预订时长必须是 ${rules.slotMinutes} 分钟的整数倍`);
  }
  if (duration > rules.maxDurationMinutes * time.MINUTE_MS) {
    throw badRequest(`单次预订最长 ${rules.maxDurationMinutes} 分钟`);
  }

  const startMin = time.timeToMinutes(startTime);
  const endMin = time.timeToMinutes(endTime);
  const openStart = time.timeToMinutes(room.openStart);
  const openEnd = time.timeToMinutes(room.openEnd);
  if (startMin < openStart || endMin > openEnd) {
    throw badRequest(`该会议室开放时段为 ${room.openStart}–${room.openEnd}`);
  }
  const alignedStart = startMin % rules.slotMinutes === 0;
  const alignedEnd = endMin === 24 * 60 || endMin % rules.slotMinutes === 0;
  if (!alignedStart || !alignedEnd) {
    throw badRequest(`预订时间需按 ${rules.slotMinutes} 分钟时间槽对齐`);
  }

  if (startAt < Date.now() - 60 * 1000) throw badRequest('不能预订已经过去的时段');

  const count = attendees === undefined || attendees === null || attendees === ''
    ? 0 : Number(attendees);
  if (!Number.isInteger(count) || count < 0) throw badRequest('参会人数必须是非负整数');
  if (room.capacity > 0 && count > room.capacity) {
    throw badRequest(`参会人数超过会议室容纳上限（${room.capacity} 人）`);
  }

  return { title: cleanTitle, attendees: count, startAt, endAt };
}

function insertReservation({ roomId, userId, title, attendees, startAt, endAt, status, note }) {
  const now = Date.now();
  const info = db.prepare(`
    INSERT INTO reservations
      (room_id, user_id, title, attendees, start_at, end_at, status, note, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(roomId, userId, title, attendees, startAt, endAt, status,
    String(note || '').slice(0, 200), now, now);
  return Number(info.lastInsertRowid);
}

function createReservation({ user, room, input }) {
  const rules = getRules();
  const data = validateBooking({
    room,
    title: input.title,
    attendees: input.attendees,
    date: input.date,
    startTime: input.startTime,
    endTime: input.endTime,
    rules,
  });

  const create = db.transaction(() => {
    const conflicts = findConflicts(room.id, data.startAt, data.endAt);
    let status = 'confirmed';
    if (conflicts.length > 0) {
      if (rules.conflictStrategy === 'reject') {
        throw conflictError('该时段已被预订，请选择其他时间', {
          conflicts: conflicts.map((c) => ({
            id: c.id,
            title: c.title,
            startTime: c.startTime,
            endTime: c.endTime,
            userName: c.userName,
          })),
        });
      }
      status = 'waitlist';
    }
    const id = insertReservation({
      roomId: room.id,
      userId: user.id,
      title: data.title,
      attendees: data.attendees,
      startAt: data.startAt,
      endAt: data.endAt,
      status,
      note: input.note,
    });
    const inviteeIds = normalizeInviteeIds(input.inviteeIds, user.id);
    if (inviteeIds && inviteeIds.length) setInvitees(id, inviteeIds);
    return id;
  });

  return getReservationById(create());
}

function updateReservation({ id, user, input }) {
  const existingRow = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
  if (!existingRow) throw notFound('预订不存在');
  if (existingRow.status === 'cancelled') throw badRequest('已取消的预订不能修改');

  const roomRow = db.prepare('SELECT * FROM rooms WHERE id = ?').get(existingRow.room_id);
  if (!roomRow) throw notFound('会议室不存在');
  const room = parseRoom(roomRow);
  const rules = getRules();
  const data = validateBooking({
    room,
    title: input.title,
    attendees: input.attendees,
    date: input.date,
    startTime: input.startTime,
    endTime: input.endTime,
    rules,
  });

  const run = db.transaction(() => {
    if (existingRow.status === 'confirmed') {
      const conflicts = findConflicts(existingRow.room_id, data.startAt, data.endAt, id);
      if (conflicts.length > 0) {
        throw conflictError('该时段已被预订，请选择其他时间', {
          conflicts: conflicts.map((c) => ({
            id: c.id,
            title: c.title,
            startTime: c.startTime,
            endTime: c.endTime,
            userName: c.userName,
          })),
        });
      }
    }
    db.prepare(`
      UPDATE reservations
      SET title = ?, attendees = ?, start_at = ?, end_at = ?, note = ?, updated_at = ?
      WHERE id = ?
    `).run(data.title, data.attendees, data.startAt, data.endAt,
      String(input.note || '').slice(0, 200), Date.now(), id);

    const inviteeIds = normalizeInviteeIds(input.inviteeIds, existingRow.user_id);
    if (inviteeIds !== null) setInvitees(id, inviteeIds);
  });
  run();
  return getReservationById(id);
}

function cancelReservation({ id, operatorId, reason }) {
  const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
  if (!row) throw notFound('预订不存在');
  if (row.status === 'cancelled') throw badRequest('该预订已取消');

  const run = db.transaction(() => {
    db.prepare(`
      UPDATE reservations
      SET status = 'cancelled', cancelled_at = ?, cancelled_by = ?, cancel_reason = ?, updated_at = ?
      WHERE id = ?
    `).run(Date.now(), operatorId, String(reason || '').slice(0, 200), Date.now(), id);
  });
  run();
  const promoted = row.status === 'confirmed' ? promoteWaitlist(row.room_id) : [];
  return { reservation: getReservationById(id), promoted };
}

/** 取消已确认预订后，自动晋升最早且不冲突的候补 */
function promoteWaitlist(roomId) {
  const now = Date.now();
  const candidates = db.prepare(`
    SELECT * FROM reservations
    WHERE room_id = ? AND status = 'waitlist'
    ORDER BY created_at, id
  `).all(roomId);

  db.prepare(`
    UPDATE reservations
    SET status = 'cancelled', cancelled_at = ?, cancel_reason = '候补已过期', updated_at = ?
    WHERE room_id = ? AND status = 'waitlist' AND start_at <= ?
  `).run(now, now, roomId, now);

  const promoted = [];
  for (const row of candidates) {
    if (row.start_at <= now) continue;
    const conflicts = findConflicts(roomId, row.start_at, row.end_at, row.id);
    if (conflicts.length > 0) continue;
    db.prepare(`
      UPDATE reservations SET status = 'confirmed', promoted_at = ?, updated_at = ? WHERE id = ?
    `).run(now, now, row.id);
    promoted.push(getReservationById(row.id));
  }
  return promoted;
}

/** 签到：会前 15 分钟起、会议结束前都可签 */
function checkInReservation({ id, operatorId }) {
  requireFeature('checkin', '会议签到');
  const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
  if (!row) throw notFound('预订不存在');
  if (row.status === 'cancelled') throw badRequest('已取消的预订不能签到');
  if (row.status === 'waitlist') throw badRequest('候补预订转正后才能签到');
  if (row.check_in_at) return getReservationById(id);

  const now = Date.now();
  if (now < row.start_at - 15 * time.MINUTE_MS) throw badRequest('会议开始前 15 分钟内才能签到');
  if (now > row.end_at) throw badRequest('会议已结束，不能再签到');

  db.prepare('UPDATE reservations SET check_in_at = ?, updated_at = ? WHERE id = ?')
    .run(now, now, id);
  return getReservationById(id);
}

/** 超时未签到释放：仅限已过宽限期、且没人签到、尚未结束的本人预订 */
function releaseReservation({ id, operatorId, reason }) {
  requireFeature('checkin', '超时释放房间');
  const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
  if (!row) throw notFound('预订不存在');
  if (row.status !== 'confirmed') throw badRequest('只有已确认的预订可以释放');
  if (row.check_in_at) throw badRequest('该会议已签到，不能释放');

  const rules = getRules();
  const grace = rules.noCheckinReleaseMinutes;
  const deadline = row.start_at + grace * time.MINUTE_MS;
  if (Date.now() < deadline) {
    throw badRequest(`会议开始 ${grace} 分钟后仍无人签到，才能释放房间`);
  }
  if (Date.now() >= row.end_at) throw badRequest('会议已结束，无需释放');

  const now = Date.now();
  db.prepare(`
    UPDATE reservations
    SET status = 'cancelled', cancelled_at = ?, cancelled_by = ?, cancel_reason = ?, updated_at = ?
    WHERE id = ?
  `).run(now, operatorId, String(reason || '超时未签到，已释放房间').slice(0, 200), now, id);

  const promoted = promoteWaitlist(row.room_id);
  return { reservation: getReservationById(id), promoted };
}

/** 周期预订：一次性为接下来 N 周同一时段建预订，冲突的跳过不影响其他周 */
function createSeries({ user, room, input }) {
  requireFeature('series', '周期预订');
  const weeks = clampInt(input.weeks, 1, 12, 4);
  const created = [];
  const skipped = [];
  for (let i = 0; i < weeks; i += 1) {
    const date = time.addDays(input.date, i * 7);
    try {
      const item = createReservation({
        user,
        room,
        input: { ...input, date, inviteeIds: input.inviteeIds },
      });
      created.push(item);
    } catch (err) {
      if (err && err.code === 'CONFLICT') {
        skipped.push({ date, reason: '该时段已被预订' });
        continue;
      }
      // 其他校验错误（超出开放时段/超长等）整体视为该周不可订
      if (i === 0) throw err;
      skipped.push({ date, reason: err && err.message ? err.message : '该周不可预订' });
    }
  }
  return { created, skipped };
}

function listReservations({ date, dateFrom, dateTo, roomId, status, scope, userId }) {
  if (scope === 'invited' && !featuresOf(getSettings()).invitees) return [];
  const where = [];
  const params = [];
  if (time.isValidDateStr(date)) {
    const { start } = time.dayRangeOf(date);
    where.push('r.start_at >= ? AND r.start_at < ?');
    params.push(start, start + time.DAY_MS);
  }
  if (time.isValidDateStr(dateFrom)) {
    where.push('r.start_at >= ?');
    params.push(time.dayStart(dateFrom));
  }
  if (time.isValidDateStr(dateTo)) {
    where.push('r.start_at < ?');
    params.push(time.dayStart(dateTo) + time.DAY_MS);
  }
  if (roomId) {
    where.push('r.room_id = ?');
    params.push(Number(roomId));
  }
  if (status && ['confirmed', 'waitlist', 'cancelled'].includes(status)) {
    where.push('r.status = ?');
    params.push(status);
  }
  if (scope === 'mine') {
    where.push('r.user_id = ?');
    params.push(userId);
  }
  if (scope === 'invited') {
    where.push(`r.id IN (SELECT reservation_id FROM reservation_invitees WHERE user_id = ?)`);
    params.push(userId);
  }
  const sql = `${baseSelect} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY r.start_at ASC, r.id ASC`;
  const items = db.prepare(sql).all(...params).map((row) => {
    const item = serializeReservation(row);
    item.queuePosition = queuePositionOf(row);
    return item;
  });
  return attachInvitees(items);
}

function getBookingGrid(date, userId) {
  const rules = getRules();
  const rooms = db.prepare('SELECT * FROM rooms WHERE status = \'active\' ORDER BY sort_order, id').all()
    .map(parseRoom);
  const start = time.dayStart(date);
  const rows = db.prepare(`
    ${baseSelect}
    WHERE r.start_at >= ? AND r.start_at < ? AND r.status IN ('confirmed', 'waitlist')
    ORDER BY r.start_at
  `).all(start, start + time.DAY_MS);

  const byRoom = new Map();
  for (const row of rows) {
    const item = serializeReservation(row);
    item.queuePosition = queuePositionOf(row);
    if (!byRoom.has(item.roomId)) byRoom.set(item.roomId, []);
    byRoom.get(item.roomId).push(item);
  }
  attachInvitees([...byRoom.values()].flat());

  const mine = db.prepare(`
    ${baseSelect}
    WHERE r.user_id = ? AND r.status IN ('confirmed', 'waitlist') AND r.end_at >= ?
    ORDER BY r.start_at
  `).all(userId, Date.now() - time.DAY_MS).map((row) => {
    const item = serializeReservation(row);
    item.queuePosition = queuePositionOf(row);
    return item;
  });
  attachInvitees(mine);

  /** 受邀参加、但不是自己订的会（功能关闭时不给数据） */
  const inviteeOn = rules.features.invitees;
  const invited = !inviteeOn ? [] : db.prepare(`
    ${baseSelect}
    WHERE r.status IN ('confirmed', 'waitlist') AND r.end_at >= ?
      AND r.user_id <> ?
      AND r.id IN (SELECT reservation_id FROM reservation_invitees WHERE user_id = ?)
    ORDER BY r.start_at
  `).all(Date.now() - time.DAY_MS, userId, userId).map((row) => {
    const item = serializeReservation(row);
    item.queuePosition = queuePositionOf(row);
    return item;
  });
  attachInvitees(invited);

  return {
    date,
    now: Date.now(),
    rules,
    rooms: rooms.map((room) => ({
      ...room,
      reservations: byRoom.get(room.id) || [],
    })),
    myReservations: mine,
    myInvited: invited,
  };
}

/** 展示端：当天全部启用会议室的占用情况 */
function getDisplayData(date) {
  const rules = getRules();
  const start = time.dayStart(date);
  const rooms = db.prepare('SELECT * FROM rooms WHERE status = \'active\' ORDER BY sort_order, id').all()
    .map(parseRoom);
  const rows = db.prepare(`
    ${baseSelect}
    WHERE r.start_at >= ? AND r.start_at < ? AND r.status IN ('confirmed', 'waitlist')
    ORDER BY r.start_at
  `).all(start, start + time.DAY_MS);

  const now = Date.now();
  const byRoom = new Map();
  for (const row of rows) {
    const item = serializeReservation(row);
    item.title = maskTitle(item.title, rules.displayTitleMode);
    if (!byRoom.has(item.roomId)) byRoom.set(item.roomId, []);
    byRoom.get(item.roomId).push(item);
  }

  const data = rooms.map((room) => {
    const items = byRoom.get(room.id) || [];
    const confirmed = items.filter((r) => r.status === 'confirmed');
    const current = confirmed.find((r) => r.startAt <= now && r.endAt > now) || null;
    const next = confirmed.find((r) => r.startAt > now) || null;
    return {
      ...room,
      reservations: items,
      current,
      next,
      waitlistCount: items.filter((r) => r.status === 'waitlist').length,
    };
  });

  return {
    date,
    now,
    updatedAt: now,
    rules,
    rooms: data,
    stats: {
      rooms: data.length,
      busy: data.filter((r) => r.current).length,
      todayReservations: confirmedCount(rows),
    },
  };
}

function confirmedCount(rows) {
  let n = 0;
  for (const row of rows) if (row.status === 'confirmed') n += 1;
  return n;
}

/** 同事忙闲：某天全部启用账号的占用时段（只读聚合） */
function getBusyByDate(date) {
  requireFeature('busy', '同事忙闲');
  const start = time.dayStart(date);
  const users = db.prepare(`
    SELECT id, name, department, position FROM users
    WHERE status = 'active' ORDER BY department, name
  `).all();
  const rows = db.prepare(`
    ${baseSelect}
    WHERE r.start_at >= ? AND r.start_at < ? AND r.status = 'confirmed'
    ORDER BY r.start_at
  `).all(start, start + time.DAY_MS);

  const byUser = new Map();
  for (const row of rows) {
    if (!byUser.has(row.user_id)) byUser.set(row.user_id, []);
    byUser.get(row.user_id).push({
      id: row.id,
      title: row.title,
      roomName: row.room_name || '',
      date: time.formatDate(row.start_at),
      startTime: time.formatTime(row.start_at),
      endTime: displayEndTime(row.start_at, row.end_at),
      startAt: row.start_at,
      endAt: row.end_at,
    });
  }

  return {
    date,
    now: Date.now(),
    people: users.map((u) => {
      const items = byUser.get(u.id) || [];
      return {
        userId: u.id,
        name: u.name,
        department: u.department || '',
        position: u.position || '',
        busyCount: items.length,
        busyMinutes: items.reduce((n, i) => n + (i.endAt - i.startAt) / time.MINUTE_MS, 0),
        items,
      };
    }),
  };
}

/** 会议室利用率与高峰分布（只读聚合） */
function getUtilization(dateFrom, dateTo) {
  requireFeature('utilization', '会议室利用率看板');
  const from = time.isValidDateStr(dateFrom) ? dateFrom : time.todayStr();
  const to = time.isValidDateStr(dateTo) ? dateTo : from;
  const startTs = time.dayStart(from);
  const endTs = time.dayStart(to) + time.DAY_MS;
  const days = Math.max(1, Math.round((endTs - startTs) / time.DAY_MS));

  const rooms = db.prepare("SELECT * FROM rooms WHERE status = 'active' ORDER BY sort_order, id").all()
    .map(parseRoom);
  const rows = db.prepare(`
    ${baseSelect}
    WHERE r.start_at >= ? AND r.start_at < ? AND r.status IN ('confirmed', 'waitlist')
    ORDER BY r.start_at
  `).all(startTs, endTs);

  const byHour = Array.from({ length: 24 }, (_, h) => ({ hour: h, confirmed: 0, waitlist: 0 }));
  const byRoom = new Map();
  for (const row of rows) {
    if (!byRoom.has(row.room_id)) byRoom.set(row.room_id, []);
    const item = serializeReservation(row);
    byRoom.get(row.room_id).push(item);
    if (row.status === 'confirmed') {
      const h = Number(time.formatTime(row.start_at).slice(0, 2));
      if (byHour[h]) byHour[h].confirmed += 1;
    } else if (row.status === 'waitlist') {
      const h = Number(time.formatTime(row.start_at).slice(0, 2));
      if (byHour[h]) byHour[h].waitlist += 1;
    }
  }

  const roomStats = rooms.map((room) => {
    const items = byRoom.get(room.id) || [];
    const confirmed = items.filter((i) => i.status === 'confirmed');
    const busyMinutes = confirmed.reduce((n, i) => n + (i.endAt - i.startAt) / time.MINUTE_MS, 0);
    const openMinutes = Math.max(
      0,
      (time.timeToMinutes(room.openEnd) - time.timeToMinutes(room.openStart)) * days,
    );
    return {
      roomId: room.id,
      name: room.name,
      location: room.location,
      capacity: room.capacity,
      sessions: confirmed.length,
      waitlistCount: items.filter((i) => i.status === 'waitlist').length,
      busyMinutes: Math.round(busyMinutes),
      openMinutes,
      rate: openMinutes > 0 ? Math.round((busyMinutes / openMinutes) * 1000) / 10 : 0,
    };
  });

  const totalSessions = roomStats.reduce((n, r) => n + r.sessions, 0);
  const totalBusy = roomStats.reduce((n, r) => n + r.busyMinutes, 0);
  const totalOpen = roomStats.reduce((n, r) => n + r.openMinutes, 0);
  const peak = byHour.reduce((best, h) => (h.confirmed > (best ? best.confirmed : -1) ? h : best), null);
  const freeRooms = rooms.length - roomStats.filter((r) => r.busyMinutes > 0).length;

  return {
    dateFrom: from,
    dateTo: to,
    days,
    now: Date.now(),
    rooms: roomStats,
    hours: byHour.slice(7, 22),
    stats: {
      sessions: totalSessions,
      busyMinutes: totalBusy,
      openMinutes: totalOpen,
      rate: totalOpen > 0 ? Math.round((totalBusy / totalOpen) * 1000) / 10 : 0,
      peakHour: peak && peak.confirmed > 0 ? peak.hour : null,
      peakCount: peak ? peak.confirmed : 0,
      waitlist: roomStats.reduce((n, r) => n + r.waitlistCount, 0),
      freeRooms,
    },
  };
}

module.exports = {
  getRules,
  parseRoom,
  serializeReservation,
  findConflicts,
  getReservationById,
  createReservation,
  updateReservation,
  cancelReservation,
  promoteWaitlist,
  listReservations,
  getBookingGrid,
  getDisplayData,
  validateBooking,
  attachInvitees,
  normalizeInviteeIds,
  setInvitees,
  getBusyByDate,
  getUtilization,
  checkInReservation,
  releaseReservation,
  createSeries,
  requireFeature,
};
