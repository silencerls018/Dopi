"""Build an allowlisted, relocatable Windows development dependency archive."""
import hashlib, json, os, re, sys, zipfile, subprocess
from pathlib import Path

root, output = map(lambda p: Path(p).resolve(), sys.argv[1:3])
pin = json.loads((root / 'oxlyc/hermes-runtime.json').read_text())
sha = pin['sha']
pm = root / '.runtime/hermes-build-tools/pm/12.15.0/tools'
base_python = Path(os.environ['APPDATA']) / 'uv/python/cpython-3.14-windows-x86_64-none'
sources = [
    (root / 'oxlyc/node_modules', 'app-modules'),
    (root / f'.runtime/hermes-desktop-sources/{sha}', 'desktop'),
    (root / f'.runtime/hermes-agent-sources/{sha}', 'hermes-agent'),
    (base_python, 'python'),
    (root / f'.runtime/{pin["venvDirectory"]}/Lib/site-packages', 'python/Lib/site-packages'),
    (pm, 'pm-tools'),
    (root / '.runtime/hermes-build-tools/node_modules', 'build-npm'),
    (Path(os.environ['LOCALAPPDATA']) / 'node/corepack/v1/pnpm/10.8.1', 'pnpm'),
]
links, files, excluded = [], {}, []
denied = {'.git', '.runtime', '.hermes', '.secrets', '__pycache__', '.pytest_cache', '.cache', '.vite', '.vite-temp'}
def skip(parts):
    return any(p in denied or p.startswith('.vite-') or p.startswith('__editable__') or p == 'direct_url.json' or p.endswith('.pyc') or (p.startswith('.env') and not any(t in p for t in ('example','sample','template'))) for p in parts)

output.parent.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(output, 'a' if '--resume' in sys.argv else 'w', zipfile.ZIP_DEFLATED, compresslevel=3, allowZip64=True) as archive:
    existing = set(archive.namelist())
    def add(name, data):
        if name in files: return
        if name not in existing: archive.writestr(name, data)
        files[name] = {'size': len(data), 'sha256': hashlib.sha256(data).hexdigest()}
    for source, prefix in sources:
        if not source.is_dir(): raise RuntimeError(f'Missing input: {source}')
        print(f'Packing {prefix}', flush=True)
        for current, dirs, names in os.walk(source, followlinks=False):
            rel = Path(current).relative_to(source)
            for name in list(dirs):
                path = Path(current) / name
                parts = (*rel.parts, name)
                # Use the dedicated frozen venv packages, never base interpreter user packages.
                if skip(parts) or (prefix == 'python' and parts == ('Lib', 'site-packages')):
                    dirs.remove(name); continue
                if path.is_junction() or path.is_symlink():
                    target = path.resolve()
                    mapped = None
                    for src, dest in sources:
                        if target.is_relative_to(src.resolve()):
                            mapped = dest + '/' + target.relative_to(src.resolve()).as_posix(); break
                    if mapped is None: raise RuntimeError(f'External link: {path} -> {target}')
                    links.append({'path': prefix + '/' + '/'.join(parts), 'target': mapped})
                    dirs.remove(name)
            for name in names:
                if skip((*rel.parts, name)): continue
                path = Path(current) / name
                if path.is_symlink(): raise RuntimeError(f'Unexpected file symlink: {path}')
                add(prefix + '/' + (rel / name).as_posix(), path.read_bytes())
    add('python/Lib/site-packages/dopi-hermes.pth', b'../../../hermes-agent\n')
    for name, value in [('.oxlyc-hermes-runtime-update.json', {'sha':sha, 'version':pin['version']}),
                        ('.oxlyc-hermes-runtime-ready.json', {'sha':sha, 'pythonVersion':'3.14'})]:
        add('python/' + name, json.dumps(value).encode())
    manifest = {'schema':1, 'platform':'win32', 'arch':'x64', 'hermes':pin, 'node':'26.12.1', 'pnpm':'10.8.1',
                'lockSha256':hashlib.sha256((root/'oxlyc/pnpm-lock.yaml').read_bytes()).hexdigest(),
                'packageSha256':hashlib.sha256((root/'oxlyc/package.json').read_bytes()).hexdigest(),
                'links':links, 'files':files}
    archive.writestr('manifest.json', json.dumps(manifest, separators=(',', ':')))
digest = hashlib.file_digest(output.open('rb'), 'sha256').hexdigest()
receipt = {'schema':1, 'file':output.name, 'sha256':digest, 'size':output.stat().st_size,
           'fileCount':len(files), 'linkCount':len(links), 'unpackedSize':sum(f['size'] for f in files.values()),
           'lockSha256':manifest['lockSha256'], 'packageSha256':manifest['packageSha256'], 'hermesSha':sha}
for key, name in [('lockNormalizedSha256', 'pnpm-lock.yaml'), ('packageNormalizedSha256','package.json')]:
    receipt[key] = hashlib.sha256((root/'oxlyc'/name).read_bytes().replace(b'\r\n',b'\n')).hexdigest()
receipt['dependencyManifestSha256'] = subprocess.check_output(['node', str(root/'oxlyc/scripts/development-dependencies.mjs'), '--manifest', str(root/'oxlyc')], text=True).strip()
output.with_suffix('.json').write_text(json.dumps(receipt, indent=2))
print(json.dumps(receipt), flush=True)
