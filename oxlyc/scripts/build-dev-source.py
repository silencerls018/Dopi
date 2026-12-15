"""Package working-tree source selected by Git. Stage reviewed new files before building."""

import json
import os
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path, PurePosixPath


ROOT_FILES = {
    "README.md", "启动-Dopi.cmd", "启动-Dopi.ps1", "更新-Dopi.ps1", "run-oxlyc.ps1",
    "resolve-oxlyc-node.ps1", "prepare-dev-tools.ps1", "install-devkit.ps1",
    "repair-deps.bat", "devkit-release.json", ".gitignore",
}
LOCAL_NAMES = {
    ".secrets", ".runtime", ".codex", ".hermes", ".workbuddy", ".codebuddy", ".qoder",
    ".generated", ".tmp", ".artifacts", ".oxlyc", "oxlyc projects", "oxlyc canvas projects",
    "project-data",
    "hermes-home", "cookies", "local state", "credentials.json", "auth.json",
    "license-device.json", "prompt-library-backups", "prompt-library-git-cache",
}
BUILD_NAMES = {"node_modules", "dist", "dist-electron", "release"}
DEPTH_TOOL = "oxlyc/resources/depth-video-tool/v1/"
PROMPT_LIBRARY = "oxlyc/resources/prompt-library/"
DEPENDENCY_NOTE = (
    "Double-click the launcher in the parent directory. It reuses compatible installed "
    "dependencies or a local archive first, and automatically downloads, verifies and "
    "installs any missing kit. No manual extraction or file placement is required.\n"
)


def source_entries(root):
    tracked = subprocess.check_output(["git", "ls-files", "--cached", "-z"], cwd=root)
    names = sorted(set(os.fsdecode(tracked).split("\0")) - {""})
    depth_assets = set()
    manifest_name = DEPTH_TOOL + "manifest.json"
    manifest = root / manifest_name
    if manifest_name in names and manifest.is_file() and manifest.resolve() == manifest:
        depth_assets = {
            DEPTH_TOOL + item["path"]
            for item in json.loads(manifest.read_text(encoding="utf-8"))["files"]
        }

    for name in names:
        if name not in ROOT_FILES and not name.startswith("oxlyc/"):
            continue
        path = PurePosixPath(name.lower())
        if name.lower().startswith(PROMPT_LIBRARY) or LOCAL_NAMES.intersection(path.parts):
            continue
        if any(part.startswith(".hermes-update-") for part in path.parts):
            continue
        if path.name == ".env" or path.name.startswith(".env.") or path.suffix in {
            ".db", ".sqlite", ".sqlite3", ".log", ".key", ".pfx", ".p12",
        }:
            continue
        if BUILD_NAMES.intersection(path.parts) and name not in depth_assets:
            continue
        file = root / name
        if file.is_file():
            if file.resolve() != file:
                raise ValueError(f"Source path contains a filesystem link: {name}")
            yield file, name


def build(root, output):
    if output.suffix.lower() != ".zip" or output.is_symlink():
        raise ValueError("Choose a ZIP output file")
    untracked = subprocess.check_output([
        "git", "ls-files", "--others", "--exclude-standard", "-z", "--", "oxlyc/",
    ], cwd=root)
    if untracked:
        count = untracked.count(b"\0")
        print(f"Excluded {count} untracked files under oxlyc/. "
              "Use git add -N -- <path> to select reviewed new source files.", file=sys.stderr)
    # Replace the previous archive only after every selected file was checked and written.
    with tempfile.TemporaryDirectory(dir=output.parent) as temporary:
        staged = Path(temporary) / "source.zip"
        with zipfile.ZipFile(staged, "w", zipfile.ZIP_DEFLATED, compresslevel=3) as archive:
            for file, name in source_entries(root):
                if file == output:
                    raise ValueError("The output path is a source file")
                archive.write(file, name)
            archive.writestr(PROMPT_LIBRARY + "prompts.json", json.dumps({
                "schema": "oxlyc-prompt-bundle/v2", "prompts": [],
            }))
            archive.writestr("dependencies/README.txt", DEPENDENCY_NOTE)
        if output.exists():
            # An excluded project, credential, or untracked file may occupy the requested path.
            with zipfile.ZipFile(output) as previous:
                note = previous.getinfo("dependencies/README.txt")
                if (note.file_size != len(DEPENDENCY_NOTE) or
                        previous.read(note) != DEPENDENCY_NOTE.encode() or
                        PROMPT_LIBRARY + "prompts.json" not in previous.namelist()):
                    raise ValueError("The existing output is not a Dopi development source archive")
        staged.replace(output)


if __name__ == "__main__":
    root = Path(sys.argv[1]).resolve()
    target = Path(sys.argv[2])
    output = target.parent.resolve() / target.name
    build(root, output)
    print(output.stat().st_size)
