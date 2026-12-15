import json
import os
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path


BUILDER = Path(__file__).with_name("build-dev-source.py")


class SourceArchiveTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "repo"
        self.root.mkdir()
        self.output = Path(self.temp.name) / "source.zip"
        subprocess.run(["git", "init", "-q"], cwd=self.root, check=True)

    def file(self, name, data, tracked=True):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(data, encoding="utf-8")
        if tracked:
            subprocess.run(["git", "add", "-f", "--", name], cwd=self.root, check=True)
        return path

    def build(self, check=True):
        return subprocess.run([sys.executable, BUILDER, self.root, self.output],
                              capture_output=True, check=check)

    def test_archive_uses_reviewed_worktree_paths_and_public_prompt_seed(self):
        self.file("repair-deps.bat", "launcher")
        source = self.file("oxlyc/src/已选.ts", "staged")
        source.write_text("working tree", encoding="utf-8")
        self.file("oxlyc/src/local-notes.ts", "unreviewed", tracked=False)
        self.file("oxlyc/oxlyc Projects/sample/private.txt", "project")
        self.file("oxlyc/oxlyc Canvas Projects/sample/private.txt", "canvas project")
        self.file("oxlyc/resources/prompt-library/prompts.json", '{"prompts":["private"]}')
        self.file("oxlyc/resources/prompt-library/sync-target.json", "private target")
        self.file("oxlyc/.env.local", "private config")
        self.file("oxlyc/node_modules/private/file", "installed dependency")
        depth = "oxlyc/resources/depth-video-tool/v1/"
        asset = "node_modules/encoder/dist/index.js"
        self.file(depth + asset, "fixed runtime")
        self.file(depth + "node_modules/encoder/log.txt", "local")
        self.file(depth + "manifest.json", json.dumps({"files": [{"path": asset}]}))
        self.assertIn(b"Excluded 1 untracked", self.build().stderr)
        with zipfile.ZipFile(self.output) as archive:
            self.assertEqual(set(archive.namelist()), {
                "repair-deps.bat", "oxlyc/src/已选.ts", depth + "manifest.json", depth + asset,
                "oxlyc/resources/prompt-library/prompts.json", "dependencies/README.txt",
            })
            self.assertEqual(archive.read("oxlyc/src/已选.ts"), b"working tree")
            self.assertEqual(json.loads(archive.read("oxlyc/resources/prompt-library/prompts.json")),
                             {"schema": "oxlyc-prompt-bundle/v2", "prompts": []})

    def test_output_preserves_existing_files_and_can_refresh_a_source_archive(self):
        self.build()
        self.file("oxlyc/src/source.ts", "next build")
        self.build()
        with zipfile.ZipFile(self.output) as archive:
            self.assertEqual(archive.read("oxlyc/src/source.ts"), b"next build")

        for name in ("oxlyc/.env", "oxlyc/notes.zip", "oxlyc/oxlyc Canvas Projects/file.zip"):
            with self.subTest(name=name):
                self.output = self.file(name, "private data", tracked=False)
                if name.endswith("file.zip"):
                    with zipfile.ZipFile(self.output, "w") as archive:
                        archive.writestr("project.json", "private data")
                original = self.output.read_bytes()
                self.assertNotEqual(self.build(check=False).returncode, 0)
                self.assertEqual(self.output.read_bytes(), original)

    def test_link_cannot_import_local_contents_or_replace_previous_zip(self):
        source = self.file("oxlyc/src/source.ts", "source")
        self.build()
        previous = self.output.read_bytes()
        source.unlink()
        source.parent.rmdir()
        external = Path(self.temp.name) / "private"
        external.mkdir()
        (external / source.name).write_text("must stay private")
        if os.name == "nt":
            import _winapi
            _winapi.CreateJunction(str(external), str(source.parent))
        else:
            source.parent.symlink_to(external, target_is_directory=True)
        self.assertNotEqual(self.build(check=False).returncode, 0)
        self.assertEqual(self.output.read_bytes(), previous)


if __name__ == "__main__":
    unittest.main()
