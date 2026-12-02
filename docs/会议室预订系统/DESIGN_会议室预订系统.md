# DESIGN · 会议室预订系统

## 1. 总体架构
```mermaid
flowchart LR
  subgraph Client[浏览器]
    A[预订端 / 管理后台 SPA]
    B[公共展示页 只读]
  end
  subgraph Server[Ubuntu 云服务器]
    N[nginx :80<br/>/meeting/ 反代]
    S[Node.js + Express :8787<br/>BASE_PATH=/meeting]
    D[(SQLite meeting.db)]
  end
  F[飞书开放平台 OAuth]
  X[外部审计查询系统]

  A -->|Cookie 会话| N --> S
  B -->|免登录只读| N
  X -->|X-Audit-Token| N
  S --> D
  S <-->|OAuth / user_info| F
```

## 2. 分层与模块
```mermaid
flowchart TD
  R[server/index.js<br/>应用装配] --> M1[中间件: 解析/Cookie/会话/IP]
  R --> RT[路由层 routes/*]
  RT --> SV[服务层: 预订规则/候补晋升/审计]
  SV --> DB[数据访问 db.js]
  RT --> AU[auth.js 飞书OAuth/会话]
  RT --> PM[permissions.js 权限点]
  RT --> TM[time.js Asia/Shanghai 时间槽]
```

| 模块 | 职责 |
| --- | --- |
| `server/config.js` | 读取 `.env`，导出端口/子路径/飞书凭证/开关 |
| `server/db.js` | 建库、迁移、种子（设置/内置角色/权限） |
| `server/time.js` | 上海时区解析与格式化、时间槽对齐、日区间 |
| `server/auth.js` | 会话签发/校验、飞书 OAuth、模拟登录 |
| `server/permissions.js` | 权限点目录、权限集合计算、鉴权中间件 |
| `server/audit.js` | 审计写入、差异裁剪、来源/IP 提取 |
| `server/routes/*` | auth/rooms/reservations/users/roles/settings/audit/public |
| `public/*` | 预订端 SPA、展示页、样式 |
| `deploy/*` | systemd、nginx、安装脚本、审计归档定时器 |

## 3. 数据模型
```mermaid
erDiagram
  roles ||--o{ role_permissions : has
  roles ||--o{ users : assigns
  users ||--o{ reservations : creates
  rooms ||--o{ reservations : hosts
  users ||--o{ sessions : owns
  users ||--o{ audit_logs : acts

  roles { int id PK; text code; text name; int is_builtin }
  users { int id PK; text open_id; text name; int role_id FK; text status }
  rooms { int id PK; text name; text location; int capacity; text equipment; text open_start; text open_end }
  reservations { int id PK; int room_id FK; int user_id FK; text title; int start_at; int end_at; text status }
  audit_logs { int id PK; int at; text actor_open_id; text module; text action; text before_json; text after_json; text result }
```

补充说明：
- `rooms.status` 取值 `active` / `disabled`；「删除」即置为 `disabled`（软删除），不做物理删除。
- `settings` 增加 `display_title_mode`（`full` / `short` / `hidden`），用于展示端主题脱敏。
- `app_migrations` 记录一次性数据迁移（例如审计导出权限收归超级管理员）。

## 4. 接口契约（前缀 `/meeting/api`）
| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/auth/me` | 登录 | 当前用户、角色、权限 |
| GET | `/auth/feishu/start` | - | 跳转飞书授权 |
| GET | `/auth/feishu/callback` | - | 换取用户信息、建会话 |
| POST | `/auth/dev-login` | DEV_LOGIN | 模拟登录 |
| POST | `/auth/logout` | 登录 | 注销 |
| GET | `/rooms` | 登录 | 会议室列表（含设备、开放时段） |
| POST/PUT/DELETE | `/rooms/:id?` | `room:*` | 会议室增改；DELETE 为停用式软删除（置 `status=disabled`） |
| GET | `/reservations` | 登录 | `scope=mine/all`，按日期/会议室 |
| GET | `/reservations/grid?date=` | 登录 | 当日会议室占用网格 + 规则 |
| POST | `/reservations` | `reservation:create` | 创建（冲突/候补） |
| PUT | `/reservations/:id` | 本人或 `reservation:update` | 修改 |
| POST | `/reservations/:id/cancel` | 本人或 `reservation:delete` | 取消 |
| GET | `/settings/public` | - | 时间槽/时长/办公时段 |
| GET/PUT | `/settings` | `settings:read/update` | 系统配置（含 `display_title_mode`） |
| GET/POST/PUT/DELETE | `/users/:id?` | `user:*` | 用户与角色分配 |
| GET/POST/PUT/DELETE | `/roles/:id?` | `role:*` | 角色与权限组合 |
| GET | `/audit` | `audit:read` | 审计查询（分页/筛选） |
| GET | `/audit/export.csv` | `audit:export`（默认仅超管） | CSV 导出 |
| GET | `/open/audit` | `X-Audit-Token` | 外部只读查询 |
| GET | `/public/display?date=` | - | 展示端数据 |

## 5. 关键流程
### 5.1 预订与冲突
```mermaid
sequenceDiagram
  participant U as 用户
  participant API as 预订接口
  participant DB as SQLite
  U->>API: POST /reservations (room, start, end, title)
  API->>API: 校验：时间槽/时长/开放时段/人数/未来
  API->>DB: 查询同会议室 confirmed 重叠
  alt 无冲突
    API->>DB: 插入 confirmed
  else 有冲突且策略=reject
    API-->>U: 409 + 冲突时段
  else 有冲突且策略=waitlist
    API->>DB: 插入 waitlist（按创建时间排队）
  end
  API->>DB: 写审计
```

### 5.2 候补晋升
取消已确认预订后，按 `created_at, id` 遍历该会议室候补：先取消已过开始时间的候补（原因「候补已过期」），再逐条检查是否与现有 confirmed 冲突，不冲突则置为 `confirmed` 并记录 `promoted_at`；可连续晋升多条。每条晋升写审计（`action=promote`，操作人「系统（候补自动晋升）」）。取消候补本身不触发晋升。

### 5.3 展示主题脱敏
`getDisplayData()` 依据 `settings.display_title_mode` 在服务端处理主题：`full` 原样、`short` 取前 6 个字符加 `…`、`hidden` 置空。公共接口不返回隐藏模式下的原始主题，前端对空主题显示「会议已占用 / 主题已隐藏」。

## 6. 异常处理策略
- 统一 `ApiError(status, code, message, extra)`，响应 `{ code, message, extra }`；完整错误目录见 [REQUIREMENTS](REQUIREMENTS_定稿_会议室预订系统.md) 第 9 节。
- 权限不足 403、未登录 401、待分配角色 403（`PENDING_ROLE`）。
- 写操作失败也写审计（`result=fail`，记录原因），保证可追溯。
- 所有 SQL 使用参数化查询；输出统一转义，前端渲染做 HTML 转义。

## 7. 安全设计
- 会话 token 32 字节随机、HttpOnly/SameSite=Lax；登录后轮换。
- OAuth 使用一次性 `state`（5 分钟有效）防 CSRF。
- `.env` 不入库；`.gitignore` 排除 `data/`、`.env`、`node_modules/`。
- 开放审计 API 使用独立 token，仅 GET 且限流（简单内存计数）。
