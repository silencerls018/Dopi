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
    # PM acquisition must not load or edit the user's active profile.
    os.environ["HERMES_HOME"] = str(tools_root / "pm-home")
    os.environ.pop("HERMES_PROFILE", None)
    os.environ.pop("HERMES_INSTALL_ROOT", None)
    from pm.environment import PythonEnvironment
    from pm.install import ensure, uv_launcher

    print("Acquiring Hermes' pinned uv through official PM…", flush=True)
    ensure("uv", explicit=True)
    uv = uv_launcher("uv")
    if uv is None:
        raise RuntimeError("Official Hermes PM did not provide its pinned uv")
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
