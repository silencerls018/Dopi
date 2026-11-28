"""blender_platform.py — 跨平台公共层（macOS / Windows）。

只依赖 Python 标准库。负责：
- Blender 可执行文件发现与版本读取
- uvx 可执行文件发现（GUI 进程 PATH 不可信，显式搜索常见位置）
- Blender 进程存活检测
- 官方 MCP 插件的发布信息常量

不发起任何网络请求、不写任何文件；写操作在 blender_setup.py。
"""

from __future__ import annotations

import os
import platform
import re
import shutil
import subprocess
import sys

SYSTEM = platform.system()  # "Darwin" | "Windows" | "Linux"

# ---- 官方发布信息（升级时只改这里） ----
OFFICIAL_SERVER_VERSION = "1.0.0"
OFFICIAL_SERVER_TAG = "v1.0.0"
OFFICIAL_SERVER_COMMIT = "03004fd0216bfe5e0a3d9ac9b47d5efadc3d78c4"
OFFICIAL_SERVER_FROM = (
    "git+https://projects.blender.org/lab/blender_mcp.git@"
    + OFFICIAL_SERVER_COMMIT
    + "#subdirectory=mcp"
)
OFFICIAL_SERVER_PACKAGE = "blender-mcp"
# 官方 server 依赖写的是 "mcp[cli]>=1.2.0"（无上限），而 mcp 2.0 已移除
# mcp.server.fastmcp（官方 server 的硬导入），直接装必炸。
# 用 uvx --with 把 mcp 钉在 1.x，官方修掉依赖上限前不要移除。
OFFICIAL_SERVER_WITH = ["mcp[cli]<2"]
# 官方包要求 Python >=3.10。优先使用 uv-managed 3.12；离线机器若只缓存
# 3.11/3.10 也可构建，实际选择会写入耐用环境指纹。
OFFICIAL_SERVER_PYTHONS = ("3.12", "3.11", "3.10")
OFFICIAL_ADDON_ZIP_URL = (
    "https://projects.blender.org/lab/blender_mcp/releases/download/"
    "v1.0.0/mcp-1.0.0.zip?repository=https%3A%2F%2Flab.blender.org%2F"
    "&blender_version_min=5.1.0"
)
OFFICIAL_ADDON_PACKAGE_ID = "mcp"  # extension list 里显示的包名
OFFICIAL_LAB_REPO_URL = "https://lab.blender.org/"
MIN_BLENDER_VERSION = (5, 1)
ADDON_HOST = "127.0.0.1"
ADDON_PORT = 9876


def is_macos() -> bool:
    return SYSTEM == "Darwin"


def is_windows() -> bool:
    return SYSTEM == "Windows"


def home() -> str:
    return os.path.expanduser("~")


# ---------------------------------------------------------------- Blender 本体

def blender_candidates() -> list[str]:
    """按平台返回 Blender 可执行文件的候选路径（按优先级排序）。"""
    env = os.environ.get("BLENDER_PATH")
    cands: list[str] = []
    if env:
        cands.append(env)
    if is_macos():
        cands += [
            "/Applications/Blender.app/Contents/MacOS/Blender",
            os.path.join(home(), "Applications/Blender.app/Contents/MacOS/Blender"),
        ]
    elif is_windows():
        pf = os.environ.get("ProgramFiles", r"C:\Program Files")
        root = os.path.join(pf, "Blender Foundation")
        if os.path.isdir(root):
            # 目录形如 "Blender 5.1"。必须按数字版本排序，不能用字符串排序：
            # "Blender 5.10" 的字典序会错误地排在 "Blender 5.9" 后面。
            def version_key(name: str) -> tuple[int, ...]:
                m = re.search(r"(?:^|\s)(\d+(?:\.\d+)*)", name)
                return tuple(int(part) for part in m.group(1).split(".")) if m else ()

            for d in sorted(os.listdir(root), key=version_key, reverse=True):
                exe = os.path.join(root, d, "blender.exe")
                if os.path.isfile(exe):
                    cands.append(exe)
        cands.append(os.path.join(pf, "Blender Foundation", "Blender", "blender.exe"))
    else:  # Linux 预留，本版不正式支持
        cands += ["/usr/bin/blender", "/usr/local/bin/blender"]
    return cands


def find_blender() -> str | None:
    """返回第一个存在的 Blender 可执行文件路径；找不到返回 None。"""
    for c in blender_candidates():
        if os.path.isfile(c):
            return c
    # PATH 兜底
    name = "blender.exe" if is_windows() else "blender"
    found = shutil.which(name) or shutil.which("blender")
    return found


