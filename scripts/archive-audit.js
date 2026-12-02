'use strict';

/**
 * 审计日志归档：将超过保留期的日志移动到 audit_logs_archive（只追加、不删除历史）
 * 用法: npm run archive:audit
 * 建议由 systemd timer 每月执行一次（deploy/audit-archive.timer）
 */

const { db, getSetting } = require('../server/db');
const time = require('../server/time');

function monthsAgo(months) {
  const d = new Date(Date.now() + time.OFFSET_MS);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.getTime() - time.OFFSET_MS;
}

const retentionMonths = Math.min(120, Math.max(1, Number(getSetting('audit_retention_months', '12')) || 12));
const cutoff = monthsAgo(retentionMonths);

const count = db.prepare('SELECT COUNT(*) AS c FROM audit_logs WHERE at < ?').get(cutoff).c;
if (!count) {
  console.log(`[archive] 无需归档（保留 ${retentionMonths} 个月，截止 ${time.formatFull(cutoff)}）`);
  process.exit(0);
}

const run = db.transaction(() => {
  db.prepare(`
    INSERT INTO audit_logs_archive
      (id, at, actor_name, actor_open_id, actor_role, module, action,
       target_type, target_id, target_label, before_json, after_json, ip, source, result, error)
    SELECT
      id, at, actor_name, actor_open_id, actor_role, module, action,
      target_type, target_id, target_label, before_json, after_json, ip, source, result, error
    FROM audit_logs WHERE at < ?
  `).run(cutoff);
  db.prepare('DELETE FROM audit_logs WHERE at < ?').run(cutoff);
});
run();

console.log(`[archive] 已归档 ${count} 条日志（保留 ${retentionMonths} 个月，截止 ${time.formatFull(cutoff)}）`);
