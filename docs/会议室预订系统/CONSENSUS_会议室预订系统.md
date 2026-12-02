# CONSENSUS · 会议室预订系统

## 1. 需求共识
### 1.1 用户与登录
- 飞书扫码 OAuth（Web 应用），首次扫码自动建档（`status=pending`），管理员后台分配角色后启用。
- App ID / App Secret 仅从 `.env` 读取，不提交 git；回调地址 `http://43.173.118.110/meeting/api/auth/feishu/callback`（可由环境变量覆盖）。
- 本地开发开启 `DEV_LOGIN=1` 时提供模拟账号登录，便于无凭证跑通。

### 1.2 会议室
- 字段：名称、位置、容纳人数、设备（投影/视频会议/白板等可多选，支持自定义）、开放时段（默认取全局 08:00–20:00）、启停用。
- 管理员可新增、编辑、「删除」；删除为**停用式软删除**：仅将状态置为停用，历史预订与审计完整保留，可随时重新启用。
- 存在未结束（`end_at > 现在`）的已确认/候补预订时，拒绝停用并提示先取消；已停用会议室不出现在员工看板与展示页。

### 1.3 预订规则
- 时间槽 `slot_minutes`（默认 30，可配）、单次最长 `max_duration_minutes`（默认 180，可配）、全局默认办公时段 08:00–20:00。
- 预订必须对齐时间槽、落在会议室开放时段内、时长为时间槽整数倍且不超过上限、不得早于当前时间。
- 仅支持同日预订：开始/结束必须同属一天，结束可用 `24:00` 表示当日结束（需会议室开放至 24:00）；跨天直接拒绝。
- 冲突按左闭右开区间 `[start, end)` 判断，仅相邻（10:00–11:00 与 11:00–12:00）不算冲突。
- 冲突策略 `conflict_strategy`：
  - `reject`：直接拒绝并返回冲突详情；
  - `waitlist`：进入候补队列，同一时段可多个候补，按创建时间排序；已确认预订取消后，自动晋升最早且不冲突的候补，过期候补标记为「候补已过期」。
- 修改预订：仅本人或持 `reservation:update` 权限者；不可更换会议室；已取消不可改；修改始终按拒绝策略校验冲突；候补修改后仍为候补且保持原队列顺序。
- 取消预订：仅本人或持 `reservation:delete` 权限者；不可重复取消；取消已确认预订会触发候补晋升（可连续晋升多条互不冲突的候补），每条晋升单独写审计。
- 会议主题必填（≤60 字）；参会人数可选，非负整数，若超过会议室容纳人数则拒绝。

### 1.4 权限
- 两层模型：角色 → 权限点集合。权限点格式 `模块:动作`。
- 模块与动作：会议室 `room:create/read/update/delete`；预订 `reservation:create/read/update/delete`（`read/update/delete` 表示管理全员预订，自己的预订天然可查改删）；用户 `user:*`；角色 `role:*`；审计 `audit:read/audit:export`；系统设置 `settings:read/update`；展示端 `display:view`。
- 内置角色：超级管理员（`*`）、会议室管理员（会议室与预订全部 + 审计查看，**无审计导出**，无用户/角色/系统设置权限）、普通员工（仅自己的预订）、展示端（`display:view`，页面实际免登录）。
- 角色可在后台自建、组合权限点；内置角色不可删除，`super_admin` 不可修改权限。

### 1.5 审计
- 字段：操作时间、操作人（姓名 + open_id）、操作时角色、模块/动作、对象类型/ID/名称、变更前后 JSON 差异、IP、来源（web/API/display）、结果与失败原因。
- 仅追加，无删除/修改接口；后台按时间、操作人、模块、对象、结果筛选并分页；**CSV 导出仅超级管理员（`audit:export`）可用**，会议室管理员仅可查看。
- 开放只读 API：`GET /meeting/api/open/audit`，请求头 `X-Audit-Token`，token 来自 `.env` 的 `AUDIT_OPEN_API_TOKEN`；单 IP 每分钟 60 次。
- 保留 12 个月，超期**移动**到 `audit_logs_archive`（同结构、永久保留），由 `scripts/archive-audit.js` + systemd timer 每月执行，不提供删除入口。

### 1.6 展示端
- `/meeting/display` 免登录只读，深色大屏风格，30 秒自动刷新。
- 展示各会议室当天时间轴、当前会议（进行中）与下一场会议，时间统一显示 Asia/Shanghai。
- 会议主题显示模式可后台配置：`full` 完整主题（默认）、`short` 前 6 个字符 + `…`、`hidden` 不返回主题（展示页显示「会议已占用 / 主题已隐藏」）。脱敏在服务端完成。

## 2. 技术方案与约束
| 项 | 决策 |
| --- | --- |
| 运行时 | Node.js ≥ 18（目标服务器建议 20/22 LTS） |
| Web 框架 | Express 4 |
| 数据库 | SQLite（better-sqlite3，WAL 模式），文件位于 `DATA_DIR/meeting.db` |
| 前端 | 原生 HTML/CSS/JS 单页应用（无构建步骤，部署简单） |
| 会话 | 数据库存储随机 token + HttpOnly Cookie，有效期 7 天 |
| 时区 | 全链路 Asia/Shanghai（UTC+8，无夏令时），服务端统一用 epoch ms 存储，展示时转换 |
| 展示主题 | `display_title_mode`：full / short（前 6 字）/ hidden，服务端脱敏 |
| 子路径 | `BASE_PATH=/meeting`，服务端路由与静态资源均带前缀，nginx `proxy_pass` 保留前缀 |
| 配置 | `.env`（`PORT`、`BASE_PATH`、`DATA_DIR`、飞书凭证、`AUDIT_OPEN_API_TOKEN`、`DEV_LOGIN`） |

## 3. 验收标准
1. 模拟登录后：普通员工只能看到自己的预订并能创建/编辑/取消；会议室管理员可管理会议室与全部预订、查看审计但导出 CSV 返回 403；超级管理员具备全部模块。
2. 后台改 `slot_minutes` / `max_duration_minutes` / `conflict_strategy` / `display_title_mode` 立即生效。
3. 候补场景：A 已确认，B 冲突进入候补；A 取消后 B 自动转正并记录审计。
4. 预订时间冲突返回明确错误（含冲突时段）；越界、未对齐、超时长、跨天均被拒绝。
5. 审计可按时间/人/模块/对象/结果筛选；CSV 导出仅超管可用；开放 API 使用错误 token 返回 401。
6. 展示页无登录可访问，显示进行中/下一场，时区正确；主题模式 full/short/hidden 生效。
7. 删除会议室仅停用，历史预订与审计保留，可重新启用。
8. 提供 `deploy/` 下 systemd、nginx、安装脚本及 README 部署说明。
