"""blender_mcp_launcher.py — 官方 MCP server 的备用启动器。

正式的 server 由连接器托管（manifest pypi 安装 + `python -m blmcp`）。
本启动器只服务健康检查的端到端握手与连接器不可用时的兜底：优先解析 setup 构建的耐用官方 server venv；不存在时才兼容回退 uvx。
stdio 原样透传。不实现任何协议逻辑，协议归官方 server。

为什么保留它：GUI 宿主进程不继承终端 PATH，
直接写 "uvx" 会报 spawn uvx ENOENT（sid 社区版的第一大踩坑点）；
uvx 位置由本启动器显式搜索。

失败时向 stderr 打印可操作的指引并以非零码退出，让宿主把失败暴露给用户，
由 blender-setup 技能接管引导。
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from blender_platform import (  # noqa: E402
    OFFICIAL_SERVER_FROM,
    OFFICIAL_SERVER_PACKAGE,
    OFFICIAL_SERVER_WITH,
    find_uvx,
)
import blender_setup  # noqa: E402

GUIDE = """\
[blender-launcher] 耐用 server 环境不可用，且找不到 uvx（uv 包管理器的运行器）。
修复方式：先运行 blender-setup 技能的分层诊断定位断层，
然后运行 `python3 scripts/blender_setup.py warm`；已有完整 uv cache 时可离线完成。
手动安装可参考 https://docs.astral.sh/uv/getting-started/installation/
"""


def build_server_command(uvx: str, extra_args: list[str] | None = None) -> list[str]:
    """Build the exact pinned official-server argv without invoking a shell."""
    args = [uvx, "--from", OFFICIAL_SERVER_FROM]
    for dependency in OFFICIAL_SERVER_WITH:
        args += ["--with", dependency]
    args.append(OFFICIAL_SERVER_PACKAGE)
    args += list(extra_args or [])
    return args


def build_durable_server_command(executable: str,
                                 extra_args: list[str] | None = None) -> list[str]:
    return [executable] + list(extra_args or [])


def launch_server(executable: str, args: list[str], env: dict) -> int:
    """Replace the launcher without a shell; Windows preserves the exit code."""
    if sys.platform == "win32":
        import subprocess
        proc = subprocess.run(args, env=env)
        return proc.returncode
    os.execve(executable, args, env)
    return 127


def main() -> int:
    env = dict(os.environ)
    # 官方 server 默认连 localhost:9876；如需远程由用户显式配置
    env.setdefault("BLENDER_HOST", "127.0.0.1")
    env.setdefault("BLENDER_PORT", "9876")

    durable = blender_setup.server_environment_status(deep=False)
    if durable.get("ok"):
        executable = durable["executable"]
        return launch_server(
            executable,
            build_durable_server_command(executable, sys.argv[1:]),
            env,
        )

    # 向后兼容：未执行新版 warm 的机器仍可使用原 uvx 路线。完整 commit
    # 已固定，但 generic Git host 仍可能受网络策略影响；stderr 给出持久修复。
    print("[blender-launcher] durable environment %s: %s; falling back to uvx. "
          "Run `python3 scripts/blender_setup.py warm` for network-free startup."
          % (durable.get("status", "unavailable"), durable.get("detail", "")),
          file=sys.stderr)
    uvx = find_uvx()
    if not uvx:
        print(GUIDE, file=sys.stderr)
        return 2
    return launch_server(uvx, build_server_command(uvx, sys.argv[1:]), env)


if __name__ == "__main__":
    sys.exit(main())
