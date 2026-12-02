'use strict';

const path = require('path');

const ROOT = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(ROOT, '.env') });

function normalizeBasePath(value) {
  let v = String(value || '/meeting').trim();
  if (!v.startsWith('/')) v = '/' + v;
  v = v.replace(/\/+$/, '');
  return v === '/' ? '' : v;
}

const appId = String(process.env.FEISHU_APP_ID || '').trim();
const devLoginFlag = String(process.env.DEV_LOGIN || '').toLowerCase();
// 未配置飞书凭证时默认开启模拟登录；生产可用 DEV_LOGIN=0 显式关闭
const devLogin = devLoginFlag === '1' || devLoginFlag === 'true'
  || (devLoginFlag !== '0' && devLoginFlag !== 'false' && !appId);

const basePath = normalizeBasePath(process.env.BASE_PATH || '/meeting');

// 首次上线引导：系统内还没有在用的超级管理员时，把第一个真实登录用户自动提为超管。
// 一旦存在 active 超管，本开关自动失效（不会给后续登录者放权）。可用 BOOTSTRAP_FIRST_ADMIN=0 关闭。
const bootstrapFlag = String(process.env.BOOTSTRAP_FIRST_ADMIN || '').toLowerCase();
const bootstrapFirstAdmin = !(bootstrapFlag === '0' || bootstrapFlag === 'false');

// 登录方式：默认只走手机号+密码，不展示飞书入口。PHONE_LOGIN_ONLY=0 可重新显示飞书按钮
const phoneOnlyFlag = String(process.env.PHONE_LOGIN_ONLY || '').toLowerCase();
const phoneLoginOnly = !(phoneOnlyFlag === '0' || phoneOnlyFlag === 'false');

module.exports = {
  root: ROOT,
  publicDir: path.join(ROOT, 'public'),
  dataDir: path.resolve(ROOT, process.env.DATA_DIR || 'data'),
  port: Number(process.env.PORT || 8787),
  host: process.env.HOST || '0.0.0.0',
  basePath,
  publicBaseUrl: String(process.env.PUBLIC_BASE_URL || 'http://43.173.118.110').replace(/\/+$/, ''),
  sessionTtlDays: Number(process.env.SESSION_TTL_DAYS || 7),
  feishu: {
    appId,
    appSecret: String(process.env.FEISHU_APP_SECRET || '').trim(),
    redirectUri: process.env.FEISHU_REDIRECT_URI
      || 'http://43.173.118.110/meeting/api/auth/feishu/callback',
    apiBase: String(process.env.FEISHU_API_BASE || 'https://open.feishu.cn').replace(/\/+$/, ''),
  },
  devLogin,
  bootstrapFirstAdmin,
  phoneLoginOnly,
  auditOpenApiToken: String(process.env.AUDIT_OPEN_API_TOKEN || ''),
  // 数据备份：默认开启，每 24 小时一次，保留最近 14 份
  backup: {
    enabled: !['0', 'false'].includes(String(process.env.BACKUP_ENABLED || '').toLowerCase()),
    intervalHours: Math.max(1, Number(process.env.BACKUP_INTERVAL_HOURS || 24) || 24),
    retention: Math.max(1, Number(process.env.BACKUP_RETENTION || 14) || 14),
  },
  timezone: 'Asia/Shanghai',
};
