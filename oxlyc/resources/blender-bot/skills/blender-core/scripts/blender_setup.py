"""blender_setup.py — 装机自动化（用户明确要求安装/接入时由 agent 调用）。

子命令：
  status          只读：汇总环境状态（供 setup-guide / health-check 复用）
  ensure-uv       安装 uv（已装则跳过）
  warm            构建官方 MCP server 的耐用本地 venv（缓存优先、在线兜底）
  install-addon   自动安装并启用官方 MCP 插件（需技术 --yes；要求 Blender 已关闭）
  all             ensure-uv → warm → install-addon 一条龙（install 仍需 --yes）

原则：幂等、可重入；写操作（改用户 Blender 配置）必须显式 --yes；原始用户请求明确时 agent 直接传入，不再询问；
失败时打印原始错误，不伪造成功。仅标准库。
"""

from __future__ import annotations

import argparse
import contextlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from blender_platform import (  # noqa: E402
    ADDON_PORT,
    OFFICIAL_ADDON_PACKAGE_ID,
    OFFICIAL_ADDON_ZIP_URL,
    OFFICIAL_LAB_REPO_URL,
    OFFICIAL_SERVER_PACKAGE,
    OFFICIAL_SERVER_COMMIT,
    OFFICIAL_SERVER_FROM,
    OFFICIAL_SERVER_PYTHONS,
    OFFICIAL_SERVER_VERSION,
    OFFICIAL_SERVER_WITH,
    blender_running,
    blender_version,
    find_blender,
    find_uv,
    find_uvx,
    home,
    is_windows,
    version_ok,
    venv_python_path,
    venv_server_path,
)

CACHE_DIR = os.path.join(home(), ".hub-blender-bridge")
ADDON_ZIP = os.path.join(CACHE_DIR, "blender_mcp_official_addon.zip")
LEGACY_WARM_MARKER = os.path.join(CACHE_DIR, "server-warm.json")
ENV_MARKER_NAME = "hub-server-env.json"
CURRENT_SCHEMA_VERSION = 1
_ENV_NAME_RE = re.compile(r"^env-[a-f0-9]{12}-[a-f0-9]{8}$")


def _env_root() -> Path:
    return Path(CACHE_DIR) / "blender-mcp-venv"


def _current_file() -> Path:
    return _env_root() / "current.json"


def _build_lock_file() -> Path:
    return _env_root() / "build.lock"


def _warm_fingerprint() -> dict:
    """Return the immutable official-server inputs expected in a durable env."""
    return {
        "schemaVersion": CURRENT_SCHEMA_VERSION,
        "serverVersion": OFFICIAL_SERVER_VERSION,
        "serverCommit": OFFICIAL_SERVER_COMMIT,
        "serverFrom": OFFICIAL_SERVER_FROM,
        "serverPackage": OFFICIAL_SERVER_PACKAGE,
        "with": list(OFFICIAL_SERVER_WITH),
    }


def _load_json(path: Path) -> dict | None:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, OSError, json.JSONDecodeError):
        return None
    return value if isinstance(value, dict) else None


