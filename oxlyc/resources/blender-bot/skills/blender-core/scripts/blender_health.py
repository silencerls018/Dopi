"""blender_health.py — 分层健康检查（只读）。

L1 Blender 5.1+ 已安装
L2 uv/uvx 可用于安装或兼容启动（耐用环境已就绪时可跳过）
L3 官方 MCP server 耐用 venv 真实可执行
L4 官方 MCP 插件已安装并启用
L5 Blender 运行中且 9876 端口可连
L6 MCP 端到端：拉起 launcher，完成 initialize + tools/list 握手

每层输出 ok/fail + 修复指引；某层 fail 时更深层标 skip。
--json 输出结构化结果；默认输出人读文本。
"""

from __future__ import annotations

import argparse
import json
import os
import queue
import socket
import subprocess
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from blender_platform import (  # noqa: E402
    ADDON_HOST,
    ADDON_PORT,
    blender_running,
    blender_version,
    blender_version as _bv,  # noqa: F401  (保留别名便于 mock)
    find_blender,
    find_uv,
    find_uvx,
    home,
    version_ok,
)
import blender_setup  # noqa: E402

HINTS = {
    "L1": "安装 Blender 5.1+：https://www.blender.org/download/ ，装好后告诉我",
    "L1v": "当前 Blender 版本低于 5.1，官方 MCP 插件不支持，请升级",
    "L2": "运行：python3 scripts/blender_setup.py ensure-uv（自动安装 uv/uvx）",
    "L3": "运行：python3 scripts/blender_setup.py warm（构建耐用官方 server 环境）",
    "L4": "关闭 Blender 后运行：python3 scripts/blender_setup.py install-addon --yes",
    "L5": "打开 Blender（插件已启用时会自动监听 9876）",
    "L6": "查看 launcher stderr；先核对 L3，再区分 addon/9876 与 MCP 握手问题",
}

LAYERS = ["L1", "L2", "L3", "L4", "L5", "L6"]


def check_socket(host: str, port: int, timeout: float = 3.0) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def mcp_handshake(timeout: float = 45.0) -> dict:
    """MCP stdio 冒烟：initialize → tools/list → 一个官方只读工具。

    MCP stdio 传输为换行分隔的 JSON-RPC。只读操作；失败返回错误详情。
    使用 reader thread 而不是 selectors：Windows 的匿名管道不能可靠注册到
    ``selectors.DefaultSelector``。
    """
    launcher = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                            "blender_mcp_launcher.py")
    proc = subprocess.Popen(
        [sys.executable, launcher],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.PIPE, text=True, bufsize=1,
    )
    stdout_queue: queue.Queue[str | None] = queue.Queue()
    stderr_tail: list[str] = []

    def pump_stdout():
        try:
            for line in proc.stdout:
                stdout_queue.put(line)
        finally:
            stdout_queue.put(None)

    def pump_stderr():
        for line in proc.stderr:
            stderr_tail.append(line)
            if len(stderr_tail) > 80:
                del stderr_tail[:20]

    threading.Thread(target=pump_stdout, daemon=True).start()
    threading.Thread(target=pump_stderr, daemon=True).start()

    def send(obj: dict):
        proc.stdin.write(json.dumps(obj) + "\n")
        proc.stdin.flush()

    def read_reply(want_id: int) -> dict:
        deadline = time.monotonic() + timeout
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError(f"等待 id={want_id} 的响应超时（{timeout}s）")
            try:
                line = stdout_queue.get(timeout=remaining)
            except queue.Empty as exc:
                raise TimeoutError(
                    f"等待 id={want_id} 的响应超时（{timeout}s）") from exc
            if line is None:
                detail = "".join(stderr_tail)[-2000:]
                raise EOFError(f"server 提前退出；stderr={detail!r}")
            msg = json.loads(line)
            if msg.get("id") == want_id:
                return msg
            # 其余为通知/日志，跳过

    try:
        send({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "hub-blender-health", "version": "0.2.3"},
        }})
        init = read_reply(1)
        if "error" in init:
            return {"ok": False, "error": init["error"]}
        send({"jsonrpc": "2.0", "method": "notifications/initialized"})
        send({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}})
        tools = read_reply(2)
        if "error" in tools:
            # JSON-RPC 错误不能当作空工具面：误分类为 tools-empty 会给出错误指引
            return {"ok": False, "error": tools["error"]}
        names = [t.get("name") for t in
                 tools.get("result", {}).get("tools", [])]
        probe = None
        if "get_blendfile_summary_path_info" in names:
            send({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {
                "name": "get_blendfile_summary_path_info", "arguments": {},
            }})
            called = read_reply(3)
            if "error" in called:
                return {"ok": False, "error": called["error"], "tools": names}
            call_result = called.get("result", {})
            if call_result.get("isError"):
                return {"ok": False, "error": call_result.get("content"),
                        "tools": names}
            probe = "get_blendfile_summary_path_info"
        if not names:
            return {"ok": False, "error": "tools/list 返回空数组",
                    "failureKind": "tools-empty", "tools": names}
        if probe is None:
            return {"ok": False,
                    "error": ("工具非空但缺少固定只读探测工具 "
                               "get_blendfile_summary_path_info"),
                    "failureKind": "unexpected-tool-surface", "tools": names}
        return {"ok": True, "tools": names,
                "server": init.get("result", {}).get("serverInfo", {}),
                "readonlyProbe": probe}
    except Exception as e:
        return {"ok": False, "error": str(e)}
    finally:
        try:
            proc.terminate()
            proc.wait(timeout=5)
        except Exception:
            proc.kill()


