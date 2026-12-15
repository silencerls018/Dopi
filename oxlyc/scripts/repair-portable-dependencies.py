"""Rebase generated Windows dependency paths after moving a Dopi checkout."""
import _winapi
import ctypes
import json
import msvcrt
import os
import re
import struct
import sys
import time
from pathlib import Path
from tempfile import NamedTemporaryFile

# Open the junction itself, so repairing it never modifies either target directory.
def retarget(link, target):
    old = Path(os.readlink(link).removeprefix("\\\\?\\"))
    if old == target:
        return 0
    substitute = ("\\??\\" + str(target)).encode("utf-16-le")
    display = str(target).encode("utf-16-le")
    paths = substitute + b"\0\0" + display + b"\0\0"
    record = struct.pack("<I6H", 0xA0000003, len(paths) + 8, 0, 0,
                         len(substitute), len(substitute) + 2, len(display)) + paths
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateFileW.restype = ctypes.c_void_p
    handle = kernel.CreateFileW(str(link), 0x40000000, 7, None, 3, 0x02200000, None)
    if handle == ctypes.c_void_p(-1).value:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        count = ctypes.c_ulong()
        ok = kernel.DeviceIoControl(ctypes.c_void_p(handle), 0x900A4, record, len(record),
                                    None, 0, ctypes.byref(count), None)
        if not ok:
            raise ctypes.WinError(ctypes.get_last_error())
    finally:
        kernel.CloseHandle(ctypes.c_void_p(handle))
    return 1


def replace_file(path, data):
    with NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        tmp = Path(stream.name)
        stream.write(data)
    try:
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def read_optional_json(path):
    try:
        return json.loads(path.read_bytes())
    except (FileNotFoundError, ValueError):
        return None


# Only replace absolute virtual-store prefixes in pnpm's generated NODE_PATH lines.
win_store = re.compile(rb'[A-Z]:\\[^";\r\n]*?\\node_modules\\\.pnpm(?=\\|[;"])', re.I)
wsl_store = re.compile(rb'/mnt/[a-z]/[^":;\r\n]*?/node_modules/\.pnpm(?=/|[:"])', re.I)


def repair_shim(file, modules):
    data = file.read_bytes()
    if b'NODE_PATH' not in data and b'$new_node_path' not in data:
        return 0
    relative = os.path.relpath(modules / '.pnpm', file.parent).encode('utf-8')
    prefix = b'%~dp0' + relative if file.suffix.lower() == '.cmd' else b'$basedir\\' + relative
    posix = b'$basedir/' + relative.replace(b'\\', b'/')
    lines = data.splitlines(keepends=True)
    for i, line in enumerate(lines):
        if b'NODE_PATH=' in line or b'$new_node_path=' in line:
            lines[i] = wsl_store.sub(lambda _: posix, win_store.sub(lambda _: prefix, line))
    updated = b''.join(lines)
    if updated == data:
        return 0
    replace_file(file, updated)
    return 1


def repair_metadata(modules, store):
    path = modules / '.modules.yaml'
    if not path.is_file():
        return 0
    text = path.read_bytes().decode('utf-8')
    if text.lstrip().startswith('{'):
        info = json.loads(text)
        updated = {**info, 'virtualStoreDir': '.pnpm', 'storeDir': str(store / Path(info['storeDir']).name)}
        if updated == info:
            return 0
        result = json.dumps(updated, indent=2, ensure_ascii=False) + '\n'
    else:
        result = re.sub(r'^virtualStoreDir:[^\r\n]+', 'virtualStoreDir: .pnpm', text, flags=re.M)
        result = re.sub(r'^storeDir:\s*([^\r\n]+)', lambda m: 'storeDir: ' + json.dumps(
            str(store / Path(m[1].strip("'\"").replace('\\\\', '\\')).name), ensure_ascii=False), result, flags=re.M)
    if result == text:
        return 0
    replace_file(path, result.encode('utf-8'))
    return 1


def repair_workspace_state(modules, project):
    changed = 0
    for path in modules.glob('.pnpm-workspace-state*.json'):
        state = json.loads(path.read_bytes())
        projects = state.get('projects', {})
        if not projects or not all(Path(key).is_absolute() for key in projects):
            continue
        base = Path(os.path.commonpath(list(projects)))
        if base not in map(Path, projects):
            continue
        mapped = {str(project / Path(key).relative_to(base)): spec for key, spec in projects.items()}
        if mapped != projects:
            state['projects'] = mapped
            replace_file(path, (json.dumps(state, ensure_ascii=False, indent=2) + '\n').encode())
            changed += 1
    return changed


