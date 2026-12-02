# TASK · 会议室预订系统

> 需求以 [REQUIREMENTS 定稿](REQUIREMENTS_定稿_会议室预订系统.md) 为准；本文件记录拆分与验收口径。

## 任务依赖图
```mermaid
flowchart LR
  T1[T1 工程骨架/配置/时间工具] --> T2[T2 数据库迁移与种子]
  T2 --> T3[T3 会话/飞书OAuth/模拟登录]
  T3 --> T4[T4 权限点与鉴权]
  T4 --> T5[T5 会议室接口]
  T4 --> T6[T6 预订接口: 规则/冲突/候补]
  T5 --> T6
  T4 --> T7[T7 用户/角色接口]
  T4 --> T8[T8 配置/审计/开放API]
  T6 --> T9[T9 预订端与管理后台前端]
  T5 --> T9
  T7 --> T9
  T8 --> T9
  T6 --> T10[T10 公共展示页]
  T2 --> T11[T11 部署物料 systemd/nginx/归档]
  T9 --> T12[T12 联调自测]
  T10 --> T12
  T11 --> T12
  T12 --> T13[T13 验收与交付文档]
```

## 原子任务
### T1 工程骨架 / 配置 / 时间工具
- 输入：空目录、Node ≥18。
- 交付：`package.json`、`.env.example`、`.gitignore`、`server/config.js`、`server/time.js`。
- 验收：`node server/index.js` 可启动；时间工具单测脚本输出正确（08:00 上海 = UTC 00:00）。
- 依赖：无。

### T2 数据库迁移与种子
- 输入：T1 配置。
- 交付：`server/db.js`，建表 users/roles/role_permissions/rooms/reservations/settings/sessions/audit_logs/audit_logs_archive/oauth_states；种子设置与 4 个内置角色。
- 验收：首次启动生成 `data/meeting.db`；重复启动幂等。
- 依赖：T1。

### T3 会话 / 飞书 OAuth / 模拟登录
- 交付：`server/auth.js`，`/auth/me|feishu/start|feishu/callback|dev-login|logout`。
- 验收：模拟登录成功写入 sessions；未登录访问受保护接口返回 401；回调能创建 pending 用户。
- 依赖：T2。

### T4 权限点与鉴权
- 交付：`server/permissions.js`；权限目录供前端展示。
- 验收：员工访问用户管理返回 403；超级管理员通配 `*`。
- 依赖：T3。

### T5 会议室接口
- 交付：`server/routes/rooms.js`，CRUD + 审计。
- 验收：增改成功并留审计；删除为停用式软删除（status=disabled），历史预订与审计保留；存在未结束预订时拒绝停用。
- 依赖：T4。

### T6 预订接口（规则/冲突/候补）
- 交付：`server/reservations.js` 服务 + `server/routes/reservations.js`。
- 验收：未对齐/越界/超时长/超人数被拒；reject 与 waitlist 两种策略生效；取消后候补自动晋升。
- 依赖：T5。

### T7 用户 / 角色接口
- 交付：`server/routes/users.js`、`roles.js`。
- 验收：角色分配后用户变为 active；内置角色不可删；被引用角色不可删。
- 依赖：T4。

### T8 系统配置 / 审计 / 开放 API
- 交付：`server/routes/settings.js`、`audit.js`、`public.js`；CSV 导出；`X-Audit-Token` 校验；展示页主题模式。
- 验收：修改配置立即影响预订规则与展示页；筛选正确；CSV 仅超管可导出（会议室管理员 403）；token 错误返回 401。
- 依赖：T4。

### T9 预订端与管理后台前端
- 交付：`public/index.html`、`assets/app.css`、`assets/app.js`。
- 验收：登录/预订/取消/管理/审计全流程可用；按权限显示菜单。
- 依赖：T5-T8。

### T10 公共展示页
- 交付：`public/display.html`、`assets/display.css`、`assets/display.js`。
- 验收：免登录打开，显示进行中/下一场，30 秒刷新，时区正确。
- 依赖：T6。

### T11 部署物料
- 交付：`deploy/meeting.service`、`deploy/nginx-meeting.conf`、`deploy/install.sh`、`deploy/audit-archive.{service,timer}`、`README.md`。
- 验收：脚本语法可执行，说明覆盖安装/升级/备份。
- 依赖：T2。

### T12 联调自测
- 交付：`scripts/smoke-test.js` 冒烟脚本 + 手工 UI 验证记录。
- 验收：全部用例通过。
- 依赖：T9-T11。

### T13 验收与交付文档
- 交付：`ACCEPTANCE_*.md`、`FINAL_*.md`、`TODO_*.md`。
- 依赖：T12。
