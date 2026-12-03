'use strict';

const express = require('express');
const config = require('../config');
const auth = require('../auth');
const { requireAuth, requireActive } = require('../permissions');
const { audit } = require('../audit');
const { ApiError, badRequest } = require('../errors');
const { verifyPassword, hashPassword } = require('../password');
const { db, THEME_MODES, PALETTES } = require('../db');

const router = express.Router();

router.get('/me', (req, res) => {
  const { getSettings, featuresOf } = require('../db');
  const defaults = getSettings();
  res.json({
    user: auth.describeUser(req.user),
    devLogin: config.devLogin,
    phoneLoginOnly: config.phoneLoginOnly,
    basePath: config.basePath,
    feishuEnabled: Boolean(config.feishu.appId && config.feishu.appSecret),
    displayPath: `${config.basePath}/display`,
    defaultTheme: defaults.default_theme || 'auto',
    defaultPalette: defaults.default_palette || 'blue',
    features: featuresOf(defaults),
  });
});

router.post('/password', requireActive, (req, res, next) => {
  try {
    const body = req.body || {};
    const oldPwd = String(body.oldPassword || '');
    const newPwd = String(body.newPassword || '');
    const confirmPwd = String(body.confirmPassword || '');
    if (!oldPwd) throw badRequest('请输入当前密码');
    if (!newPwd) throw badRequest('请输入新密码');
    if (newPwd.length < 6) throw badRequest('新密码至少 6 位');
    if (newPwd.length > 64) throw badRequest('新密码不能超过 64 位');
    if (newPwd !== confirmPwd) throw badRequest('两次输入的新密码不一致');
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!user) throw new ApiError(401, 'UNAUTHORIZED', '账号不存在');
    if (!verifyPassword(oldPwd, user.password_hash)) {
      audit(req, {
        module: 'auth', action: 'change_password', targetType: 'user', targetId: user.id,
        targetLabel: user.name, result: 'fail', error: '当前密码错误', source: 'web',
      });
      throw badRequest('当前密码不正确');
    }
    const hash = hashPassword(newPwd);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, user.id);
    audit(req, {
      module: 'auth', action: 'change_password', targetType: 'user', targetId: user.id,
      targetLabel: user.name, result: 'success', source: 'web',
    });
    res.json({ ok: true, message: '密码已修改' });
  } catch (err) {
    next(err);
  }
});

router.put('/prefs', requireActive, (req, res, next) => {
  try {
    const body = req.body || {};
    const theme = String(body.theme || 'auto');
    const palette = String(body.palette || '');
    if (!THEME_MODES.includes(theme)) throw badRequest('主题模式只能为 auto / light / dark');
    if (palette !== '' && !PALETTES.includes(palette)) throw badRequest('配色不在可选范围内');
    db.prepare('UPDATE users SET pref_theme = ?, pref_palette = ? WHERE id = ?')
      .run(theme, palette, req.user.id);
    const user = auth.reloadUser(req.user.id);
    res.json({ user: auth.describeUser(user) });
  } catch (err) {
    next(err);
  }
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
