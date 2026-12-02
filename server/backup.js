'use strict';

const fs = require('fs');
const path = require('path');
const config = require('./config');
const { db } = require('./db');

const backupDir = path.join(config.dataDir, 'backups');
const PREFIX = 'meeting-';
const NAME_RE = /^meeting-(\d{8})-(\d{6})\.db$/;

function pad(n, len) {
  return String(n).padStart(len || 2, '0');
}

function ensureDir() {
  fs.mkdirSync(backupDir, { recursive: true });
  return backupDir;
}

/** 文件名里的北京时间戳 */
function stampOf(date) {
  const d = new Date(date.getTime() + 8 * 3600 * 1000);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`
    + `-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
}

/** 文件名里的备份时间（北京时间），解析失败时回退到文件修改时间 */
function atOfName(file) {
  const m = NAME_RE.exec(file);
  if (!m) return 0;
  const [y, mo, d] = [m[1].slice(0, 4), m[1].slice(4, 6), m[1].slice(6, 8)].map(Number);
  const [h, mi, s] = [m[2].slice(0, 2), m[2].slice(2, 4), m[2].slice(4, 6)].map(Number);
  return Date.UTC(y, mo - 1, d, h, mi, s) - 8 * 3600 * 1000;
}

/** 备份清单，按时间倒序 */
function listBackups() {
  ensureDir();
  const items = [];
  for (const file of fs.readdirSync(backupDir)) {
    if (!NAME_RE.test(file)) continue;
    try {
      const stat = fs.statSync(path.join(backupDir, file));
      items.push({ file, size: stat.size, at: atOfName(file) || stat.mtimeMs });
    } catch (e) {
      /* 文件可能刚被清理，跳过 */
    }
  }
  return items.sort((a, b) => b.at - a.at);
}

function prune() {
  const keep = Math.max(1, Number(config.backup.retention) || 14);
  const items = listBackups();
  const removed = [];
  for (const item of items.slice(keep)) {
    try {
      fs.unlinkSync(path.join(backupDir, item.file));
      removed.push(item.file);
    } catch (e) {
      /* 忽略单个文件删除失败 */
    }
  }
  return removed;
}

/**
 * 立即备份一次。
 * 先做 WAL checkpoint 把增量写回主库（顺带把 WAL 文件收缩），再用 VACUUM INTO 生成一致性快照。
 */
function runBackup() {
  ensureDir();
  let checkpoint = null;
  try {
    checkpoint = db.pragma('wal_checkpoint(TRUNCATE)');
  } catch (e) {
    checkpoint = null;
  }

  const now = new Date();
  const file = `${PREFIX}${stampOf(now)}.db`;
  const full = path.join(backupDir, file);
  if (fs.existsSync(full)) fs.unlinkSync(full);
  db.exec(`VACUUM INTO '${full.replace(/'/g, "''")}'`);

  const stat = fs.statSync(full);
  const removed = prune();
  return {
    file,
    path: full,
    size: stat.size,
    at: stat.mtimeMs,
    checkpoint,
    removed,
  };
}

/** 到了间隔就自动备份；进程启动 90 秒后先检查一次，之后每 30 分钟检查 */
function startScheduler() {
  if (!config.backup.enabled) {
    console.log('[backup] 自动备份已关闭（BACKUP_ENABLED=0）');
    return null;
  }
  const intervalMs = Math.max(1, Number(config.backup.intervalHours) || 24) * 3600 * 1000;

  const tick = () => {
    try {
      const items = listBackups();
      const lastAt = items[0] ? items[0].at : 0;
      if (lastAt && Date.now() - lastAt < intervalMs) return;
      const result = runBackup();
      console.log(
        `[backup] 自动备份完成 ${result.file} (${(result.size / 1024).toFixed(1)} KB)`
        + (result.removed.length ? `，清理旧备份 ${result.removed.length} 个` : ''),
      );
    } catch (err) {
      console.error('[backup] 自动备份失败:', err.message);
    }
  };

  const coldTimer = setTimeout(tick, 90 * 1000);
  const warmTimer = setInterval(tick, 30 * 60 * 1000);
  if (coldTimer.unref) coldTimer.unref();
  if (warmTimer.unref) warmTimer.unref();
  return { stop: () => { clearTimeout(coldTimer); clearInterval(warmTimer); } };
}

function describe() {
  const items = listBackups();
  return {
    enabled: config.backup.enabled,
    intervalHours: config.backup.intervalHours,
    retention: config.backup.retention,
    dir: backupDir,
    items: items.slice(0, 10),
    count: items.length,
    lastAt: items[0] ? items[0].at : null,
  };
}

module.exports = {
  backupDir,
  listBackups,
  runBackup,
  startScheduler,
  describe,
};
