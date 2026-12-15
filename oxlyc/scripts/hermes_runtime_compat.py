"""Small, hash-guarded repairs for verified upstream release defects."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

RELEASE = "bf0203a794a07aac3ff764972ab9087baa4e4f4e"
ORIGINAL_SHA256 = "24006eee447b9e76d3d802e0c897c7f83a53b23004fbbe13cbd212752d7183a1"
PATCH_ID = "0.22.5-model-route-key-shadow"
RELATIVE_FILE = "gateway/session_mutation_model.py"
BEFORE = b"""        moved = tuple(k for k in ROUTE_BOUND_KEYS if k not in kept)
        frozen['model'] = {k: v for k, v in (frozen.get('model') or {}).items() if k not in moved}
        # The profile's inline key and its private-secret pointer are not copied into the receipt:
        # its secrets stay at the profile's own path, never re-committed under this session.
        frozen['model'].update({k: followed[k] for k in moved
                                if k in followed and k not in ('api_key', 'api', 'api_key_from')})"""
AFTER = BEFORE.replace(b"moved", b"route_keys")

CATALOG_SHA256 = "80dd5e199de1dc5cac7eab22bf3030d1ad659645fbf01c1ef9c106384451e832"
CATALOG_FILE = "hermes_cli/model_catalog.py"
CATALOG_EDITS = [
    (b"_catalog_swr_inflight: set[str] = set()",
     b"_catalog_swr_inflight: set[str] = set()\n_catalog_swr_retry_after: dict[str, float] = {}"),
    (b"        if inflight_key in _catalog_swr_inflight:",
     b"        if inflight_key in _catalog_swr_inflight or time.monotonic() < _catalog_swr_retry_after.get(inflight_key, 0):"),
    (b"    def _refresh() -> None:\n        try:",
     b"    def _refresh() -> None:\n        refreshed = False\n        try:"),
    (b"                _write_disk_cache(fetched)\n        except Exception:",
     b"                _write_disk_cache(fetched)\n                refreshed = True\n        except Exception:"),
    (b"                _catalog_swr_inflight.discard(inflight_key)",
     b"""                _catalog_swr_inflight.discard(inflight_key)
                if refreshed:
                    _catalog_swr_retry_after.pop(inflight_key, None)
                else:
                    _catalog_swr_retry_after[inflight_key] = time.monotonic() + 30.0"""),
    (b"    if not force_refresh and disk_data is not None:",
     b"""    if not force_refresh and disk_data is None:
        # Reuse the official SWR worker and in-repo provider fallbacks on a cold
        # cache too. Network failures must not hold a Desktop model picker open.
        _spawn_catalog_swr_refresh(cfg["url"])
        return {}

    if not force_refresh and disk_data is not None:"""),
    (b"            # Only a cold cache (no disk copy at all) still blocks.",
     b"            # Cold reads also use the same worker above; explicit refresh still waits."),
]

REGISTRY_SHA256 = "92bab26726beae0259989c75316167134b0f67a243a5faa4a29c5f6e4ac9f30d"
REGISTRY_FILE = "agent/models_dev.py"
REGISTRY_BEFORE = b"    # Stage 4: singleflight foreground fetch. Recheck state under the lock"
REGISTRY_AFTER = b"""        # Desktop also reaches this registry through provider labels and local
        # model fallbacks. Keep all those cold reads on the existing SWR worker.
        import os
        if os.environ.get("HERMES_DESKTOP") == "1":
            _start_background_refresh_models_dev()
            return _models_dev_cache
    # Stage 4: singleflight foreground fetch. Recheck state under the lock"""

TERMINAL_SHA256 = "35aa5b88d5252a1fceb8a1b13537069e75bd41d3a7e4af5ba02216b298275169"
TERMINAL_FILE = "tools/environments/local.py"
TERMINAL_EDITS = [
    (b"    global _HERMES_BIN_DIR, _HERMES_BIN_DIR_IS_PAYLOAD\n    if _HERMES_BIN_DIR is not _SENTINEL:",
     b"""    global _HERMES_BIN_DIR, _HERMES_BIN_DIR_IS_PAYLOAD
    # The desktop supervisor pins its worker. PATH may contain a different
    # installation, including one inserted by Windows startup or a shell snapshot.
    managed = os.environ.get("HERMES_BIN")
    if managed:
        if not os.path.isabs(managed) or not os.path.isfile(managed):
            raise RuntimeError("Managed Hermes executable is missing or not absolute")
        return os.path.dirname(managed)
    if _HERMES_BIN_DIR is not _SENTINEL:"""),
    (b"    if bin_dir and _HERMES_BIN_DIR_IS_PAYLOAD:",
     b"    if bin_dir and (_HERMES_BIN_DIR_IS_PAYLOAD or os.environ.get(\"HERMES_BIN\")):"),
    (b"        env[path_key] = _user_tools_first(env[path_key])",
     b"        env[path_key] = _prepend_hermes_bin_dir(_user_tools_first(env[path_key]))"),
]


