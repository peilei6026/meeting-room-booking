'use strict';

const express = require('express');
const { db, getSettings, DEFAULT_SETTINGS, THEME_MODES, PALETTES, FEATURE_SETTINGS } = require('../db');
const { requirePermission } = require('../permissions');
const { getRules } = require('../reservations');
const { badRequest } = require('../errors');
const { audit, auditFailure } = require('../audit');
const time = require('../time');

const router = express.Router();

const EDITABLE_KEYS = Object.keys(DEFAULT_SETTINGS);

router.get('/public', (req, res) => {
  res.json({ rules: getRules() });
});

router.get('/', requirePermission('settings:read'), (req, res) => {
  res.json({ settings: getSettings(), rules: getRules(), keys: EDITABLE_KEYS });
});

router.put('/', requirePermission('settings:update'), (req, res, next) => {
  const meta = { module: 'settings', action: 'update', targetType: 'settings', targetLabel: '系统配置' };
  try {
    const body = req.body || {};
    const current = getSettings();
    const next = { ...current };
    for (const key of EDITABLE_KEYS) {
      if (body[key] !== undefined && String(body[key]) !== '') next[key] = String(body[key]);
    }

    const slot = Number(next.slot_minutes);
    if (!Number.isInteger(slot) || slot < 5 || slot > 240) {
      throw badRequest('时间槽长度需为 5–240 分钟的整数');
    }
    const maxDuration = Number(next.max_duration_minutes);
    if (!Number.isInteger(maxDuration) || maxDuration < slot || maxDuration > 1440) {
      throw badRequest('单次最长时长需为不小于时间槽、且不超过 1440 分钟的整数');
    }
    if (maxDuration % slot !== 0) throw badRequest('单次最长时长需为时间槽的整数倍');
    if (!['reject', 'waitlist'].includes(next.conflict_strategy)) {
      throw badRequest('冲突策略只能为 reject 或 waitlist');
    }
    if (!['full', 'short', 'hidden'].includes(next.display_title_mode)) {
      throw badRequest('展示页主题模式只能为 full / short / hidden');
    }
    if (!time.isValidTimeStr(next.work_start) || !time.isValidTimeStr(next.work_end)) {
      throw badRequest('默认办公时段格式不正确');
    }
    if (time.timeToMinutes(next.work_start) >= time.timeToMinutes(next.work_end)) {
      throw badRequest('默认办公开始时间必须早于结束时间');
    }
    const retention = Number(next.audit_retention_months);
    if (!Number.isInteger(retention) || retention < 1 || retention > 120) {
      throw badRequest('审计保留月数需为 1–120 的整数');
    }
    const remindMin = Number(next.remind_minutes);
    if (!Number.isInteger(remindMin) || remindMin < 1 || remindMin > 120) {
      throw badRequest('会前提醒提前分钟需为 1–120 的整数');
    }
    if (!THEME_MODES.includes(next.default_theme)) {
      throw badRequest('默认主题只能为 auto / light / dark');
    }
    if (!PALETTES.includes(next.default_palette)) {
      throw badRequest('默认配色不在可选范围内');
    }
    for (const key of Object.values(FEATURE_SETTINGS)) {
      if (next[key] !== undefined && !['0', '1'].includes(String(next[key]))) {
        throw badRequest('功能开关只能填 0 或 1');
      }
    }

    const changed = {};
    for (const key of EDITABLE_KEYS) {
      if (String(current[key]) !== String(next[key])) changed[key] = next[key];
    }
    if (Object.keys(changed).length === 0) {
      return res.json({ settings: current, rules: getRules(), message: '配置未变化' });
    }

    const run = db.transaction(() => {
      const stmt = db.prepare(`
        INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `);
      for (const [key, value] of Object.entries(changed)) stmt.run(key, value, Date.now());
    });
    run();

    const after = getSettings();
    audit(req, {
      ...meta,
      before: Object.fromEntries(Object.keys(changed).map((k) => [k, current[k]])),
      after: Object.fromEntries(Object.keys(changed).map((k) => [k, after[k]])),
    });
    res.json({ settings: after, rules: getRules(), message: '配置已保存' });
  } catch (err) {
    auditFailure(req, meta, err);
    next(err);
  }
});

module.exports = router;