def run_checks(with_mcp: bool) -> dict:
    res: dict[str, dict] = {}

    blender = find_blender()
    ver = blender_version(blender) if blender else None
    res["L1"] = {"ok": bool(blender) and version_ok(ver),
                 "detail": blender or "not found", "version": ver,
                 "hint": None if blender else HINTS["L1"]}
    if blender and not version_ok(ver):
        res["L1"]["hint"] = HINTS["L1v"]

    environment = blender_setup.server_environment_status(deep=True)
    uv = find_uv()
    uvx = find_uvx()
    provisioning = bool(uv and uvx)
    res["L2"] = {
        "ok": provisioning or bool(environment.get("ok")),
        "detail": ("uv=%s uvx=%s" % (uv, uvx) if provisioning
                   else "durable environment ready; uv/uvx repair tools unavailable"
                   if environment.get("ok") else "uv/uvx not found"),
        "hint": None if provisioning or environment.get("ok") else HINTS["L2"],
    }

    res["L3"] = {
        "ok": bool(environment.get("ok")),
        "detail": ("ready: %s" % environment.get("executable")
                   if environment.get("ok") else
                   "%s: %s" % (environment.get("status"), environment.get("detail"))),
        "status": environment.get("status"),
        "environment": environment,
        "hint": None if environment.get("ok") else HINTS["L3"],
    }

    if res["L1"]["ok"]:
        installed = blender_setup.addon_installed(blender)
        res["L4"] = {"ok": installed is True,
                     "detail": {True: "installed", False: "not installed",
                                None: "unknown"}[installed],
                     "hint": HINTS["L4"]}
    else:
        res["L4"] = {"ok": False, "detail": "skip", "hint": HINTS["L4"]}

    running = blender_running()
    sock = check_socket(ADDON_HOST, ADDON_PORT) if running else False
    res["L5"] = {"ok": running and sock,
                 "detail": f"running={running} socket={sock}",
                 "hint": HINTS["L5"]}

    if with_mcp and (environment.get("ok") or uvx):
        hs = mcp_handshake()
        res["L6"] = {"ok": hs["ok"],
                     "detail": (f"{len(hs.get('tools', []))} tools"
                                if hs["ok"] else hs.get("error")),
                     "hint": None if hs["ok"] else HINTS["L6"]}
        if hs.get("failureKind"):
            res["L6"]["failureKind"] = hs["failureKind"]
        if hs["ok"]:
            res["L6"]["tools"] = hs["tools"]
            res["L6"]["readonlyProbe"] = hs.get("readonlyProbe")
    else:
        res["L6"] = {"ok": False, "detail": "skip",
                     "hint": None if not with_mcp else HINTS["L6"]}
    return res


def main() -> int:
    ap = argparse.ArgumentParser(description="Blender 插件分层健康检查（只读）")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--skip-mcp", action="store_true",
                    help="跳过 L6 端到端握手（避免拉起 server）")
    a = ap.parse_args()

    res = run_checks(with_mcp=not a.skip_mcp)
    all_ok = all(v["ok"] or v["detail"] == "skip" for v in res.values())
    readonly_probe_passed = bool(
        res.get("L6", {}).get("ok")
        and res.get("L6", {}).get("readonlyProbe") == "get_blendfile_summary_path_info"
    )
    mcp_ready = bool(res.get("L6", {}).get("ok") and readonly_probe_passed)

    if a.json:
        print(json.dumps({"ok": all_ok, "mcpReady": mcp_ready,
                          "readonlyProbePassed": readonly_probe_passed,
                          "layers": res}, ensure_ascii=False,
                         indent=2, default=str))
    else:
        for layer in LAYERS:
            r = res[layer]
            mark = "✅" if r["ok"] else ("⏭" if r["detail"] == "skip" else "❌")
            print(f"{mark} {layer}: {r['detail']}")
            if not r["ok"] and r.get("hint"):
                print(f"   修复：{r['hint']}")
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
