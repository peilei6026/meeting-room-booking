'use strict';

const express = require('express');
const { getDisplayData, getRules } = require('../reservations');
const { badRequest } = require('../errors');
const time = require('../time');

const feed = require('../feed');
const router = express.Router();

router.get('/display', (req, res, next) => {
  try {
    const date = req.query.date || time.todayStr();
    if (!time.isValidDateStr(date)) throw badRequest('日期格式不正确');
    const data = getDisplayData(date);
    data.serverTimeText = time.formatDateTime(Date.now());
    res.setHeader('Cache-Control', 'no-store');
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// 日历订阅：手机 / Outlook 填这个地址就能自动同步，口令是每人一份的随机串
router.get('/calendar/:token', (req, res) => {
  const token = String(req.params.token || '').replace(/\.ics$/, '');
  const data = feed.rowsForToken(token);
  if (!data) {
    res.status(404).type('text/plain; charset=utf-8').send('订阅链接无效或已失效');
    return;
  }
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', `inline; filename="meetings.ics"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(feed.buildIcs(data.items, `我的会议 · ${data.user.name || ''}`));
});

router.get('/settings', (req, res) => {
  res.json({ rules: getRules(), timezone: 'Asia/Shanghai' });
});

module.exports = router;
