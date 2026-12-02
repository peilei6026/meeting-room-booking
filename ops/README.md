# ops · 守护与参考扫描

## watchdog.py —— 自愈轮询守护

纯 Python 标准库，无第三方依赖。负责健康检查、进程/服务中断自愈、可选构建与冒烟门禁，以及只读的开源参考扫描。

### 常用命令

```bash
# 生产远程守护：每 60 秒检查，连续 3 次失败才重启，重启冷却 180 秒
python3 ops/watchdog.py --mode remote \
  --base http://127.0.0.1:8787/meeting \
  --ssh-host 43.173.118.110 --ssh-user ubuntu

# 本地开发守护：自动拉起本地服务，退出自动重启，健康后跑冒烟测试
python3 ops/watchdog.py --mode local --smoke

# 单次体检（不驻留、不重启），便于手动排查或接入 CI
python3 ops/watchdog.py --once --no-restart

# 启动前先跑前端构建门禁，并扫描 GitHub 参考候选
python3 ops/watchdog.py --verify --scan-github --once
```

### 主要参数

| 参数 | 说明 |
| --- | --- |
| `--interval` | 轮询间隔秒，默认 60 |
| `--fail-threshold` | 连续失败次数阈值，默认 3 |
| `--cooldown` | 两次重启之间的冷却秒数，默认 180，避免抖动 |
| `--grace` | 本地刚拉起后的宽限秒数，默认 15 |
| `--verify` | 启动前执行 `node web/build.mjs` 构建门禁 |
| `--smoke` | 首次健康后执行 `scripts/smoke-test.js` |
| `--scan-github` | 只读扫描 GitHub，结果写入 `ops/references.md` |
| `--no-restart` | 只检测记录，不自动重启 |
| `--once` | 只跑一轮后退出 |

环境变量可覆盖：`WATCHDOG_BASE`、`WATCHDOG_INTERVAL`、`WATCHDOG_SSH_HOST`、`WATCHDOG_SSH_USER`、`NODE_BIN`、`GITHUB_TOKEN`（可选，提高 GitHub 接口限额）。

### 安全边界（必须遵守）

- 只重启本应用自己的本地进程或 `meeting` 系统服务；**不执行** `git pull/clone/merge`，不自动采纳第三方代码。
- 不直接读写业务数据库；数据写入仍由应用自身完成，数据库只做增量加列加表。
- GitHub 扫描仅按 star 汇总设计参考，`ops/references.md` 里的项目在采纳前需人工核对许可证、功能适配与数据红线。
- 自动重启有阈值与冷却；若重启后仍不可用，只记录错误，不反复拉起。

### 日志

运行日志写入 `ops/watchdog.log`（单文件 1MB，保留 1 个备份），同时输出到标准输出。
