import { api } from './api.js';

const OFFSET_MS = 8 * 60 * 60 * 1000;
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export const pad2 = (n) => String(n).padStart(2, '0');

export function todayStr() {
  const d = new Date(Date.now() + OFFSET_MS);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0) + n * 86400000);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function weekdayOf(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

export function dateLabel(dateStr) {
  const [, m, d] = dateStr.split('-').map(Number);
  return `${m} 月 ${d} 日 · ${weekdayOf(dateStr)}`;
}

export function timeToMin(value) {
  const [h, m] = String(value || '00:00').split(':').map(Number);
  return h * 60 + m;
}

export function minsToTime(min) {
  return `${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`;
}

export function minsOfTs(ts) {
  const d = new Date(Number(ts) + OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

export function nowMinutes() {
  const d = new Date(Date.now() + OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

export function fmtDateTime(ts) {
  if (!ts) return '—';
  try {
    return new Date(Number(ts)).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
  } catch (e) {
    return String(ts);
  }
}

export function fmtSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function prettyJson(value) {
  if (value === null || value === undefined) return '—';
  try {
    return JSON.stringify(value, null, 2);
  } catch (e) {
    return String(value);
  }
}

export function defaultAuditFilters() {
  return { from: addDays(todayStr(), -6), to: todayStr(), actor: '', module: '', result: '', target: '' };
}

export const can = (user, perm) => Boolean(user && Array.isArray(user.permissions) && user.permissions.includes(perm));

export const MODULE_LABELS = {
  auth: '登录认证', room: '会议室', reservation: '预订', template: '例会模板',
  user: '用户', role: '角色', audit: '审计', settings: '系统设置',
};

export const ACTION_LABELS = {
  create: '新增', update: '修改', delete: '删除', cancel: '取消',
  promote: '候补晋升', login: '登录', logout: '退出', export: '导出',
  soft_delete: '停用（软删除）',
};

export async function fetchMe() {
  try {
    const d = await api('/auth/me');
    return d.user || null;
  } catch (e) {
    return null;
  }
}
