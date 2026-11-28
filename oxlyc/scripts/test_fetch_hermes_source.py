import importlib.util
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile


spec = importlib.util.spec_from_file_location("fetch_hermes_source", Path(__file__).with_name("fetch-hermes-source.py"))
source = importlib.util.module_from_spec(spec)
spec.loader.exec_module(source)
SHA = "a" * 40


def bundle_bytes():
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as bundle:
        for name in ("pyproject.toml", "apps/desktop/package.json", "website/skip.txt"):
            bundle.writestr(f"hermes-agent-{SHA}/{name}", name)
    return data.getvalue()


class Response(io.BytesIO):
    def __init__(self, data, size):
        super().__init__(data)
        self.headers = {"Content-Length": str(size)}


class FetchHermesSourceTests(unittest.TestCase):
    def test_interrupted_download_retries_and_desktop_reuses_verified_archive(self):
        archive = bundle_bytes()
        with tempfile.TemporaryDirectory() as folder, patch.object(source.time, "sleep"), \
                patch.object(source.urllib.request, "build_opener") as opener:
            open_url = opener.return_value.open
            open_url.side_effect = [Response(archive[:10], len(archive)), Response(archive, len(archive))]
            core = Path(folder, "hermes-agent-sources", SHA)
            desktop = Path(folder, "hermes-desktop-sources", SHA)
            source.prepare(SHA, core, True)
            source.prepare(SHA, desktop, True)
            self.assertEqual(open_url.call_count, 2)
            self.assertEqual(open_url.call_args_list[0].args[0].host, "codeload.github.com")
            self.assertEqual(open_url.call_args_list[1].args[0].host, "github.com")
            self.assertTrue((core / "pyproject.toml").is_file())
            self.assertFalse((core / "website").exists())
            (desktop / "pyproject.toml").write_text("overlay")
            self.assertEqual((core / "pyproject.toml").read_text(), "pyproject.toml")

    def test_corrupt_cached_zip_is_replaced(self):
        archive = bundle_bytes()
        with tempfile.TemporaryDirectory() as folder, patch.object(source.urllib.request, "build_opener") as opener:
            core = Path(folder, "hermes-agent-sources", SHA)
            core.parent.mkdir()
            cached = core.with_suffix(".zip")
            cached.write_bytes(b"truncated")
            opener.return_value.open.return_value = Response(archive, len(archive))
            source.prepare(SHA, core, True)
            self.assertEqual(cached.read_bytes(), archive)

    def test_timeout_leaves_no_published_source_or_cache(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(source.time, "sleep"), \
                patch.object(source.urllib.request, "build_opener") as opener:
            opener.return_value.open.side_effect = TimeoutError()
            target = Path(folder, "hermes-agent-sources", SHA)
            with self.assertRaisesRegex(RuntimeError, "已尝试 3 次"):
                source.prepare(SHA, target, True)
            self.assertEqual(opener.return_value.open.call_count, 3)
            self.assertEqual(list(target.parent.iterdir()), [])

    def test_requires_a_pinned_commit_for_updates_and_preserves_offline_setup(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(source.urllib.request, "build_opener") as opener:
            with self.assertRaisesRegex(ValueError, "无效的 Hermes 官方提交"):
                source.prepare("main", Path(folder, "hermes-agent-sources/main"), True)
            Path(folder, f"hermes-{SHA}.zip").write_bytes(bundle_bytes())
            target = Path(folder, "hermes-desktop-sources", SHA)
            with patch.dict(source.os.environ, {"OXLYC_DEPENDENCY_DIR": folder}):
                source.prepare(SHA, target, False)
            self.assertTrue((target / "apps/desktop/package.json").is_file())
            opener.assert_not_called()

    def test_refuses_unofficial_redirect_and_oversize_response(self):
        with self.assertRaisesRegex(ValueError, "非官方地址"):
            source.OfficialRedirect().redirect_request(None, None, 302, "", {}, "https://example.org/source.zip")
        with tempfile.TemporaryDirectory() as folder, patch.object(source.urllib.request, "build_opener") as opener:
            opener.return_value.open.return_value = Response(b"", source.MAX_BYTES + 1)
            with self.assertRaisesRegex(ValueError, "超过大小限制"):
                source.prepare(SHA, Path(folder, "hermes-agent-sources", SHA), True)
            opener.return_value.open.assert_called_once()


if __name__ == "__main__":
    unittest.main()
