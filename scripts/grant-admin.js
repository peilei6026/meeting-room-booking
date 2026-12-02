'use strict';

/**
 * 运维脚本：给指定用户分配角色 / 启用账号（服务器上无法登录后台时用）。
 *
 * 用法（在项目目录、服务运行用户身份执行）：
 *   node scripts/grant-admin.js --list
 *   node scripts/grant-admin.js --open-id ou_xxxxxxxx --role super_admin
 *   node scripts/grant-admin.js --name 张三 --role room_admin
 *
 * 可选：--disable 停用该用户；--dry-run 只打印不落库。
 */

const path = require('path');
const { db } = require(path.join(__dirname, '..', 'server', 'db'));

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith('--')) continue;
    const name = key.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      out[name] = next;
      i += 1;
    } else {
      out[name] = true;
    }
  }
  return out;
}

function listUsers() {
  const rows = db.prepare(`
    SELECT u.id, u.open_id, u.name, u.department, u.status, u.role_id,
           r.code AS role_code, r.name AS role_name, u.last_login_at
    FROM users u LEFT JOIN roles r ON r.id = u.role_id
    ORDER BY u.id
  `).all();
  if (!rows.length) {
    console.log('当前库中没有任何用户。请先用飞书扫码登录一次，再执行本脚本。');
    return;
  }
  const fmt = (ts) => (ts ? new Date(Number(ts)).toISOString().replace('T', ' ').slice(0, 19) : '从未登录');
  console.log(`共 ${rows.length} 个用户：`);
  for (const u of rows) {
    console.log(
      `  #${u.id}  ${u.name}  [${u.status}]  角色=${u.role_name || '（未分配）'}  `
      + `open_id=${u.open_id || '-'}  最近登录=${fmt(u.last_login_at)}`,
    );
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.list) {
    listUsers();
    return;
  }

  if (!args['open-id'] && !args.name) {
    console.error('请指定 --open-id <ou_xxx> 或 --name <姓名>。用 --list 查看现有用户。');
    process.exit(1);
  }

  const identifier = args['open-id']
    ? db.prepare('SELECT * FROM users WHERE open_id = ?').get(String(args['open-id']))
    : db.prepare('SELECT * FROM users WHERE name = ?').get(String(args.name));

  if (!identifier) {
    console.error(`未找到用户：${args['open-id'] ? `open_id=${args['open-id']}` : `name=${args.name}`}`);
    process.exit(1);
  }

  const updates = [];

  if (args.role) {
    const role = db.prepare('SELECT id, code, name FROM roles WHERE code = ?').get(String(args.role));
    if (!role) {
      const all = db.prepare('SELECT code, name FROM roles ORDER BY id').all();
      console.error(`角色不存在：${args.role}。可用角色：${all.map((r) => `${r.code}(${r.name})`).join('、')}`);
      process.exit(1);
    }
    updates.push({ field: 'role_id', value: role.id, label: `角色 → ${role.name}(${role.code})` });
  }

  if (args.disable) {
    updates.push({ field: 'status', value: 'disabled', label: '状态 → disabled（停用）' });
  } else if (args.enable || args.role) {
    updates.push({ field: 'status', value: 'active', label: '状态 → active（启用）' });
  }

  if (!updates.length) {
    console.error('没有要修改的内容：请加 --role <角色code> 或 --disable。');
    process.exit(1);
  }

  if (args['dry-run']) {
    console.log(`[dry-run] ${identifier.name} 将执行：${updates.map((u) => u.label).join('；')}`);
    return;
  }

  const now = Date.now();
  for (const u of updates) {
    db.prepare(`UPDATE users SET ${u.field} = ? WHERE id = ?`)
      .run(u.value, identifier.id);
  }

  db.prepare(`
    INSERT INTO audit_logs
      (at, actor_name, actor_open_id, actor_role, module, action,
       target_type, target_id, target_label, before_json, after_json, ip, source, result, error)
    VALUES (?, '运维脚本', '', '系统', 'user', 'grant_cli', 'user', ?, ?, ?, ?, '', 'cli', 'success', '')
  `).run(
    now,
    String(identifier.id),
    identifier.name,
    JSON.stringify({ status: identifier.status, role_id: identifier.role_id }),
    JSON.stringify({ changes: updates.map((u) => u.label) }),
  );

  console.log(`${identifier.name}（#${identifier.id}）已更新：${updates.map((u) => u.label).join('；')}`);
  console.log('提示：该用户需要重新登录（或刷新页面）后角色才生效。');
}

main();
