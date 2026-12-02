# 会议室预订系统

面向公司内部的会议室预订与展示系统：飞书扫码登录、按时间槽预订、冲突候补、角色权限、全量审计，以及免登录的电视展示页。部署在 Ubuntu + nginx 的 `/meeting/` 子路径下，数据使用本地 SQLite。

## 功能一览

- **预订端**：查看会议室当日占用、点击时间轴快速预订、修改/取消自己的预订；支持会议主题、参会人数、备注。
- **管理后台**：会议室增删改查（删除为停用式软删除）、用户与角色分配、系统配置、审计查询与 CSV 导出（仅超级管理员）。
- **公共展示页**：`/meeting/display` 免登录只读，深色大屏，展示各会议室当天时间轴、进行中与下一场，30 秒自动刷新，时区 Asia/Shanghai；会议主题可按后台配置显示完整、简称或隐藏。
- **登录**：飞书扫码 OAuth，首次扫码自动建档（待分配角色），管理员分配后启用；本地开发可开启模拟登录。
- **预订规则**：30 分钟时间槽、单次最长 3 小时（均可在后台修改）；默认办公时段 08:00–20:00；冲突策略可选「拒绝」或「排队候补」。
- **权限**：角色 + 权限点两层模型，权限点细化到模块增删改查；内置超级管理员、会议室管理员、普通员工、展示端，角色可自建。
- **审计**：操作时间、操作人（姓名 + open_id）、角色、模块/动作、对象、变更前后差异、IP、来源、结果；只追加不可改，支持筛选、CSV 导出（仅超管）、外部只读 API，保留 12 个月自动归档。

## 技术栈

- Node.js ≥ 18（推荐 20/22 LTS）+ Express 4
- SQLite（better-sqlite3，WAL 模式）
- 原生 HTML/CSS/JS 单页应用（无构建步骤）
- nginx 反向代理 + systemd 托管

## 目录结构

```
.
├── server/                  # 后端
│   ├── index.js             # 应用装配与静态资源
│   ├── config.js            # 环境变量
│   ├── db.js                # 建表、种子、设置读写
│   ├── time.js              # Asia/Shanghai 时间工具
│   ├── auth.js              # 会话、飞书 OAuth、模拟登录
│   ├── permissions.js       # 权限点与鉴权
│   ├── audit.js             # 审计写入
│   ├── reservations.js      # 预订规则、冲突、候补晋升
│   └── routes/              # auth/rooms/reservations/users/roles/settings/audit/public
├── public/                  # 预订端 + 管理后台 + 展示页
├── scripts/                 # 冒烟测试、演示数据、审计归档
├── deploy/                  # systemd、nginx、安装脚本
├── docs/会议室预订系统/      # 需求、设计、验收、待办文档
├── data/                    # SQLite 数据（运行时生成，已 gitignore）
├── .env.example
└── package.json
```

## 本地运行

```bash
npm install
cp .env.example .env      # 无飞书凭证时 DEV_LOGIN 自动开启
npm start
```

- 预订端：<http://127.0.0.1:8787/meeting/>
- 展示页：<http://127.0.0.1:8787/meeting/display>
- 健康检查：<http://127.0.0.1:8787/meeting/api/health>

首次启动会自动建库、写入内置角色/配置，并在模拟登录模式下创建演示账号与 4 间会议室。

| 模拟账号 | 角色 | 说明 |
| --- | --- | --- |
| 张超管 | 超级管理员 | 全部权限 |
| 李会务 | 会议室管理员 | 会议室 + 全部预订 + 审计 |
| 王小明 | 普通员工 | 仅自己的预订 |
| 赵新人 | 未分配 | 演示待分配角色页面 |

需要当日演示预订（供展示页查看）时：

