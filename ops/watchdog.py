#!/usr/bin/env python3
"""
星河工作台 · 自愈轮询守护脚本

职责（全部在仓库与本机权限内，不做第三方代码自动合并）：
  1. 周期性健康检查：GET `<base>/api/health`，记录状态与延迟；
  2. 中断自愈：
       - local  模式：本地拉起 `node server/index.js`，进程退出后按退避自动重启；
       - remote 模式：连续失败达到阈值后，经 SSH `sudo systemctl restart meeting`，
                      冷却期内不重复重启，避免抖动；
  3. 可选门禁：`--verify` 先跑前端构建，`--smoke` 首次健康后跑接口冒烟测试；
  4. 可选参考扫描：`--scan-github` 只读调用 GitHub 搜索接口，按 star 汇总优秀
     工作台/预订类开源项目候选，写入 `ops/references.md` 供人工评估，不 clone、不合并。

安全边界：
  - 只重启本应用自己的进程/服务，不执行 git pull/clone/merge，不改数据库结构；
  - 数据目录仍由应用自身写入，脚本不直接读写业务数据；
  - 所有行为可通过参数关闭，`--once` 只跑一轮便于接入 CI 或手动排查。

用法示例：
  # 生产（远程）守护：每 60 秒检查，连续 3 次失败才重启，重启冷却 180 秒
  python3 ops/watchdog.py --mode remote --base http://127.0.0.1:8787/meeting \
      --ssh-host 43.173.118.110 --ssh-user ubuntu

  # 本地开发守护：自动拉起本地服务，退出自动重启，启动后跑冒烟测试
  python3 ops/watchdog.py --mode local --smoke

  # 单次体检（不驻留、不重启）
  python3 ops/watchdog.py --once --no-restart
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from logging.handlers import RotatingFileHandler
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_BASE = "http://127.0.0.1:8787/meeting"

LOG = logging.getLogger("watchdog")
_STOP = False


def _handle_signal(signum, frame):  # noqa: ANN001
    global _STOP
    _STOP = True
    LOG.info("收到信号 %s，准备退出轮询", signum)


def setup_logging(log_file: Path, verbose: bool) -> None:
    LOG.setLevel(logging.DEBUG if verbose else logging.INFO)
    fmt = logging.Formatter("%(asctime)s %(levelname)-7s %(message)s", "%Y-%m-%d %H:%M:%S")
    stream = logging.StreamHandler(sys.stdout)
    stream.setFormatter(fmt)
    LOG.addHandler(stream)
    log_file.parent.mkdir(parents=True, exist_ok=True)
    file_handler = RotatingFileHandler(log_file, maxBytes=1_000_000, backupCount=1, encoding="utf-8")
    file_handler.setFormatter(fmt)
    LOG.addHandler(file_handler)


# ---------- 健康检查 ----------

def health_check(base: str, timeout: int = 8) -> tuple[bool, str, str | None]:
    url = base.rstrip("/") + "/api/health"
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    t0 = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read()
            latency = (time.monotonic() - t0) * 1000
            data = json.loads(body or b"{}")
            if resp.status == 200 and data.get("ok"):
                return True, f"{latency:.0f}ms", None
            return False, f"{latency:.0f}ms", f"响应异常: {body[:120]!r}"
    except urllib.error.HTTPError as exc:
        return False, "-", f"HTTP {exc.code}: {exc.reason}"
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        return False, "-", f"连接失败: {exc}"
    except json.JSONDecodeError as exc:
        return False, "-", f"返回非 JSON: {exc}"


# ---------- 本地子进程守护 ----------

class LocalSupervisor:
    def __init__(self, node_bin: str, grace: int) -> None:
        self.node = node_bin
        self.grace = grace
        self.proc: subprocess.Popen | None = None
        self.backoff = 10
        self._started_at = 0.0

    def spawn(self) -> None:
        env = os.environ.copy()
        env.setdefault("PORT", "8787")
        LOG.info("拉起本地服务: node server/index.js")
        self.proc = subprocess.Popen(
            [self.node, "server/index.js"],
            cwd=ROOT,
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        self._started_at = time.monotonic()
        self.backoff = min(self.backoff * 2, 60)

    def ensure(self) -> None:
        if self.proc is None:
            self.spawn()
            return
        code = self.proc.poll()
        if code is None:
            return
        LOG.warning("本地服务已退出（code=%s），%.0f 秒后重启", code, self.backoff)
        time.sleep(self.backoff)
        self.spawn()

    def within_grace(self) -> bool:
        return time.monotonic() - self._started_at < self.grace


# ---------- 远程 SSH 自愈 ----------

def ssh_run(host: str, user: str, cmd: str, timeout: int = 30) -> tuple[int, str, str]:
    host_arg = f"{user}@{host}"
    opts = [
        "-o", "StrictHostKeyChecking=no",
        "-o", "ConnectTimeout=10",
        "-o", "ServerAliveInterval=8",
    ]
    proc = subprocess.run(
        ["ssh", *opts, host_arg, cmd],
        capture_output=True, text=True, timeout=timeout,
    )
    return proc.returncode, proc.stdout.strip(), proc.stderr.strip()


def remote_restart(cfg: argparse.Namespace) -> bool:
    LOG.warning("连续失败达到阈值，经 SSH 重启远程 meeting 服务")
    code, out, err = ssh_run(cfg.ssh_host, cfg.ssh_user, "sudo systemctl restart meeting")
    if code != 0:
        LOG.error("重启命令失败: %s %s", out, err)
        return False
    time.sleep(5)
    ok, info, detail = health_check(cfg.base, timeout=10)
    if ok:
        LOG.info("重启后健康检查通过（%s）", info)
        return True
    LOG.error("重启后仍不可用: %s", detail)
    return False


# ---------- 构建 / 冒烟门禁 ----------

def run_build() -> bool:
    LOG.info("▶ 前端构建门禁: node web/build.mjs")
    proc = subprocess.run(
        ["node", "build.mjs"], cwd=ROOT / "web", capture_output=True, text=True,
    )
    if proc.returncode != 0:
        LOG.error("构建失败:\n%s\n%s", proc.stdout[-2000:], proc.stderr[-2000:])
        return False
    LOG.info("构建通过")
    return True


def run_smoke(base: str) -> bool:
    LOG.info("▶ 接口冒烟测试: scripts/smoke-test.js")
    env = os.environ.copy()
    proc = subprocess.run(
        ["node", str(ROOT / "scripts" / "smoke-test.js"), base],
        capture_output=True, text=True, env=env,
    )
    tail = (proc.stdout + proc.stderr).strip().splitlines()[-6:]
    for line in tail:
        LOG.info("  %s", line)
    if proc.returncode != 0:
        LOG.error("冒烟测试未全部通过")
        return False
    LOG.info("冒烟测试通过")
    return True


# ---------- GitHub 参考扫描（只读，不合并） ----------

def scan_github(token: str | None, out_file: Path) -> None:
    LOG.info("▶ 只读扫描 GitHub 优秀工作台/预订类项目候选")
    queries = [
        "admin dashboard in:name,description,topics stars:>200",
        "meeting room booking system in:name,description,topics",
        "workbench admin panel in:name,description,topics stars:>100",
        "booking management system react in:name,description,topics stars:>100",
    ]
    headers = {"Accept": "application/vnd.github+json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"

    repos: dict[str, dict] = {}
    for q in queries:
        params = urllib.parse.urlencode({"q": q, "sort": "stars", "order": "desc", "per_page": 8})
        url = f"https://api.github.com/search/repositories?{params}"
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=12) as resp:
                items = json.loads(resp.read() or b"{}").get("items", [])
            for it in items:
                repos[it["full_name"]] = {
                    "stars": it.get("stargazers_count", 0),
                    "url": it.get("html_url", ""),
                    "desc": (it.get("description") or "").replace("|", "/"),
                    "topics": ", ".join(it.get("topics", [])[:6]),
                    "pushed": (it.get("pushed_at") or "")[:10],
                    "license": (it.get("license") or {}).get("spdx_id") or "-",
                }
        except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
            LOG.warning("GitHub 查询失败（%s）: %s", q, exc)

    ranked = sorted(repos.values(), key=lambda x: x["stars"], reverse=True)[:20]
    lines = [
        "# 开源工作台参考候选（watchdog 只读扫描生成）",
        "",
        "> 仅作产品设计与功能参考，**未克隆、未合并任何第三方代码**；采纳前需人工核对许可证与数据红线。",
        "",
        "| Star | 项目 | 最近提交 | 许可证 | 简介 | 标签 |",
        "| ---: | --- | --- | --- | --- | --- |",
    ]
    for r in ranked:
        name = r["url"].rstrip("/").split("/")[-1]
        owner = r["url"].rstrip("/").split("/")[-2]
        desc = r["desc"][:80]
        lines.append(
            f"| {r['stars']} | [{owner}/{name}]({r['url']}) | {r['pushed']} | {r['license']} | {desc} | {r['topics']} |"
        )
    out_file.parent.mkdir(parents=True, exist_ok=True)
    out_file.write_text("\n".join(lines) + "\n", encoding="utf-8")
    LOG.info("参考候选已写入 %s（%d 个）", out_file, len(ranked))


# ---------- 参数 ----------

def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="星河工作台自愈守护脚本")
    p.add_argument("--mode", choices=["local", "remote"], default="remote",
                   help="local=拉起本地进程；remote=经 SSH 重启远程服务")
    p.add_argument("--base", default=os.environ.get("WATCHDOG_BASE", DEFAULT_BASE), help="应用访问前缀")
    p.add_argument("--interval", type=int, default=int(os.environ.get("WATCHDOG_INTERVAL", "60")), help="轮询间隔秒")
    p.add_argument("--once", action="store_true", help="只跑一轮后退出")
    p.add_argument("--no-restart", action="store_true", help="只检测，不自动重启")
    p.add_argument("--fail-threshold", type=int, default=3, help="连续失败多少次才触发重启")
    p.add_argument("--cooldown", type=int, default=180, help="两次重启之间的冷却秒数")
    p.add_argument("--grace", type=int, default=15, help="本地刚拉起后的宽限秒数")
    p.add_argument("--verify", action="store_true", help="启动前先跑前端构建门禁")
    p.add_argument("--smoke", action="store_true", help="首次健康后跑接口冒烟测试")
    p.add_argument("--scan-github", action="store_true", help="启动时只读扫描 GitHub 参考候选")
    p.add_argument("--ssh-host", default=os.environ.get("WATCHDOG_SSH_HOST", "43.173.118.110"))
    p.add_argument("--ssh-user", default=os.environ.get("WATCHDOG_SSH_USER", "ubuntu"))
    p.add_argument("--node", default=os.environ.get("NODE_BIN", "node"))
    p.add_argument("--log-file", default=str(ROOT / "ops" / "watchdog.log"))
    p.add_argument("--verbose", action="store_true")
    return p.parse_args()


def main() -> int:
    cfg = parse_args()
    setup_logging(Path(cfg.log_file), cfg.verbose)
    signal.signal(signal.SIGTERM, _handle_signal)
    signal.signal(signal.SIGINT, _handle_signal)

    if cfg.verify and not run_build():
        return 2

    if cfg.scan_github:
        scan_github(os.environ.get("GITHUB_TOKEN"), ROOT / "ops" / "references.md")

    supervisor = LocalSupervisor(cfg.node, cfg.grace) if cfg.mode == "local" else None
    restart_enabled = not cfg.no_restart
    consecutive = 0
    last_restart = 0.0
    smoke_done = False

    LOG.info("守护启动: mode=%s base=%s interval=%ss restart=%s",
             cfg.mode, cfg.base, cfg.interval, restart_enabled)

    while not _STOP:
        ok, info, detail = health_check(cfg.base)
        if ok:
            consecutive = 0
            LOG.info("健康（%s）", info)
            if cfg.smoke and not smoke_done:
                smoke_done = run_smoke(cfg.base)
        else:
            consecutive += 1
            LOG.warning("不可用（连续 %d/%d）: %s", consecutive, cfg.fail_threshold, detail)
            if (
                restart_enabled
                and consecutive >= cfg.fail_threshold
                and time.monotonic() - last_restart > cfg.cooldown
            ):
                if cfg.mode == "remote":
                    remote_restart(cfg)
                elif supervisor:
                    supervisor.ensure()
                last_restart = time.monotonic()

        if supervisor:
            supervisor.ensure()

        if cfg.once:
            break
        time.sleep(cfg.interval)

    LOG.info("守护退出")
    return 0


if __name__ == "__main__":
    sys.exit(main())
