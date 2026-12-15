"""Bounded source extraction for an application-owned, isolated Hermes build."""
from __future__ import annotations

import ast
import json
import os
from pathlib import Path
import re
import site
import stat
import subprocess
import sys
import unicodedata
import zipfile


def managed_windows_launcher_source(source: str) -> str:
    """Respect the upstream sealed/external ownership contract on Windows too.

    0.22.6 dispatches Windows before the existing ownership guards. Its boot
    repair then writes new launchers inside the receipt-sealed source tree.
    Keep the POSIX/config/macOS ordering intact; only gate that Windows dispatch.
    """
    tree = ast.parse(source)
    functions = [node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'expose_cli']
    if len(functions) != 1:
        raise RuntimeError('Official launcher ownership contract changed')
    function = functions[0]
    original = ast.get_source_segment(source, function)
    anchor = '    if _is_windows():\n'
    guarded = anchor + (
        '        # DOPI-managed payloads own their immutable prebuilt launchers.\n'
        '        from hermes_cli.steward import read_install_stamp\n'
        '\n'
        '        if _is_bundled_payload(root):\n'
        '            return {"ok": True, "skipped": "bundle-owns-launchers"}\n'
        '        if read_install_stamp(root).get("updateMechanism") == "external":\n'
        '            return {"ok": True, "skipped": "externally-owned"}\n'
    )
    if guarded in original:
        return source
    # These are existing upstream semantics, not a new unconditional bypass.
    required = [
        '    root = Path(project_root or install_root()).resolve()\n',
        '        return _expose_windows_user_bin(root, create=create)',
        '    if _is_bundled_payload(root):\n',
        '            return _symlink_sealed_launchers(root.parent / "bin")',
        '    if read_install_stamp(root).get("updateMechanism") == "external":\n',
    ]
    if original.count(anchor) != 1 or any(part not in original for part in required):
        raise RuntimeError('Official launcher ownership contract changed')
    adapted = original.replace(anchor, guarded, 1)
    # Replace exactly the parsed top-level function, leaving other platform and
    # user-install behavior byte-for-byte unchanged.
    start = sum(len(line) for line in source.splitlines(keepends=True)[:function.lineno - 1])
    return source[:start] + adapted + source[start + len(original):]


def protect_managed_launchers(source_root: Path) -> None:
    target = source_root / 'hermes_cli' / '_launchers.py'
    original = target.read_text(encoding='utf-8')
    adapted = managed_windows_launcher_source(original)
    if adapted != original:
        target.write_text(adapted, encoding='utf-8', newline='\n')


def extract(archive: Path, destination: Path, commit: str) -> None:
    if not re.fullmatch(r"[a-f0-9]{40}", commit) or destination.exists():
        raise RuntimeError("Invalid official source destination")
    root = f"hermes-agent-{commit}"
    destination.mkdir()
    seen: dict[str, tuple[str, bool]] = {}
    count, total = 0, 0
    with zipfile.ZipFile(archive) as bundle:
        for member in bundle.infolist():
            count += 1
            if count > 150_000:
                raise RuntimeError("Official source member count limit")
            # ZipInfo normalizes backslashes and truncates NULs on Windows.
            # Validate the original archive spelling before those aliases.
            parts = tuple(member.orig_filename.rstrip('/').split('/'))
            if not parts or parts[0] != root:
                raise RuntimeError("Unexpected official source archive root")
            if len(parts) == 1:
                continue
            if parts[1].lower() in ("contributors", "website"):
                continue
            relative = parts[1:]
            if any(not p or p in (".", "..") or len(p) > 255 or p[-1:] in (".", " ")
                   or re.search(r'[\\:\x00-\x1f\x7f<>"|?*]', p)
                   or re.match(r"^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)", p, re.I)
                   for p in relative):
                raise RuntimeError("Unsafe official source archive path")
            kind = (member.external_attr >> 16) & 0o170000
            if kind not in (0, stat.S_IFREG, stat.S_IFDIR):
                raise RuntimeError("Unsupported official source archive link/member")
            is_directory = member.is_dir()
            for index in range(1, len(relative) + 1):
                name = "/".join(relative[:index])
                directory = index < len(relative) or is_directory
                folded = unicodedata.normalize('NFC', name).casefold()
                previous = seen.get(folded)
                if previous and previous != (name, directory):
                    raise RuntimeError("Ambiguous official source archive path")
                if index == len(relative) and previous and not directory:
                    raise RuntimeError("Duplicate official source archive member")
                seen[folded] = (name, directory)
            total += member.file_size
            if member.file_size > 256 * 1024**2 or total > 2 * 1024**3:
                raise RuntimeError("Official source expanded size limit")
            target = destination.joinpath(*relative)
            if is_directory:
                target.mkdir(parents=True, exist_ok=True)
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            written = 0
            with bundle.open(member) as source, target.open("xb") as output:
                while chunk := source.read(1024 * 1024):
                    written += len(chunk)
                    if written > member.file_size:
                        raise RuntimeError("Official source member size mismatch")
                    output.write(chunk)
            if written != member.file_size:
                raise RuntimeError("Truncated official source member")