```bash
npm run seed:demo
```

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `8787` | 服务监听端口 |
| `HOST` | `0.0.0.0` | 监听地址，生产建议 `127.0.0.1` |
| `BASE_PATH` | `/meeting` | 子路径，需与 nginx location 一致 |
| `DATA_DIR` | `data` | SQLite 数据目录 |
| `SESSION_TTL_DAYS` | `7` | 登录会话有效期 |
| `PUBLIC_BASE_URL` | `http://43.173.118.110` | 对外访问地址（说明用） |
| `FEISHU_APP_ID` / `FEISHU_APP_SECRET` | 空 | 飞书应用凭证，**不提交 git** |
| `FEISHU_REDIRECT_URI` | `http://43.173.118.110/meeting/api/auth/feishu/callback` | 飞书回调地址 |
| `DEV_LOGIN` | 未配置凭证时自动开启 | `1` 开启 / `0` 关闭模拟登录 |
| `AUDIT_OPEN_API_TOKEN` | 空 | 外部只读审计 API 的 `X-Audit-Token` |

## 飞书登录配置

1. 在飞书开放平台创建「企业自建应用」，添加「网页应用」能力。
2. 在「安全设置 → 重定向 URL」中登记：`http://43.173.118.110/meeting/api/auth/feishu/callback`（本地调试可再加 `http://127.0.0.1:8787/meeting/api/auth/feishu/callback`）。
3. 申请并开通「获取用户基本信息」权限（`contact:user.base:readonly` 等，以飞书控制台实际名称为准）。
4. 将 App ID / App Secret 写入服务器 `.env`，设置 `DEV_LOGIN=0`，重启服务。
5. 首次扫码用户状态为「待分配」，管理员在「用户 → 编辑」中分配角色后自动启用。

> 若服务器启用 HTTPS，请同步修改 `FEISHU_REDIRECT_URI` 与飞书后台的重定向地址。

## 权限模型

权限点格式为 `模块:动作`，角色是权限点的集合。

| 模块 | 权限点 |
| --- | --- |
| 会议室 | `room:create/read/update/delete` |
| 预订 | `reservation:create/read/update/delete`（`read/update/delete` 指管理全员预订，自己的预订天然可查改删） |
| 用户 | `user:create/read/update/delete` |
| 角色 | `role:create/read/update/delete` |
| 审计 | `audit:read`、`audit:export` |
| 系统设置 | `settings:read/update` |
| 展示端 | `display:view`（页面本身免登录） |

内置角色：

- **超级管理员**：全部权限（`*`），不可修改/删除。
- **会议室管理员**：会议室与预订全部权限 + 审计查看，**不可导出 CSV**，无用户、角色与系统设置权限。
- **普通员工**：仅创建及管理自己的预订。
- **展示端**：仅标识，展示页免登录只读。

## 预订规则

- 预订时间必须按时间槽对齐，且落在会议室的开放时段内（默认 08:00–20:00，可按会议室单独设置）。
- 单次时长必须是时间槽整数倍，且不超过「单次最长时长」。
- 仅支持同日预订，结束可用 `24:00` 表示当日结束；跨天直接拒绝。
- 不能预订已经过去的时段；参会人数不能超过会议室容纳人数。
- 冲突按左闭右开区间判断，相邻时段（10:00–11:00 与 11:00–12:00）不算冲突。
- 冲突策略（后台可切换）：
  - `reject`：直接拒绝，返回冲突时段；
  - `waitlist`：进入候补队列，按创建时间排序；已确认预订取消后，最早且不再冲突的候补自动转正并写入审计，过期候补标记「候补已过期」。
- 修改预订始终按拒绝策略校验冲突，不允许更换会议室；候补修改后仍保持候补与原队列顺序。
- 取消预订不物理删除；取消已确认预订会触发候补晋升（可连续晋升多条），取消候补不触发晋升。

## 展示页主题

「系统配置 → 展示页会议主题」提供三种模式，保存后 30 秒内生效：

- `full`：显示完整会议主题（默认）；
- `short`：只显示前 6 个字符，超出以 `…` 省略；
- `hidden`：公共接口不返回主题，展示页显示「会议已占用 / 主题已隐藏」。

## 会议室停用（软删除）

会议室「删除」为停用式软删除：仅将状态置为停用，历史预订与审计记录完整保留，可随时在后台重新启用。若存在未结束的预订，需先取消后才能停用。

## 审计与开放 API