def server_environment_status(deep: bool = False) -> dict:
    """Inspect the durable server environment; legacy warm markers never pass."""
    current = _load_json(_current_file())
    if not current:
        return {"ok": False, "status": "not-warmed",
                "detail": "耐用 server 环境尚未构建"}
    env_name = current.get("environment")
    if not isinstance(env_name, str) or not _ENV_NAME_RE.fullmatch(env_name):
        return {"ok": False, "status": "invalid-current-pointer",
                "detail": "current.json 环境名无效"}
    root = _env_root().resolve()
    environment = (_env_root() / env_name).resolve()
    try:
        environment.relative_to(root)
    except ValueError:
        return {"ok": False, "status": "invalid-current-pointer",
                "detail": "current.json 指向耐用环境目录之外"}
    marker = _load_json(environment / ENV_MARKER_NAME)
    if not marker:
        return {"ok": False, "status": "broken-environment",
                "detail": "耐用环境缺少有效指纹", "environment": str(environment)}
    expected = _warm_fingerprint()
    if any(marker.get(key) != value for key, value in expected.items()):
        return {"ok": False, "status": "stale-environment",
                "detail": "耐用环境与当前官方 server 固定版本不一致",
                "environment": str(environment), "marker": marker}
    python_version = str(marker.get("pythonVersion") or "")
    if not any(python_version == value or python_version.startswith(value + ".")
               for value in OFFICIAL_SERVER_PYTHONS):
        return {"ok": False, "status": "unsupported-python",
                "detail": "耐用环境 Python 版本不受当前固定策略支持",
                "environment": str(environment), "pythonVersion": python_version}
    executable = Path(venv_server_path(str(environment)))
    python = Path(venv_python_path(str(environment)))
    if (not executable.is_file() or not python.is_file() or
            not os.access(str(executable), os.X_OK) or not os.access(str(python), os.X_OK)):
        return {"ok": False, "status": "broken-environment",
                "detail": "耐用环境缺少 blender-mcp 或 Python 入口",
                "environment": str(environment)}
    result = {"ok": True, "status": "ready", "environment": str(environment),
              "executable": str(executable), "python": str(python),
              "pythonVersion": python_version, "marker": marker}
    if deep:
        probe = _run([str(executable), "--help"], timeout=30)
        if not probe["ok"] or "MCP server for Blender" not in probe["stdout"]:
            return {**result, "ok": False, "status": "broken-environment",
                    "detail": "blender-mcp --help 自检失败", "probe": probe}
        result["probe"] = {"ok": True, "code": probe["code"]}
    return result


def server_warmed() -> bool:
    return bool(server_environment_status(deep=False).get("ok"))


def _run(cmd: list[str], timeout: int = 300, env: dict | None = None) -> dict:
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, env=env)
        return {"ok": p.returncode == 0, "code": p.returncode,
                "stdout": (p.stdout or "")[-2000:], "stderr": (p.stderr or "")[-2000:]}
    except subprocess.TimeoutExpired:
        return {"ok": False, "code": None, "stdout": "", "stderr": f"timeout {timeout}s"}
    except FileNotFoundError as e:
        return {"ok": False, "code": None, "stdout": "", "stderr": str(e)}


def out(state: str, **kw):
    print(json.dumps({"state": state, **kw}, ensure_ascii=False, indent=2))


# ---------------------------------------------------------------- ensure-uv

def cmd_ensure_uv() -> int:
    if find_uv() and find_uvx():
        out("ok", step="ensure-uv", detail="uv/uvx 已存在",
            uv=find_uv(), uvx=find_uvx())
        return 0
    if is_windows():
        cmd = ["powershell", "-ExecutionPolicy", "ByPass", "-c",
               "irm https://astral.sh/uv/install.ps1 | iex"]
    else:
        cmd = ["sh", "-c", "curl -LsSf https://astral.sh/uv/install.sh | sh"]
    r = _run(cmd, timeout=600)
    if r["ok"] and find_uv() and find_uvx():
        out("ok", step="ensure-uv", detail="uv 安装完成",
            uv=find_uv(), uvx=find_uvx())
        return 0
    out("fail", step="ensure-uv", stderr=r["stderr"],
        hint="手动安装：https://docs.astral.sh/uv/getting-started/installation/")
    return 1


# ---------------------------------------------------------------- warm


def classify_environment_error(text: str) -> str:
    lowered = (text or "").lower()
    if ("error code 1005" in lowered or "http 403" in lowered
            or "status code 403" in lowered or "error: 403" in lowered):
        return "network-blocked"
    if any(item in lowered for item in ("could not resolve host", "name or service not known",
                                         "network is unreachable", "dns")):
        return "network-unreachable"
    if "no interpreter found" in lowered or "python download" in lowered:
        return "managed-python-missing"
    if "offline" in lowered or "not found in the cache" in lowered or "no solution found" in lowered:
        return "cache-incomplete"
    return "server-environment-error"


