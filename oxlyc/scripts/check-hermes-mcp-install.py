"""Verify a fresh managed install without user packages or model calls.

Usage: <managed-python> scripts/check-hermes-mcp-install.py <Hermes-source>
"""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import venv

source = Path(sys.argv[1]).resolve(strict=True)
assert (source / "pyproject.toml").is_file()
with tempfile.TemporaryDirectory(prefix="oxlyc-mcp-install-") as temporary:
    root = Path(temporary)
    venv.EnvBuilder(with_pip=False).create(root)
    python = root / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    env = {key: value for key, value in os.environ.items()
           if key not in ("PYTHONPATH", "PYTHONHOME") and not key.startswith("HERMES_")}
    env["PYTHONNOUSERSITE"] = "1"
    subprocess.run([sys.executable, "-m", "pip", "--python", str(python), "install",
                    "--disable-pip-version-check", "--quiet", "-e", str(source) + "[mcp]"], env=env, check=True)
    probe = """
import hermes_cli.main
from importlib import import_module, util
modern = util.find_spec("tools.mcp") and util.find_spec("tools.mcp.connection")
client = import_module("tools.mcp.connection" if modern else "tools.mcp_tool")
assert client._ensure_mcp_sdk() and (callable(client.streamable_http_client) if modern else client._MCP_HTTP_AVAILABLE), "OXLYC MCP HTTP dependency check failed after CLI activation"
"""
    subprocess.run([str(python), "-c", probe], env=env, check=True)
    print("PASS: clean Hermes MCP HTTP runtime")
    subprocess.run([sys.executable, "-m", "pip", "--python", str(python), "check"], env=env, check=True)
