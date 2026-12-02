#!/usr/bin/env bash
# 热部署：本地执行，只同步有变化的代码
#   - 只有前端/文档变化 → 不重启进程，静态文件立即生效（刷新即最新，无需清缓存）
#   - 后端或依赖变化     → 同步后秒级重载，前端对 502/503 自动重试一次，用户无感
# 判定方式：服务启动时间 与 server/ 下最新文件时间比较，文件更新就重载；能自愈"上次同步了但漏重启"的情况
# 用法: bash deploy/push.sh
set -euo pipefail

HOST="${HOST:-ubuntu@43.173.118.110}"
APP="/opt/meeting"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PKG="/tmp/meeting-hot.tgz"
OPTS="-o ConnectTimeout=15 -o ServerAliveInterval=8 -o StrictHostKeyChecking=no -o ControlMaster=auto -o ControlPath=/tmp/ssh-meeting-%h-%p -o ControlPersist=120"
SSH="ssh $OPTS"

cd "$ROOT"

if [[ -f web/build.mjs && -d web/node_modules ]]; then
  echo "⓪ 构建前端微应用"
  (cd web && node build.mjs) || { echo "构建失败，已停止部署"; exit 1; }
fi

echo "① 打包本地代码"
tar czf "$PKG" \
  --exclude node_modules --exclude data --exclude .env --exclude .git \
  --exclude screenshots --exclude .DS_Store --exclude '*.log' . 2>/dev/null

echo "② 上传到服务器"
scp $OPTS -q "$PKG" "$HOST:/tmp/meeting-hot.tgz"

echo "③ 服务器解包"
$SSH "$HOST" "rm -rf /tmp/mrb-hot && mkdir -p /tmp/mrb-hot && tar xzf /tmp/meeting-hot.tgz -C /tmp/mrb-hot 2>/dev/null && echo ok" >/dev/null

echo "④ 同步代码"
DEP_CHANGED="$($SSH "$HOST" "sudo rsync -a --delete --dry-run --exclude node_modules --exclude data --exclude .env --exclude .git --exclude screenshots /tmp/mrb-hot/ $APP/ | grep -E 'package(-lock)?\\.json' || true")"
INSTALL_FLAG=1
if [[ -n "$DEP_CHANGED" ]]; then
  INSTALL_FLAG=0
  echo "   依赖清单有变化，会重新安装依赖"
fi
$SSH "$HOST" "sudo env SKIP_RESTART=1 SKIP_INSTALL=$INSTALL_FLAG bash /tmp/mrb-hot/deploy/install.sh"

echo "⑤ 判断是否需要重载进程"
NEED="$($SSH "$HOST" 'sudo bash -s' <<'REMOTE'
APP=/opt/meeting
E=$(date -d "$(systemctl show meeting -p ActiveEnterTimestamp --value)" +%s)
find "$APP/server" "$APP/package.json" -type f -newermt "@$E" -print -quit
REMOTE
)"
if [[ -n "${NEED}" ]]; then
  echo "   检测到后端文件更新（${NEED}），重载服务"
  $SSH "$HOST" "sudo systemctl restart meeting"
  MODE="后端重载（约 1 秒）"
else
  echo "   后端未变化，进程保持运行"
  MODE="前端热更新（未重启）"
fi

echo "⑥ 自检"
$SSH "$HOST" "curl -fsS -o /dev/null -w '   健康检查 %{http_code}\n' http://127.0.0.1:8787/meeting/api/health"
$SSH "$HOST" "systemctl is-active meeting | sed 's/^/   服务状态 /'"
echo
echo "完成：${MODE}"
