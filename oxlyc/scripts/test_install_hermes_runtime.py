import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


INSTALLER = Path(__file__).with_name("install-hermes-runtime.py")


class IsolatedPmTest(unittest.TestCase):
    def test_install_and_retry_never_replace_live_or_inherited_tools(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source, venv = root / "source", root / "venv"
            pm = source / "pm"
            pm.mkdir(parents=True)
            for name in ("__init__.py", "pip_check.py"):
                (pm / name).touch()
            for name in ("uv.lock", "pyproject.toml"):
                (source / name).touch()
            python = venv / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
            python.parent.mkdir(parents=True)
            python.touch()
            (pm / "lock.py").write_text("""
class Lockfile:
    def __init__(self, path):
        assert path.name == "lock.json"
    def version(self, name):
        assert name == "uv"
        return "1.2.3"
    def artifacts(self, name, target):
        assert name == "uv" and target == "test-target"
        return [{"url": "https://example.test/uv.zip", "sha256": "a" * 64}]
""", encoding="utf-8")
            (pm / "store.py").write_text("""
import json, os
from pathlib import Path
from contextlib import nullcontext
def current_target():
    return "test-target"
class Store:
    def __init__(self, root):
        self.root = root
    def install_lock(self):
        if self.root.name == "uv-archives" and os.environ.get("TEST_FAIL") == "acl":
            raise PermissionError("foreign cache")
        return nullcontext()
    def scratch(self):
        return nullcontext(Path(os.environ["HERMES_HOME"]))
    def fetch(self, url, sha256, scratch):
        assert self.root.name == ("archives" if os.environ.get("TEST_FAIL") == "acl" else "uv-archives")
        assert (url, sha256) == ("https://example.test/uv.zip", "a" * 64)
        assert Path(os.environ["HERMES_RUNTIME_DIR"]) == scratch / "tools"
        assert not {"HERMES_PROFILE", "HERMES_INSTALL_ROOT", "HERMES_INSTALL_STATE_DIR"} & os.environ.keys()
        Path(os.environ["RECEIPT"]).write_text(json.dumps(str(scratch)))
        if os.environ.get("TEST_FAIL") == "hash":
            raise RuntimeError("bad archive digest")
        return scratch / "verified-archive"
""", encoding="utf-8")
            (pm / "registry.py").write_text("""
import os
class Package:
    def missing_reason(self, target):
        return None
    def unpack(self, archive, staged, target):
        assert archive.name == "verified-archive"
        staged.mkdir()
        (staged / "uv").touch()
    def stage(self, store, staged, version, target):
        assert version == "1.2.3" and target == "test-target"
    def verify(self, staged, target):
        return "invalid uv executable" if os.environ.get("TEST_FAIL") == "verify" else ""
    def repair_staged_verification(self, staged, target, reason):
        return reason, ""
    def binary(self, staged, target):
        return staged / "uv"
def get_package(name):
    assert name == "uv"
    return Package()
""", encoding="utf-8")
            (pm / "environment.py").write_text("""
from pathlib import Path
class PythonEnvironment:
    def __init__(self, *, cache, destination, **options):
        assert cache == destination.parent / "hermes-build-tools" / "uv-cache"
    def export_requirements(self, source, requirements, **options):
        requirements.touch()
    def install_requirements(self, requirements, *, lock):
        assert lock.is_file()
    def check(self, lock):
        assert lock.is_file()
""", encoding="utf-8")
            legacy = root / "hermes-build-tools" / "pm-home"
            legacy.mkdir(parents=True)
            sentinel = legacy / "unavailable-tools"
            sentinel.touch()
            receipt = root / "receipt.json"
            env = {**os.environ, "HERMES_HOME": str(legacy), "HERMES_RUNTIME_DIR": str(legacy),
                   "HERMES_PROFILE": "active", "HERMES_INSTALL_ROOT": str(source),
                   "HERMES_INSTALL_STATE_DIR": str(legacy), "RECEIPT": str(receipt)}
            homes = set()
            for fail in ("hash", "verify", "acl", ""):
                result = subprocess.run([sys.executable, "-B", INSTALLER, source, venv],
                                        env={**env, "TEST_FAIL": fail}, capture_output=True, text=True)
                self.assertEqual(result.returncode == 0, fail in ("", "acl"), result.stderr)
                if fail in ("hash", "verify"):
                    self.assertIn("bad archive digest" if fail == "hash" else "invalid uv executable", result.stderr)
                home = Path(json.loads(receipt.read_text()))
                self.assertNotEqual(home, legacy)
                self.assertFalse(home.exists())
                homes.add(home)
            self.assertEqual(len(homes), 4)
            self.assertEqual(list(legacy.iterdir()), [sentinel])


if __name__ == "__main__":
    unittest.main()
