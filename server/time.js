'use strict';

/**
 * 全链路统一使用 Asia/Shanghai（UTC+8，无夏令时）。
 * 数据库存 epoch 毫秒，接口/页面展示时转换为上海本地时间。
 */

const OFFSET_MS = 8 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAY_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

const pad = (n) => String(n).padStart(2, '0');

function parts(ts) {
  const d = new Date(Number(ts) + OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    weekday: d.getUTCDay(),
  };
}

function formatDate(ts) {
  const p = parts(ts);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

function formatTime(ts) {
  const p = parts(ts);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

function formatDateTime(ts) {
  return `${formatDate(ts)} ${formatTime(ts)}`;
}

function formatFull(ts) {
  const p = parts(ts);
  return `${formatDate(ts)} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
}

function weekdayCN(ts) {
  return WEEKDAY_CN[parts(ts).weekday];
}

function isValidDateStr(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function isValidTimeStr(value) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(value || ''));
  if (!m) return false;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  return hh >= 0 && hh <= 24 && mm >= 0 && mm < 60 && (hh < 24 || mm === 0);
}

function timeToMinutes(value) {
  const [hh, mm] = String(value).split(':').map(Number);
  return hh * 60 + mm;
}

/** 上海本地日期+时间 → epoch 毫秒 */
function toTs(dateStr, timeStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const minutes = timeToMinutes(timeStr);
  return Date.UTC(y, m - 1, d, 0, 0, 0) + minutes * MINUTE_MS - OFFSET_MS;
}

function dayStart(dateStr) {
  return toTs(dateStr, '00:00');
}

function dayRangeOf(dateStr) {
  const start = dayStart(dateStr);
  return { start, end: start + DAY_MS };
}

function addDays(dateStr, days) {
  return formatDate(toTs(dateStr, '12:00') + days * DAY_MS);
}

function todayStr() {
  return formatDate(Date.now());
}

function minutesOfDay(ts) {
  const p = parts(ts);
  return p.hour * 60 + p.minute;
}

function isSlotAligned(ts, slotMinutes) {
  return minutesOfDay(ts) % slotMinutes === 0;
}

module.exports = {
  OFFSET_MS,
  MINUTE_MS,
  DAY_MS,
  pad,
  parts,
  formatDate,
  formatTime,
  formatDateTime,
  formatFull,
  weekdayCN,
  isValidDateStr,
  isValidTimeStr,
  timeToMinutes,
  toTs,
  dayStart,
  dayRangeOf,
  addDays,
  todayStr,
  minutesOfDay,
  isSlotAligned,
};