def prepare_pnpm(source: Path, site_packages: Path, store: Path, output: Path, *, distribution: bool = False) -> None:
    """Use the candidate's official PM pin, downloader and verified tool receipts."""
    # The development kit links its frozen tools here. Verify them read-only;
    # acquire a changed lock into a separate store, never through the link.
    linked_store = store.is_symlink() or (os.name == 'nt' and store.is_junction())
    private_store = store.parent / 'candidate-tools'
    source, store = source.resolve(), store.resolve()
    os.environ['HERMES_RUNTIME_DIR'] = str(store)
    site.addsitedir(str(site_packages.resolve()))
    sys.path.insert(0, str(source))
    from pm.build_operations import prepare_tools, verified_tools
    from pm.store import current_target

    # This is a build-owned store, even when its copied base has a sealed
    # manifest. Live ensure() intentionally redirects writes away from sealed
    # stores; using it here loses the required pnpm core when scratch is removed.
    target = current_target()
    # The installed distribution also owns Git and npm. 0.23.3 updates both
    # pins independently of pnpm; bring the copied tools up to its lock.
    names = ['pnpm', 'git', 'npm'] if distribution else ['pnpm']
    if linked_store:
        try:
            selection = verified_tools(names, source_store=store, target=target)
        except (OSError, RuntimeError, ValueError):
            store = private_store.resolve()
            os.environ['HERMES_RUNTIME_DIR'] = str(store)
            linked_store = False
    if not linked_store:
        prepare_tools(names, out=store, target=target)
        selection = verified_tools(names, source_store=store, target=target)
    pnpm, node = selection.entries.get('pnpm'), selection.entries.get('node')
    if not pnpm or not pnpm.binary or not node or not node.binary:
        raise RuntimeError('Official PM did not prepare the pnpm toolchain')
    for tool in (pnpm, node):
        if not tool.binary.is_file() or not tool.binary.resolve().is_relative_to(store):
            raise RuntimeError('Official PM tool is outside the build-owned store')
    output.write_text(json.dumps({'pnpm': str(pnpm.binary), 'version': pnpm.version,
                                  'node': str(node.binary), 'nodeVersion': node.version}), encoding='utf-8')


def record_venv(source: Path, venv: Path, site_packages: Path, store: Path, uv: Path, python: Path) -> None:
    """Publish official state only after validating the actual frozen selection."""
    source, venv, store = source.resolve(), venv.resolve(), store.resolve()
    os.environ['HERMES_RUNTIME_DIR'] = str(store)
    site.addsitedir(str(site_packages.resolve()))
    sys.path.insert(0, str(source))
    from pm.environment import PythonEnvironment
    from pm.lock import Facts
    from pm.packages import Venv

    extras = ['mcp', 'messaging']
    package = Venv(source)
    stamp = package.expected_stamp(extras, plugin_dirs=[])
    env = {**os.environ, 'UV_PROJECT_ENVIRONMENT': str(venv)}
    # Unlike checking only installed versions, --check rejects missing extras
    # and a selection that differs from this exact lock without changing it.
    subprocess.run([str(uv), 'sync', '--check', '--frozen', '--no-default-groups',
                    '--extra', 'mcp', '--extra', 'messaging', '--python', str(python),
                    '--project', str(source)], cwd=source, env=env, check=True, timeout=120)
    environment = PythonEnvironment(uv=uv, python=python, destination=venv,
                                    cache=Path(env['UV_CACHE_DIR']), env=env)
    # Reuse upstream's override-aware dependency check; unknown failures reject.
    environment.check(source / 'uv.lock')
    if package.expected_stamp(extras, plugin_dirs=[]) != stamp:
        raise RuntimeError('Official dependency inputs changed during verification')
    Facts(store / 'facts.json', strict=True).record_state('venv', stamp, extras)


def check_runtime(source: Path, store: Path) -> None:
    """Read through the candidate's own bootstrap; never admit an empty home."""
    from pm import paths
    from pm.install import drift

    source, store = source.resolve(), store.resolve()
    facts = store / 'facts.json'
    if (not sys.dont_write_bytecode or os.environ.get('HERMES_DISABLE_LAZY_INSTALLS') != '1'
            or paths.repo_root().resolve() != source or paths.store_root().resolve() != store
            or paths.facts_path().resolve() != facts or not facts.is_file()):
        raise RuntimeError('Official runtime health check selected an unexpected environment')
    before = facts.read_bytes()
    problems = drift()
    if facts.read_bytes() != before:
        raise RuntimeError('Official runtime health check changed dependency facts')
    if problems:
        raise RuntimeError('Official runtime dependency drift: ' + json.dumps(problems, sort_keys=True))


if __name__ == "__main__":
    if len(sys.argv) == 5 and sys.argv[1] == "extract":
        extract(Path(sys.argv[2]), Path(sys.argv[3]), sys.argv[4])
        protect_managed_launchers(Path(sys.argv[3]))
    elif len(sys.argv) == 6 and sys.argv[1] in ('prepare-pnpm', 'prepare-distribution-pnpm'):
        prepare_pnpm(*(Path(value) for value in sys.argv[2:]), distribution=sys.argv[1] == 'prepare-distribution-pnpm')
    elif len(sys.argv) == 8 and sys.argv[1] == 'record-venv':
        record_venv(*(Path(value) for value in sys.argv[2:]))
    elif len(sys.argv) == 4 and sys.argv[1] == 'check-runtime':
        check_runtime(*(Path(value) for value in sys.argv[2:]))
    else:
        raise SystemExit("Expected extract, prepare-pnpm, record-venv or check-runtime with its explicit candidate paths")