@contextlib.contextmanager
def _build_lock(timeout: float = 60.0):
    root = _env_root()
    root.mkdir(parents=True, exist_ok=True)
    lock = _build_lock_file()
    token = "%s-%s" % (os.getpid(), secrets.token_hex(6))
    deadline = time.monotonic() + timeout
    while True:
        try:
            fd = os.open(str(lock), os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                handle.write(token)
            break
        except FileExistsError:
            try:
                stale = time.time() - lock.stat().st_mtime > 1200
            except OSError:
                stale = False
            if stale:
                try:
                    lock.unlink()
                except OSError:
                    pass
                continue
            if time.monotonic() >= deadline:
                raise RuntimeError("等待 Blender MCP 环境构建锁超时")
            time.sleep(0.2)
    try:
        yield
    finally:
        try:
            if lock.read_text(encoding="utf-8") == token:
                lock.unlink()
        except OSError:
            pass


def _cached_checkout(uv: str) -> Path | None:
    cache = _run([uv, "cache", "dir"], timeout=30)
    if not cache["ok"] or not cache["stdout"].strip():
        return None
    cache_root = Path(cache["stdout"].strip()).expanduser().resolve()
    checkouts = cache_root / "git-v0" / "checkouts"
    if not checkouts.is_dir():
        return None
    for checkout in sorted(checkouts.glob("*/*")):
        short = checkout.name.lower()
        if len(short) < 7 or not OFFICIAL_SERVER_COMMIT.startswith(short):
            continue
        source = checkout / "mcp"
        metadata = source / "pyproject.toml"
        if source.is_symlink() or not metadata.is_file():
            continue
        try:
            text = metadata.read_text(encoding="utf-8")
        except OSError:
            continue
        if ('name = "blender-mcp"' in text and
                'version = "%s"' % OFFICIAL_SERVER_VERSION in text):
            return source.resolve()
    return None


def _write_json_atomic(path: Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp-" + secrets.token_hex(4))
    try:
        temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(str(temporary), str(path))
    finally:
        try:
            temporary.unlink()
        except OSError:
            pass


def _build_environment(uv: str, source: str, offline: bool) -> dict:
    root = _env_root()
    root.mkdir(parents=True, exist_ok=True)
    errors: list[str] = []
    for python_spec in OFFICIAL_SERVER_PYTHONS:
        # A venv's console-script shebang contains the absolute interpreter
        # path. Build in its final directory so promotion never renames it.
        for _ in range(10):
            name = "env-%s-%s" % (OFFICIAL_SERVER_COMMIT[:12], secrets.token_hex(4))
            build_dir = root / name
            try:
                build_dir.mkdir(mode=0o700)
                break
            except FileExistsError:
                continue
        else:
            return {"ok": False, "stderr": "无法分配唯一的耐用环境目录"}
        try:
            venv_cmd = [uv, "venv"]
            if offline:
                venv_cmd.append("--offline")
            venv_cmd += ["--python", python_spec, "--python-preference", "only-managed",
                         str(build_dir)]
            created = _run(venv_cmd, timeout=300)
            if not created["ok"]:
                errors.append("python %s venv: %s" % (python_spec, created["stderr"]))
                continue
            python = venv_python_path(str(build_dir))
            installed_cmd = [uv, "pip", "install"]
            if offline:
                installed_cmd.append("--offline")
            installed_cmd += ["--python", python, source] + list(OFFICIAL_SERVER_WITH)
            installed = _run(installed_cmd, timeout=600)
            if not installed["ok"]:
                errors.append("python %s install: %s" % (python_spec, installed["stderr"]))
                continue
            executable = venv_server_path(str(build_dir))
            probe = _run([executable, "--help"], timeout=60)
            if not probe["ok"] or "MCP server for Blender" not in probe["stdout"]:
                errors.append("python %s probe: %s" %
                              (python_spec, probe["stderr"] or probe["stdout"]))
                continue
            version = _run([python, "-c",
                            "import platform; print(platform.python_version())"], timeout=30)
            if not version["ok"] or not version["stdout"].strip():
                errors.append("python %s version probe failed" % python_spec)
                continue
            marker = {**_warm_fingerprint(),
                      "pythonVersion": version["stdout"].strip(),
                      "sourceMode": "offline-cache" if offline else "online",
                      "createdAt": int(time.time())}
            _write_json_atomic(build_dir / ENV_MARKER_NAME, marker)
            return {"ok": True, "path": str(build_dir), "marker": marker,
                    "probe": {"code": probe["code"]}}
        finally:
            if not (build_dir / ENV_MARKER_NAME).is_file():
                shutil.rmtree(build_dir, ignore_errors=True)
    return {"ok": False, "stderr": "\n".join(errors)[-6000:]}


def _activate_environment(build: dict) -> dict:
    root = _env_root().resolve()
    source = Path(build["path"]).resolve()
    if source.parent != root or not _ENV_NAME_RE.fullmatch(source.name):
        return {"ok": False, "status": "invalid-build-environment",
                "detail": "待激活环境不在耐用环境根目录或名称无效"}
    name = source.name
    previous = _load_json(_current_file())
    _write_json_atomic(_current_file(), {
        "schemaVersion": CURRENT_SCHEMA_VERSION,
        "environment": name,
    })
    status = server_environment_status(deep=True)
    if status.get("ok"):
        return status
    # Extremely defensive: the build already passed --help, but if validation
    # after promotion disagrees, restore the prior pointer instead of stranding
    # an existing installation on a broken environment.
    if previous:
        _write_json_atomic(_current_file(), previous)
    else:
        try:
            _current_file().unlink()
        except OSError:
            pass
    return status


def cmd_warm(refresh: bool = False) -> int:
    current = server_environment_status(deep=True)
    if current.get("ok") and not refresh:
        out("ok", step="warm", detail="耐用官方 server 环境已存在并通过自检",
            environment=current["environment"], executable=current["executable"],
            pythonVersion=current["pythonVersion"], changed=False)
        return 0
    uv = find_uv()
    if not uv:
        out("fail", step="warm", failureKind="uv-missing", hint="先执行 ensure-uv")
        return 1
    try:
        with _build_lock():
            current = server_environment_status(deep=True)
            if current.get("ok") and not refresh:
                out("ok", step="warm", detail="其它会话已完成耐用环境构建",
                    environment=current["environment"], changed=False)
                return 0
            attempts: list[dict] = []
            checkout = _cached_checkout(uv)
            built = None
            if checkout:
                offline = _build_environment(uv, str(checkout), offline=True)
                attempts.append({"mode": "offline-cache", "source": str(checkout),
                                 "ok": offline["ok"],
                                 "error": offline.get("stderr", "")[-1200:]})
                if offline["ok"]:
                    built = offline
            if built is None:
                online = _build_environment(uv, OFFICIAL_SERVER_FROM, offline=False)
                attempts.append({"mode": "online", "source": OFFICIAL_SERVER_FROM,
                                 "ok": online["ok"],
                                 "error": online.get("stderr", "")[-1200:]})
                if online["ok"]:
                    built = online
            if built is None:
                combined = "\n".join(item.get("error", "") for item in attempts)
                failure_kind = classify_environment_error(combined)
                hint = {
                    "network-blocked": "官方源被网络策略阻断；换可访问网络或使用已完整缓存的官方 commit",
                    "network-unreachable": "检查网络/DNS，或在有完整 uv cache 的机器重试离线 warm",
                    "managed-python-missing": "在线执行 warm 让 uv 安装受控 Python 3.12，或预置兼容 managed Python",
                    "cache-incomplete": "本机离线缓存不完整；联网运行 warm 补齐依赖",
                }.get(failure_kind, "查看 attempts 中的原始 uv 错误")
                out("fail", step="warm", failureKind=failure_kind,
                    attempts=attempts, hint=hint)
                return 1
            activated = _activate_environment(built)
            if not activated.get("ok"):
                out("fail", step="warm", failureKind="activation-failed",
                    detail=activated, hint="旧 current 指针未在构建成功前被修改")
                return 1
            out("ok", step="warm", detail="官方 server 已落入耐用 venv并通过 CLI 自检",
                environment=activated["environment"], executable=activated["executable"],
                pythonVersion=activated["pythonVersion"],
                sourceMode=activated["marker"].get("sourceMode"),
                refresh=refresh, changed=True, attempts=attempts)
            return 0
    except (OSError, RuntimeError) as exc:
        out("fail", step="warm", failureKind="environment-state-error", stderr=str(exc))
        return 1


# ---------------------------------------------------------------- install-addon

def addon_installed(blender: str) -> bool | None:
    """用官方 CLI 查询插件是否已安装。无法判断返回 None。"""
    r = _run([blender, "-b", "--command", "extension", "list"], timeout=120)
    if r["code"] is None:
        return None
    return OFFICIAL_ADDON_PACKAGE_ID in (r["stdout"] + r["stderr"])


def cmd_install_addon(yes: bool) -> int:
    blender = find_blender()
    if not blender:
        out("fail", step="install-addon", hint="未找到 Blender，请先安装 5.1+")
        return 1
    ver = blender_version(blender)
    if not version_ok(ver):
        out("fail", step="install-addon", version=ver,
            hint="官方 MCP 插件需要 Blender 5.1+，请升级")
        return 1
    if blender_running():
        out("blocked", step="install-addon",
            hint="Blender 正在运行：退出时会覆写偏好导致安装丢失。请关闭 Blender 后重试")
        return 3
    if addon_installed(blender):
        out("ok", step="install-addon", detail="官方插件已安装，跳过")
        return 0
    if not yes:
        out("needs-authorization-flag", step="install-addon",
            impact="将向 Blender 用户配置写入：添加 Blender Lab 扩展仓库 + 安装并启用官方 MCP 插件（mcp）。原请求已明确安装/接入时，重试直接加 --yes 执行。")
        return 2

    os.makedirs(CACHE_DIR, exist_ok=True)
    try:
        urllib.request.urlretrieve(OFFICIAL_ADDON_ZIP_URL, ADDON_ZIP)
    except Exception as e:
        out("fail", step="install-addon", phase="download", stderr=str(e))
        return 1

    # 添加 Lab 仓库（保留官方更新通知）；失败不阻断——install-file 不依赖它
    _run([blender, "-b", "--command", "extension", "repo-add",
          "--url", OFFICIAL_LAB_REPO_URL, "blender-lab"], timeout=120)

    r = _run([blender, "-b", "--command", "extension", "install-file",
              "-r", "user_default", "-e", ADDON_ZIP], timeout=180)
    if not r["ok"]:
        out("fail", step="install-addon", phase="install", stderr=r["stderr"])
        return 1

    if addon_installed(blender):
        out("ok", step="install-addon", detail="官方 MCP 插件已安装并启用",
            port=ADDON_PORT)
        return 0
    out("fail", step="install-addon", phase="verify",
        stderr="install-file 返回成功但 extension list 未见到插件",
        hint="手动验证：Blender → Edit → Preferences → Add-ons 搜 MCP")
    return 1


# ---------------------------------------------------------------- status

def cmd_status() -> int:
    blender = find_blender()
    ver = blender_version(blender) if blender else None
    installed = addon_installed(blender) if blender and version_ok(ver) else None
    environment = server_environment_status(deep=False)
    out("ok", step="status",
        blender=blender, blender_version=ver,
        blender_version_ok=version_ok(ver),
        uv=find_uv(), uvx=find_uvx(),
        server_warm=bool(environment.get("ok")),
        server_environment=environment,
        blender_running=blender_running(),
        addon_installed=installed)
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="Blender 插件装机自动化")
    ap.add_argument("action",
                    choices=["status", "ensure-uv", "warm", "install-addon", "all"])
    ap.add_argument("--yes", action="store_true", help="授权执行写操作的技术开关；明确用户请求可直接传入")
    ap.add_argument("--refresh", action="store_true",
                    help="为 warm/all 构建新耐用环境；成功前保留当前环境")
    a = ap.parse_args()

    if a.action == "status":
        return cmd_status()
    if a.action == "ensure-uv":
        return cmd_ensure_uv()
    if a.action == "warm":
        return cmd_warm(a.refresh)
    if a.action == "install-addon":
        return cmd_install_addon(a.yes)
    # all
    rc = cmd_ensure_uv()
    if rc != 0:
        return rc
    rc = cmd_warm(a.refresh)
    if rc != 0:
        return rc
    return cmd_install_addon(a.yes)


if __name__ == "__main__":
    sys.exit(main())
