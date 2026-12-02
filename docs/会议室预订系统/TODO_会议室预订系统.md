# TODO · 会议室预订系统

## 一、上线前必须完成（需要你提供/确认）

| # | 事项 | 说明 / 操作指引 |
| --- | --- | --- |
| 1 | 飞书应用凭证 | 在飞书开放平台创建企业自建应用，获取 App ID / App Secret，填入服务器 `/opt/meeting/.env` 的 `FEISHU_APP_ID`、`FEISHU_APP_SECRET` |
| 2 | 飞书重定向 URL | 飞书后台「安全设置 → 重定向 URL」添加 `http://43.173.118.110/meeting/api/auth/feishu/callback`；如启用 HTTPS 需同步修改 `.env` 的 `FEISHU_REDIRECT_URI` |
| 3 | 飞书权限 | 开通「获取用户基本信息 / 以应用身份读取通讯录」等所需权限，并发布应用版本 |
| 4 | 关闭模拟登录 | 生产 `.env` 设置 `DEV_LOGIN=0`，重启服务 |
| 5 | 审计开放 token | 生成随机长字符串写入 `AUDIT_OPEN_API_TOKEN`（如 `openssl rand -hex 24`），提供给需要接入的外部系统 |
| 6 | 服务器部署 | 等待服务器密码后：上传代码 → `sudo bash deploy/install.sh` → 将 `deploy/nginx-meeting.conf` 片段合并进现有 nginx server → `nginx -t && systemctl reload nginx` |
| 7 | 服务器 Node 环境 | 安装 Node.js 18/20/22 LTS 与 `build-essential python3`（better-sqlite3 可能需要编译） |
| 8 | 管理员账号 | 首次用真实飞书账号扫码（状态为待分配），再用超级管理员账号在「用户」中为其分配角色；如首个账号即超管，可临时将 `.env` 中首个用户手动改库或先使用模拟账号配置 |

## 二、建议完成（运维保障）

| # | 事项 | 操作指引 |
| --- | --- | --- |
| 1 | 审计归档定时器 | `sudo cp deploy/audit-archive.service deploy/audit-archive.timer /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now audit-archive.timer` |
| 2 | 数据库备份 | 每日 `sqlite3 /opt/meeting/data/meeting.db ".backup '/backup/meeting-$(date +%F).db'"`，建议加入现有备份策略 |
| 3 | HTTPS | 建议为域名配置证书，并更新飞书回调地址与 `.env` |
| 4 | 日志与监控 | `journalctl -u meeting -f`；对 `/meeting/api/health` 做存活探测 |
| 5 | 电视展示页 | 电视浏览器打开 `http://43.173.118.110/meeting/display`，可全屏、设置常亮；展示页 30 秒自动刷新 |

## 三、已定稿决策（2026-12-02）

1. 审计导出：会议室管理员仅可查看，CSV 导出仅超级管理员（已从 `room_admin` 移除 `audit:export`，并通过数据迁移作用于既有库）。
2. 展示页主题：后台「系统配置」提供完整 / 简称（前 6 字）/ 隐藏三种模式，服务端脱敏。
3. 会议室删除：改为停用式软删除，历史预订与审计保留，可重新启用；存在未结束预订时需先取消。

## 四、仍需你确认（不阻塞开发）

1. 「简称」当前取会议主题前 6 个字符 + `…`；如需人工填写简称或按词截断，请告知。
2. 展示页当前同时显示预订人与参会人数；是否需要一并隐藏或增加开关。
3. 审计开放 API 当前支持时间、模块、动作、结果、操作人、对象筛选；外部系统还需要哪些字段过滤。

## 五、后续迭代（本期不做）

- 周期性预订（每周例会）
- 预订审批流
- 按会议室/部门的数据权限
- 邮件/飞书消息通知（预订成功、候补转正、会议即将开始）
- 移动端适配优化与扫码签到