后台「审计」页支持按时间、操作人、模块、结果、对象筛选；CSV 导出默认仅超级管理员可用（`audit:export`），会议室管理员只能查看。

外部系统只读查询：

```bash
curl -H 'X-Audit-Token: YOUR_TOKEN' \
  'http://43.173.118.110/meeting/api/open/audit?from=2026-12-01&to=2026-12-31&module=reservation&page=1&pageSize=50'
```

返回 `{ total, page, pageSize, items, generatedAt }`，`items` 含操作人、角色、模块/动作、对象、`before`/`after` 差异、IP、来源、结果。接口只读，单 IP 每分钟最多 60 次请求。

审计日志保留 12 个月（可配置），超期由 `npm run archive:audit` 移入 `audit_logs_archive` 表，不删除历史。

## 部署（Ubuntu 云服务器）

### 1. 准备 Node.js

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs build-essential python3
node -v
```

### 2. 上传代码并安装

将项目上传到服务器（如 `/tmp/meeting`），执行：

```bash
cd /tmp/meeting
sudo bash deploy/install.sh
```

脚本会：创建 `meeting` 系统用户 → 同步代码到 `/opt/meeting`（保留 `data/` 与 `.env`）→ 安装生产依赖 → 注册并启动 `meeting.service`。

首次安装后编辑 `/opt/meeting/.env`，填写飞书凭证与 `AUDIT_OPEN_API_TOKEN`，设置 `DEV_LOGIN=0`，然后：

```bash
sudo systemctl restart meeting
sudo systemctl status meeting --no-pager
curl http://127.0.0.1:8787/meeting/api/health
```

### 3. 配置 nginx

将 `deploy/nginx-meeting.conf` 中的片段加入现有站点的 `server { ... }`（不要改动 `/stock`、`/chouqian` 的配置），然后：

```bash
sudo nginx -t && sudo systemctl reload nginx
```

访问 `http://43.173.118.110/meeting/` 与 `http://43.173.118.110/meeting/display`。

> 建议后续配置 HTTPS，并同步更新 `FEISHU_REDIRECT_URI` 与飞书后台回调地址。

### 4. 审计归档定时任务

```bash
sudo cp deploy/audit-archive.service deploy/audit-archive.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now audit-archive.timer
systemctl list-timers audit-archive.timer
```

### 5. 升级

```bash
# 上传新代码到 /tmp/meeting 后
sudo bash /tmp/meeting/deploy/install.sh
```

脚本会保留 `/opt/meeting/data` 与 `.env`，仅同步代码并重启服务。

## 数据备份与恢复

```bash
# 在线备份（推荐，WAL 安全）
sudo -u meeting sqlite3 /opt/meeting/data/meeting.db ".backup '/opt/meeting/data/backup-$(date +%F).db'"

# 恢复：停止服务 → 替换文件 → 启动
sudo systemctl stop meeting
sudo -u meeting cp /opt/meeting/data/backup-2026-12-02.db /opt/meeting/data/meeting.db
sudo systemctl start meeting
```

建议将备份目录纳入服务器已有的备份策略。

## 常用运维

```bash
journalctl -u meeting -f          # 查看日志
sudo systemctl restart meeting    # 重启
curl http://127.0.0.1:8787/meeting/api/health
```

## 本期未包含

- 周期性预订
- 审批流
- 按会议室划分的数据权限
- 手机号/密码登录

## 相关文档

- [对齐与边界](docs/会议室预订系统/ALIGNMENT_会议室预订系统.md)
- [定稿需求（验收依据）](docs/会议室预订系统/REQUIREMENTS_定稿_会议室预订系统.md)
- [共识与技术方案](docs/会议室预订系统/CONSENSUS_会议室预订系统.md)
- [架构设计](docs/会议室预订系统/DESIGN_会议室预订系统.md)
- [任务拆分](docs/会议室预订系统/TASK_会议室预订系统.md)
- [验收记录](docs/会议室预订系统/ACCEPTANCE_会议室预订系统.md)
- [交付总结](docs/会议室预订系统/FINAL_会议室预订系统.md)
- [待办与配置清单](docs/会议室预订系统/TODO_会议室预订系统.md)
