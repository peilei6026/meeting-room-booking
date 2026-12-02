#!/usr/bin/env bash
# 会议室预订系统 · nginx 站点配置注入（幂等、可回滚）
# 用法（root）:
#   sudo bash deploy/patch-nginx.sh                 # 自动定位 80 端口站点
#   sudo NGINX_CONF=/etc/nginx/sites-available/xxx sudo bash deploy/patch-nginx.sh
# 行为：仅在目标 server{} 内追加 /meeting 的 location，不动其它 location；改动前备份，nginx -t 失败自动还原。

set -euo pipefail

SNIPPET_SRC="$(cd "$(dirname "$0")" && pwd)/nginx-meeting.conf"

if [[ $EUID -ne 0 ]]; then
  echo "请使用 root 运行：sudo bash deploy/patch-nginx.sh" >&2
  exit 1
fi

if [[ ! -f "$SNIPPET_SRC" ]]; then
  echo "未找到片段文件：$SNIPPET_SRC" >&2
  exit 1
fi

CONF="${NGINX_CONF:-}"
if [[ -z "$CONF" ]]; then
  while IFS= read -r candidate; do
    if grep -q "listen" "$candidate" 2>/dev/null && grep -q "server" "$candidate" 2>/dev/null; then
      CONF="$candidate"
      break
    fi
  done < <(ls -1 /etc/nginx/sites-enabled/* /etc/nginx/conf.d/*.conf 2>/dev/null || true)
fi

if [[ -z "$CONF" || ! -f "$CONF" ]]; then
  echo "未自动定位到 nginx 站点配置文件，请用 NGINX_CONF 指定，例如：" >&2
  echo "  sudo NGINX_CONF=/etc/nginx/sites-available/stock-trading bash deploy/patch-nginx.sh" >&2
  ls -1 /etc/nginx/sites-enabled/ 2>/dev/null >&2 || true
  exit 1
fi

echo "目标配置：$CONF"

if grep -q "location /meeting/" "$CONF"; then
  echo "已存在 location /meeting/，跳过注入。"
else
  BACKUP="$CONF.bak.$(date +%Y%m%d%H%M%S)"
  cp -a "$CONF" "$BACKUP"
  echo "已备份：$BACKUP"

  SNIPPET="$SNIPPET_SRC" CONF="$CONF" python3 - <<'PY'
import os, re, sys

conf_path = os.environ['CONF']
snippet_path = os.environ['SNIPPET']

with open(conf_path, 'r', encoding='utf-8') as f:
    text = f.read()

# 只取 location 部分，去掉说明性注释头
lines = []
with open(snippet_path, 'r', encoding='utf-8') as f:
    for line in f:
        if line.strip().startswith('#'):
            continue
        lines.append(line.rstrip('\n'))
snippet = '\n'.join(lines).strip('\n')

# 定位第一个 server{...} 块
m = re.search(r'\bserver\s*\{', text)
if not m:
    sys.exit('配置中未找到 server 块')

start = m.end() - 1  # 指向 '{'
depth = 0
end = -1
for i in range(start, len(text)):
    ch = text[i]
    if ch == '{':
        depth += 1
    elif ch == '}':
        depth -= 1
        if depth == 0:
            end = i
            break

if end < 0:
    sys.exit('server 块括号不匹配')

indent = '    '
body = '\n'.join((indent + line) if line.strip() else line for line in snippet.split('\n'))
new_text = text[:end] + '\n' + body + '\n' + text[end:]

with open(conf_path, 'w', encoding='utf-8') as f:
    f.write(new_text)
print('已写入 /meeting location')
PY

  if nginx -t 2>&1; then
    echo "nginx 配置校验通过。"
  else
    echo "nginx -t 失败，正在回滚..." >&2
    cp -a "$BACKUP" "$CONF"
    nginx -t >/dev/null 2>&1 || true
    exit 1
  fi
fi

systemctl reload nginx
echo "nginx 已 reload。"

# 自检
sleep 1
echo "本机自检："
curl -sS -m 5 "http://127.0.0.1/meeting/api/health" || echo "（自检失败，请查看 journalctl -u meeting）"
echo
