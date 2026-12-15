"""Install a pinned Hermes archive using its own PM lock and validation rules."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from hermes_runtime_compat import apply_source_compatibility


def install(source: Path, destination: Path) -> None:
    source, destination = source.resolve(), destination.resolve()
    if not (source / "pyproject.toml").is_file() or not (source / "uv.lock").is_file():
        raise RuntimeError("Hermes archive must include pyproject.toml and uv.lock")
    for patch in apply_source_compatibility(source):
        print(f"Verified Dopi compatibility repair: {patch['id']}", flush=True)
    python = destination / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if not python.is_file():
        subprocess.run([sys.executable, "-m", "venv", str(destination)], check=True)

    # Earlier supported releases predate PM's override-aware installer. Keep
    # their original install path available for rollback; never use it on a
    # release which supplies the official override contract.
    if not (source / "pm/pip_check.py").is_file():
        stamp = json.loads((source / "install-stamp.json").read_text(encoding="utf-8-sig"))
        version = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)", str(stamp.get("baseVersion", "")))
        if not version or not (0, 0, 0) < tuple(map(int, version.groups())) < (0, 22, 5):
            raise RuntimeError("Unknown Hermes dependency contract; previous runtime retained")
        subprocess.run([str(python), "-m", "pip", "install", "--disable-pip-version-check",
                        "--editable", f"{source}[mcp]", "aiohttp==3.14.3"], check=True)
        subprocess.run([str(python), "-m", "pip", "check"], check=True)
        return

    sys.path.insert(0, str(source))
    tools_root = destination.parent / "hermes-build-tools"
    # A copied install or another updater may own the old PM tools on Windows.
    # Keep executable trees private. Caches hold downloads, never live tools.
    with tempfile.TemporaryDirectory(prefix="dopi-hermes-pm-") as temporary:
        install_locked(source, destination, python, tools_root, Path(temporary))


def acquire_uv(source: Path, home: Path, archive_cache: Path) -> Path:
    # The venv already has the interpreter that PythonEnvironment targets.
    # Asking PM to ensure the uv *closure* would install a second Python.
    from pm.lock import Lockfile
    from pm.registry import get_package
    from pm.store import Store, current_target

    lock = Lockfile(source / "pm/lock.json")
    target = current_target()
    version, artifacts = lock.version("uv"), lock.artifacts("uv", target)
    if not version or len(artifacts) != 1 or not re.fullmatch(r"[0-9a-f]{64}", artifacts[0].get("sha256", "")):
        raise RuntimeError(f"Official Hermes PM must pin one uv archive with SHA-256 for {target}")
    artifact, = artifacts
    package = get_package("uv")
    if reason := package.missing_reason(target):
        raise RuntimeError(f"Official Hermes PM does not support uv on {target}: {reason}")
    staged = home / "uv"
    for cache in (archive_cache, home / "archives"):
        store = Store(cache)
        try:
            with store.install_lock(), store.scratch() as scratch:
                # PM's downloader checks the lock digest on cache hits as well as downloads.
                archive = store.fetch(artifact["url"], artifact["sha256"], scratch)
                package.unpack(archive, staged, target)
            break
        except PermissionError:
            if cache != archive_cache:
                raise
            print("Shared uv archive cache is inaccessible; using private download cache.", flush=True)
    package.stage(Store(home / "tools"), staged, version, target)
    reason = package.verify(staged, target)
    if reason:
        reason, _ = package.repair_staged_verification(staged, target, reason)
    if reason:
        raise RuntimeError(f"Official Hermes PM rejected its uv executable: {reason}")
    binary = package.binary(staged, target)
    if binary is None or not binary.is_file() or not binary.resolve().is_relative_to(staged.resolve()):
        raise RuntimeError("Official Hermes PM did not provide the staged uv executable")
    return binary


def install_locked(source: Path, destination: Path, python: Path, tools_root: Path, home: Path) -> None:
    os.environ["HERMES_HOME"] = str(home)
    os.environ["HERMES_RUNTIME_DIR"] = str(home / "tools")
    os.environ.pop("HERMES_PROFILE", None)
    os.environ.pop("HERMES_INSTALL_ROOT", None)
    os.environ.pop("HERMES_INSTALL_STATE_DIR", None)
    from pm.environment import PythonEnvironment

    print("Acquiring Hermes' pinned uv through official PM…", flush=True)
    uv = acquire_uv(source, home, tools_root / "uv-archives")
    environment = PythonEnvironment(uv=uv, python=python, destination=destination,
                                    cache=tools_root / "uv-cache", env=os.environ.copy(),
                                    no_config=True, output=sys.stdout)
    lock = source / "uv.lock"
    print("Installing the official frozen MCP and messaging dependency graph…", flush=True)
    with tempfile.TemporaryDirectory(prefix="oxlyc-hermes-lock-") as temporary:
        requirements = Path(temporary) / "requirements.txt"
        environment.export_requirements(source, requirements, extras=("mcp", "messaging"))
        # PM adds the lock's overrides itself. Install, rather than exact sync,
        # so unrelated existing optional dependencies are not removed.
        environment.install_requirements(
            [*requirements.read_text(encoding="utf-8").splitlines(), f'-e {source.as_uri()}'], lock=lock)
    environment.check(lock)
    print("Official Hermes lock-aware dependency validation passed.", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    install(args.source, args.destination)