def blender_version(blender_path: str) -> tuple[int, int] | None:
    """读取 `blender --version` 的主次版本号，失败返回 None。"""
    try:
        out = subprocess.run(
            [blender_path, "--version"],
            capture_output=True, text=True, timeout=20,
        )
        m = re.search(r"Blender\s+(\d+)\.(\d+)", out.stdout or "")
        if m:
            return int(m.group(1)), int(m.group(2))
    except Exception:
        pass
    return None


def version_ok(ver: tuple[int, int] | None) -> bool:
    return ver is not None and ver >= MIN_BLENDER_VERSION


# ---------------------------------------------------------------- uv / uvx

def uvx_candidates() -> list[str]:
    """GUI 宿主进程 PATH 不可信，显式列出常见安装位置。"""
    env = os.environ.get("UVX")
    cands: list[str] = []
    if env:
        cands.append(env)
    if is_windows():
        local_bin = os.path.join(home(), ".local", "bin")
        cands += [
            os.path.join(local_bin, "uvx.exe"),
            os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs", "uv", "uvx.exe"),
        ]
    else:
        cands += [
            os.path.join(home(), ".local", "bin", "uvx"),   # astral 官方安装器默认
            "/opt/homebrew/bin/uvx",                        # Apple Silicon Homebrew
            "/usr/local/bin/uvx",                           # Intel Homebrew
        ]
    return [c for c in cands if c]


def find_uvx() -> str | None:
    for c in uvx_candidates():
        if os.path.isfile(c) and os.access(c, os.X_OK):
            return c
    found = shutil.which("uvx")
    return found


def uv_candidates() -> list[str]:
    """返回 uv 主程序候选；耐用 venv 构建需要 uv，不只需要 uvx。"""
    env = os.environ.get("UV")
    cands: list[str] = []
    if env:
        cands.append(env)
    if is_windows():
        local_bin = os.path.join(home(), ".local", "bin")
        cands += [
            os.path.join(local_bin, "uv.exe"),
            os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs", "uv", "uv.exe"),
        ]
    else:
        cands += [
            os.path.join(home(), ".local", "bin", "uv"),
            "/opt/homebrew/bin/uv",
            "/usr/local/bin/uv",
        ]
    uvx = find_uvx()
    if uvx:
        sibling = os.path.join(os.path.dirname(uvx), "uv.exe" if is_windows() else "uv")
        cands.append(sibling)
    return [c for c in cands if c]


def find_uv() -> str | None:
    for candidate in uv_candidates():
        if os.path.isfile(candidate) and os.access(candidate, os.X_OK):
            return candidate
    return shutil.which("uv.exe" if is_windows() else "uv") or shutil.which("uv")


def venv_python_path(venv: str, system: str | None = None) -> str:
    selected = system or SYSTEM
    if selected == "Windows":
        return os.path.join(venv, "Scripts", "python.exe")
    return os.path.join(venv, "bin", "python")


def venv_server_path(venv: str, system: str | None = None) -> str:
    selected = system or SYSTEM
    if selected == "Windows":
        return os.path.join(venv, "Scripts", "blender-mcp.exe")
    return os.path.join(venv, "bin", "blender-mcp")


# ---------------------------------------------------------------- 进程检测

def blender_running() -> bool:
    """检测 Blender GUI 进程是否在运行。Windows 用 tasklist，macOS 用 pgrep。"""
    try:
        if is_windows():
            out = subprocess.run(
                ["tasklist", "/fo", "csv", "/nh"],
                capture_output=True, text=True, timeout=15,
            )
            return "blender.exe" in (out.stdout or "").lower()
        out = subprocess.run(
            ["pgrep", "-fl", "Blender"], capture_output=True, text=True, timeout=15,
        )
        return bool((out.stdout or "").strip())
    except Exception:
        return False


# ---------------------------------------------------------------- 插件目录

def blender_config_dirs() -> list[str]:
    """Blender 用户配置根目录（各版本共享前缀），用于诊断展示。"""
    if is_macos():
        return [os.path.join(home(), "Library", "Application Support", "Blender")]
    if is_windows():
        return [os.path.join(os.environ.get("APPDATA", ""), "Blender Foundation", "Blender")]
    return [os.path.join(home(), ".config", "blender")]


if __name__ == "__main__":
    # 自检输出，供健康检查与人工排查复用
    b = find_blender()
    print(f"system={SYSTEM}")
    print(f"blender={b or 'NOT_FOUND'}")
    print(f"blender_version={blender_version(b) if b else '-'}")
    print(f"uvx={find_uvx() or 'NOT_FOUND'}")
    print(f"blender_running={blender_running()}")
    sys.exit(0)
