'use strict';

const path = require('path');
const express = require('express');
const config = require('./config');
require('./db');
const { attachUser } = require('./auth');
const { ApiError } = require('./errors');

const app = express();
app.disable('x-powered-by');
app.enable('strict routing');
app.set('trust proxy', true);

app.use(express.json({ limit: '256kb' }));

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  if (req.path.startsWith(`${config.basePath}/api/open`)) req.auditSource = 'api';
  else if (req.path.startsWith(`${config.basePath}/api/public`)) req.auditSource = 'display';
  else req.auditSource = 'web';
  next();
});

app.use(`${config.basePath}/api`, (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

app.get(`${config.basePath}/api/health`, (req, res) => {
  res.json({ ok: true, time: Date.now(), timezone: config.timezone });
});

app.use(`${config.basePath}/api/auth`, attachUser, require('./routes/auth'));
app.use(`${config.basePath}/api/rooms`, attachUser, require('./routes/rooms'));
app.use(`${config.basePath}/api/reservations`, attachUser, require('./routes/reservations'));
app.use(`${config.basePath}/api/users`, attachUser, require('./routes/users'));
app.use(`${config.basePath}/api/roles`, attachUser, require('./routes/roles'));
app.use(`${config.basePath}/api/settings`, attachUser, require('./routes/settings'));
app.use(`${config.basePath}/api/public`, require('./routes/public'));
app.use(`${config.basePath}/api`, attachUser, require('./routes/audit'));
app.use(`${config.basePath}/api/backup`, attachUser, require('./routes/backup'));
app.use(`${config.basePath}/api/quadrant`, attachUser, require('./routes/quadrant'));

app.use(`${config.basePath}/api`, (req, res) => {
  res.status(404).json({ code: 'NOT_FOUND', message: '接口不存在' });
});

const publicDir = config.publicDir;
app.use(`${config.basePath}/assets`, express.static(path.join(publicDir, 'assets'), {
  maxAge: 0,
  etag: true,
  setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
}));

app.get(config.basePath, (req, res) => res.redirect(301, `${config.basePath}/`));
app.get(`${config.basePath}/`, (req, res) => res.sendFile(path.join(publicDir, 'index.html')));
app.get(`${config.basePath}/display`, (req, res) => res.sendFile(path.join(publicDir, 'display.html')));
app.get(`${config.basePath}/display/`, (req, res) => res.redirect(301, `${config.basePath}/display`));

// SPA 兜底（仅页面请求，接口 404 已在上方处理）
app.get(`${config.basePath}/*`, (req, res, next) => {
  if (req.path.startsWith(`${config.basePath}/api/`)) return next();
  if (path.extname(req.path)) return next();
  return res.sendFile(path.join(publicDir, 'index.html'));
});

app.use((req, res, next) => {
  if (req.method === 'GET' && !path.extname(req.path)) {
    return res.status(404).send('Not Found');
  }
  return next();
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof ApiError) {
    return res.status(err.status).json({
      code: err.code,
      message: err.message,
      extra: err.extra || undefined,
    });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ code: 'BAD_JSON', message: '请求体不是合法的 JSON' });
  }
  console.error('[meeting] 未处理异常:', err);
  return res.status(500).json({ code: 'INTERNAL_ERROR', message: '服务器内部错误' });
});

const { startBackupScheduler } = require('./boot-backup');
const server = app.listen(config.port, config.host, () => {
  console.log(`[meeting] 服务已启动: http://${config.host}:${config.port}${config.basePath}/`);
  console.log(`[meeting] 展示页: http://${config.host}:${config.port}${config.basePath}/display`);
  console.log(`[meeting] 数据文件: ${path.join(config.dataDir, 'meeting.db')}`);
  console.log(`[meeting] 模拟登录: ${config.devLogin ? '已开启' : '已关闭'}`);
  console.log(`[meeting] 数据备份: ${config.backup.enabled ? `每 ${config.backup.intervalHours} 小时，保留 ${config.backup.retention} 份` : '已关闭'}`);
  startBackupScheduler();
});

function shutdown(signal) {
  console.log(`[meeting] 收到 ${signal}，正在关闭...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

module.exports = app;
