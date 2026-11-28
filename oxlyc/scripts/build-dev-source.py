"""Source-only ZIP with public release defaults; dependencies are a separate asset."""
import json, subprocess, sys, zipfile
from pathlib import Path
root, output = map(lambda p: Path(p).resolve(), sys.argv[1:3])
tracked = subprocess.check_output(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], cwd=root).decode().split('\0')
entries = {'README.md','启动-DOPI.cmd','启动-DOPI.ps1','更新-DOPI.ps1','run-oxlyc.ps1','resolve-oxlyc-node.ps1','prepare-dev-tools.ps1','install-devkit.ps1','devkit-release.json','.gitignore'}
with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED, compresslevel=3) as archive:
    for name in sorted(set(tracked)):
        if not name or not (name.startswith('oxlyc/') or name in entries): continue
        parts = Path(name).parts
        if any(p in ('.secrets','.env','.runtime','node_modules','.generated','dist','dist-electron') for p in parts): continue
        if name.startswith('oxlyc/resources/prompt-library/'): continue
        file = root / name
        if file.is_file(): archive.write(file, name)
    archive.writestr('oxlyc/resources/prompt-library/prompts.json', json.dumps({'schema':'oxlyc-prompt-bundle/v2','prompts':[]}))
    archive.writestr('dependencies/README.txt', 'Double-click the launcher in the parent directory. It reuses compatible installed dependencies or a local archive first, and automatically downloads, verifies and installs any missing kit. No manual extraction or file placement is required.\n')
print(output.stat().st_size)
