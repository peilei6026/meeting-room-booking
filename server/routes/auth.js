'use strict';

const express = require('express');
const config = require('../config');
const auth = require('../auth');
const { requireAuth } = require('../permissions');
const { audit } = require('../audit');
const { ApiError } = require('../errors');

const router = express.Router();

router.get('/me', (req, res) => {
  res.json({
    user: auth.describeUser(req.user),
    devLogin: config.devLogin,
    phoneLoginOnly: config.phoneLoginOnly,
    basePath: config.basePath,
    feishuEnabled: Boolean(config.feishu.appId && config.feishu.appSecret),
    displayPath: `${config.basePath}/display`,
  });
});

router.get('/feishu/start', (req, res) => {
  if (!config.feishu.appId || !config.feishu.appSecret) {
    return res.redirect(`${config.basePath}/?auth_error=${encodeURIComponent('飞书登录未配置')}`);
  }
  const state = auth.createOAuthState(req.query.next || '');
  return res.redirect(auth.feishuAuthorizeUrl(state));
});

router.get('/feishu/callback', async (req, res, next) => {
  const failRedirect = (message) =>
    res.redirect(`${config.basePath}/?auth_error=${encodeURIComponent(message)}`);
  try {
    const stateRow = auth.consumeOAuthState(req.query.state);
    if (!stateRow) return failRedirect('登录状态已失效，请重新扫码');
    if (req.query.error || !req.query.code) {
      audit(req, {
        module: 'auth', action: 'login', targetType: 'user', result: 'fail',
        error: String(req.query.error || '未获得授权码').slice(0, 500), source: 'web',
      });
      return failRedirect('飞书授权被取消');
    }
    const accessToken = await auth.exchangeFeishuCode(String(req.query.code));
    const profile = await auth.fetchFeishuUser(accessToken);
    const user = auth.upsertFeishuUser(profile);
    auth.createSession(user.id, req, res);
    auth.auditLogin(req, user, 'success');
    return res.redirect(`${config.basePath}/${stateRow.next_path ? `#${stateRow.next_path}` : ''}`);
  } catch (err) {
    audit(req, {
      module: 'auth', action: 'login', targetType: 'user', result: 'fail',
      error: err.message, source: 'web',
    });
    return failRedirect(err.message || '飞书登录失败');
  }
});

router.post('/login', (req, res, next) => {
  try {
    const user = auth.passwordLogin(req.body || {}, req, res);
    res.json({ user: auth.describeUser(user) });
  } catch (err) {
    next(err);
  }
});

router.get('/dev-users', (req, res) => {
  res.json({ enabled: config.devLogin, users: auth.listDevUsers() });
});

router.post('/dev-login', (req, res, next) => {
  try {
    const user = auth.devLoginAs(req.body || {}, req, res);
    res.json({ user: auth.describeUser(user) });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', requireAuth, (req, res) => {
  audit(req, {
    module: 'auth',
    action: 'logout',
    targetType: 'user',
    targetId: req.user.id,
    targetLabel: req.user.name,
    source: 'web',
  });
  auth.destroySession(req, res);
  res.json({ ok: true });
});

module.exports = router;