# The Windows editable installer has already fetched these wheels with the
# upstream lock. Reuse them on the first real PM build, not at gateway boot.
# Do not copy editable source builds or redirect per-project mutable state.
WHEEL_RELEASES = {"2e0157dd930767521e3f9ed1a7f61a7b59a0576d", "750c82d8c6ea29fe0d431cd71d4baef86692eb64"}
WHEEL_FILE = "pm/packages.py"
WHEEL_HASH = "dba25eade78183841a07d70f1df3759fa75ec330afb2c4121046bbfc2d4aa524"
WHEEL_BEFORE = b"        candidate = generation / \"venv\""
WHEEL_AFTER = WHEEL_BEFORE + b"""
        # DOPI's editable runtime has a build cache, separate from PM's writable cache.
        if os.name == "nt" and project.parent.name == "hermes-agent-sources":
            try:
                cache = (project.parent.parent / "hermes-build-tools" / "uv-cache").resolve()
                wheels = Path("wheels-v7/pypi")
                dest = uv_cache_path()
                marker = dest / ".dopi-wheels"
                if (cache / wheels).is_dir() and _read_seed_marker(marker) != project.name:
                    for pointer in (cache / wheels).glob("*/*"):
                        relative = pointer.relative_to(cache)
                        if (dest / relative).exists() or not pointer.is_file():
                            continue
                        try:
                            bucket = _parse_archive_pointer(pointer, cache, cache)
                        except _UnresolvedPointerError:
                            continue
                        if not bucket:
                            continue
                        archive = Path("archive-v0") / bucket
                        _seed_tree(long_root(cache / archive), long_root(dest / archive), cache)
                        (dest / relative.parent).mkdir(parents=True, exist_ok=True)
                        for suffix in (".http", ".msgpack", ""):
                            item = pointer.with_name(pointer.name + suffix)
                            if item.is_file():
                                _copy_seed_file(item, dest / item.relative_to(cache))
                    _write_seed_marker(marker, project.name)
            except (OSError, UnicodeError) as error:
                LOG.warning("DOPI wheel cache unavailable, continuing with uv: %s", error)
"""


def _prepare(source: Path, release: str = RELEASE) -> list[tuple[Path, bytes, bytes, dict]]:
    """Validate every file before any write; unknown content never gets replaced."""
    digest = lambda value: hashlib.sha256(value).hexdigest()
    definitions = [
        (RELATIVE_FILE, ORIGINAL_SHA256, PATCH_ID, [(BEFORE, AFTER)]),
        (CATALOG_FILE, CATALOG_SHA256, "0.22.5-cold-catalog-swr", CATALOG_EDITS),
        (REGISTRY_FILE, REGISTRY_SHA256, "0.22.5-desktop-cold-models-dev-swr", [(REGISTRY_BEFORE, REGISTRY_AFTER)]),
        (TERMINAL_FILE, TERMINAL_SHA256, "0.22.5-managed-terminal-cli", TERMINAL_EDITS),
    ]
    if release in WHEEL_RELEASES:
        definitions = [(WHEEL_FILE, WHEEL_HASH, "windows-plugin-wheel-cache", [(WHEEL_BEFORE, WHEEL_AFTER)])]
    prepared = []
    for relative, expected, patch_id, edits in definitions:
        file = source / relative
        contents = file.read_bytes()
        if digest(contents) == expected:
            patched = contents
            for before, after in edits:
                if patched.count(before) != 1:
                    raise RuntimeError(f"Hermes {patch_id} has an unknown source layout")
                patched = patched.replace(before, after)
        else:
            original = contents
            for before, after in reversed(edits):
                if original.count(after) != 1:
                    raise RuntimeError(f"Hermes {patch_id} source hash mismatch; previous runtime retained")
                original = original.replace(after, before)
            if digest(original) != expected:
                raise RuntimeError(f"Hermes {patch_id} source hash mismatch; previous runtime retained")
            patched = contents
        prepared.append((file, contents, patched, {"id": patch_id, "file": relative,
                         "upstreamSha256": expected, "sha256": digest(patched)}))
    return prepared


def apply_source_compatibility(source: Path, *, check_only: bool = False) -> list[dict]:
    stamp_file = source / "install-stamp.json"
    stamp = json.loads(stamp_file.read_text(encoding="utf-8-sig")) if stamp_file.is_file() else {}
    release = stamp.get("commit")
    if release != RELEASE and not (isinstance(release, str) and release in WHEEL_RELEASES
                                   and stamp.get("source") == "oxlyc-release"
                                   and source.parent.name == "hermes-agent-sources"
                                   and source.name == release and (source / WHEEL_FILE).is_file()):
        return []
    prepared = _prepare(source, release)
    if check_only:
        if any(contents != patched for _, contents, patched, _ in prepared):
            raise RuntimeError("Hermes compatibility repairs are missing; prepare the runtime before launch")
        return [entry for _, _, _, entry in prepared]
    for file, contents, patched, _ in prepared:
        if patched != contents:
            temporary = file.with_suffix(".py.oxlyc-tmp")
            temporary.write_bytes(patched)
            temporary.replace(file)
    patches = [entry for _, _, _, entry in prepared]
    (source / ".oxlyc-compatibility.json").write_text(
        json.dumps({"upstreamCommit": release, "patches": patches}, indent=2) + "\n", encoding="utf-8")
    return patches


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    apply_source_compatibility(args.source, check_only=args.check)
