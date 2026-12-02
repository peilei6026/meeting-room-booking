#!/usr/bin/env bash
# 会议室预订系统 · Ubuntu 安装/升级脚本
# 用法（root）: sudo bash deploy/install.sh
# 可选环境变量: APP_DIR=/opt/meeting SERVICE_USER=meeting

set -euo pipefail

APP_DIR="${APP_DIR:-/opt/meeting}"
SERVICE_USER="${SERVICE_USER:-meeting}"
SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"

# 热部署开关：SKIP_INSTALL=1 跳过依赖安装，SKIP_RESTART=1 跳过重启
SKIP_INSTALL="${SKIP_INSTALL:-0}"
SKIP_RESTART="${SKIP_RESTART:-0}"

if [[ $EUID -ne 0 ]]; then
  echo "请使用 root 运行：sudo bash deploy/install.sh" >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "未检测到 Node.js，请先安装 Node.js 18/20/22 LTS，例如：" >&2
  echo "  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs" >&2
  exit 1
fi

NODE_BIN="$(command -v node)"
echo "使用 Node: $NODE_BIN ($(node -v))"

if ! command -v rsync >/dev/null 2>&1; then
  apt-get update -y && apt-get install -y rsync
fi

if ! id -u "$SERVICE_USER" >/dev/null 2>&1; then
  useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin "$SERVICE_USER"
  echo "已创建系统用户 $SERVICE_USER"
fi

mkdir -p "$APP_DIR/data"

# 同步代码，保留 data/ 与 .env
rsync -a --delete \
  --exclude node_modules \
  --exclude data \
  --exclude .env \
  "$SRC_DIR"/ "$APP_DIR"/

cd "$APP_DIR"

if [[ ! -f .env ]]; then
  cp .env.example .env
  echo "已生成 $APP_DIR/.env，请填写 FEISHU_APP_ID / FEISHU_APP_SECRET / AUDIT_OPEN_API_TOKEN，并设置 DEV_LOGIN=0"
fi

if [[ "$SKIP_INSTALL" == "1" ]]; then
  echo "跳过依赖安装（SKIP_INSTALL=1）"
elif ! npm install --omit=dev; then
  echo "生产依赖安装失败，尝试补齐原生模块构建工具后重试…" >&2
  apt-get update -y && apt-get install -y build-essential python3
  npm install --omit=dev
fi

chown -R "$SERVICE_USER":"$SERVICE_USER" "$APP_DIR"

install -m 644 deploy/meeting.service /etc/systemd/system/meeting.service
systemctl daemon-reload
systemctl enable meeting
if [[ "$SKIP_RESTART" == "1" ]]; then
  echo "跳过重启（SKIP_RESTART=1），服务继续用当前进程提供"
else
  systemctl restart meeting
fi

echo
echo "服务已启动："
echo "  状态: systemctl status meeting --no-pager"
echo "  日志: journalctl -u meeting -f"
echo "  健康检查: curl http://127.0.0.1:8787/meeting/api/health"
echo
echo "别忘了配置 nginx：将 deploy/nginx-meeting.conf 片段加入现有 server 块，"
echo "然后执行 nginx -t && systemctl reload nginx。"