def checkout_graph(source, checkout, modules):
    """Visit real directories only. An old junction may still point at a live checkout."""
    stack = [source]
    while stack:
        directory = stack.pop()
        with os.scandir(directory) as entries:
            for entry in entries:
                path = Path(entry.path)
                if entry.is_junction():
                    if not path.is_relative_to(modules) and 'node_modules' not in path.relative_to(source).parts:
                        continue
                    target = Path(os.readlink(path).removeprefix("\\\\?\\"))
                    if target.is_relative_to(checkout):
                        continue
                    # Resolve only pnpm's own links to its project-local virtual store.
                    parts = target.parts
                    for i in range(len(parts)-1):
                        if tuple(x.lower() for x in parts[i:i+2]) == ('node_modules', '.pnpm'):
                            local = modules.joinpath(*parts[i+1:])
                            # Optional platform-specific links can intentionally dangle.
                            if local.resolve().is_relative_to(checkout):
                                yield 'link', path, local
                            break
                    else:
                        # Workspace package links can target a sibling such as apps/shared.
                        if source != modules and source.name in parts:
                            position = parts.index(source.name)
                            if position and parts[position - 1].lower() == 'hermes-desktop-sources':
                                local = source.joinpath(*parts[position + 1:])
                                if local.resolve().is_relative_to(source) and local.is_dir():
                                    yield 'link', path, local
                elif entry.is_symlink():
                    continue
                elif entry.is_dir(follow_symlinks=False):
                    if entry.name not in {'.git', '.cache', '.vite', '.vite-temp', '__pycache__'}:
                        stack.append(path)
                elif directory.name == '.bin' and 'node_modules' in path.parts and path.suffix.lower() in {'', '.cmd', '.ps1'}:
                    yield 'shim', path, modules


def run(root, kit):
    runtime = root / '.runtime'
    store = Path(os.environ.get('npm_config_store_dir', runtime / 'cache/pnpm-store')).resolve()
    if not store.is_relative_to(root):
        store = runtime / 'cache/pnpm-store'
    modules = root / 'oxlyc/node_modules'
    candidates = [(modules, modules)]
    for config in (root / 'oxlyc/hermes-runtime.json', runtime / 'hermes-deployment.json'):
        selection = read_optional_json(config)
        sha = selection.get('sha') if isinstance(selection, dict) else None
        if isinstance(sha, str) and re.fullmatch(r'[0-9a-fA-F]{40}', sha):
            desktop = runtime / 'hermes-desktop-sources' / sha
            candidates.append((desktop, desktop / 'node_modules'))
    graphs = []
    for src, mods in dict.fromkeys(candidates):
        try:
            if not src.is_junction() and not src.is_symlink() and mods.resolve().is_relative_to(root) and (mods / '.modules.yaml').is_file():
                graphs.append((src, mods))
        except PermissionError:
            # A protected, inactive desktop checkout may be replaced by the launcher.
            if src == modules:
                raise
    receipt = runtime / 'portable-dependency-paths.json'
    def state():
        return [4, str(root), str(kit), str(store), (kit / 'manifest.json').stat().st_mtime_ns,
                *[[str(m), (m / '.modules.yaml').stat().st_mtime_ns] for _, m in graphs]]
    if read_optional_json(receipt) == state():
        return
    manifest = json.loads((kit / 'manifest.json').read_bytes())
    links = shims = metadata = 0
    for spec in manifest['links']:
        link, target = kit / spec['path'], kit / spec['target']
        if not link.parent.resolve().is_relative_to(kit) or not target.resolve().is_relative_to(kit):
            raise ValueError(f'Unexpected devkit link: {link}')
        if link.is_junction():
            links += retarget(link, target)
        elif not os.path.lexists(link):
            if not target.is_dir():
                raise FileNotFoundError(target)
            link.parent.mkdir(parents=True, exist_ok=True)
            _winapi.CreateJunction(str(target), str(link))
            links += 1
    for key in manifest['files']:
        if '/.bin/' not in key or not key.startswith(('app-modules/', 'desktop/')):
            continue
        path = kit / key
        if path.suffix.lower() in {'', '.cmd', '.ps1'} and path.resolve().is_relative_to(kit) and path.is_file():
            shims += repair_shim(path, kit / ('app-modules' if key.startswith('app-modules/') else 'desktop/node_modules'))
    for src, mods in graphs:
        for kind, path, target in checkout_graph(src, root, mods):
            if kind == 'link':
                links += retarget(path, target)
            else:
                shims += repair_shim(path, target)
    for mods in [kit / 'app-modules', kit / 'desktop/node_modules', *(m for _, m in graphs)]:
        metadata += repair_metadata(mods, store)
        project = root / 'oxlyc' if mods in (modules, kit / 'app-modules') else mods.parent
        metadata += repair_workspace_state(mods, project)
    replace_file(receipt, json.dumps(state()).encode('utf-8'))
    print(f'[Dopi] Prepared local dependency paths ({links} links, {shims} shims, {metadata} pnpm manifests).')


if __name__ == '__main__':
    root, kit = (Path(arg).resolve() for arg in sys.argv[1:])
    if kit.parent != root / '.runtime':
        raise ValueError('Invalid devkit location')
    with (root / '.runtime/portable-dependency-paths.lock').open('a+b') as lock:
        while True:
            try:
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                break
            except PermissionError:
                time.sleep(.2)
        run(root, kit)
