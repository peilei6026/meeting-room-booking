'use strict';

const express = require('express');
const { getDisplayData, getRules } = require('../reservations');
const { badRequest } = require('../errors');
const time = require('../time');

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

router.get('/settings', (req, res) => {
  res.json({ rules: getRules(), timezone: 'Asia/Shanghai' });
});

module.exports = router;
