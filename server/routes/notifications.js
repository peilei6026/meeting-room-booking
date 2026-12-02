'use strict';

const express = require('express');
const { requireActive } = require('../permissions');
const notify = require('../notifications');

const router = express.Router();

router.get('/', requireActive, (req, res, next) => {
  try {
    res.json(notify.listForUser(req.user.id));
  } catch (err) {
    next(err);
  }
});

router.post('/read-all', requireActive, (req, res, next) => {
  try {
    notify.markAllRead(req.user.id);
    res.json({ ok: true, unreadCount: 0 });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/read', requireActive, (req, res, next) => {
  try {
    notify.markRead(req.params.id, req.user.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
