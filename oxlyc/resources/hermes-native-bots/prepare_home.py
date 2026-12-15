"""Provision native Bot Chats; migrate only this project's history, read-only at source.

Uses Hermes' native history export/import, preserving IDs, compression ancestry and
archived messages. No messaging, dispatch, model calls or native code patches.
"""
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path
from contextlib import closing, contextmanager

try:
    from persistence_assembly import open_persistence, profile_scope
except ModuleNotFoundError as error:
    if error.name != "persistence_assembly":
        raise
    from hermes_state import SessionDB
    from hermes_state_ids import new_session_id  # Hermes 0.23.1
    open_persistence = None
else:
    from hermes_cli.session_export import to_legacy_export_dict
    from persistence.conversation.sessions import NewSession, SessionWindow
    from session_rules.session_ids import new_session_id


class ProjectHistory:
    """Use the profile-scoped storage API with DOPI's existing backup format."""

    def __init__(self, database):
        self.store = open_persistence(profile_scope(home=database.parent))

    def search_sessions(self, limit):
        rows = self.store.sessions.search_sessions(window=SessionWindow(limit=limit))
        return [row.session.as_session_row() for row in rows]

    def export_session(self, session_id, *, include_inactive):
        record = self.store.maintenance.export_session(session_id, include_inactive=include_inactive)
        return to_legacy_export_dict(record)

    def import_sessions(self, sessions):
        result = self.store.maintenance.import_sessions(sessions)
        return {"ok": result.ok, "imported": result.imported}

    def create_session(self, session_id, *, source, cwd):
        return self.store.sessions.create(NewSession(session_id=session_id, source=source, cwd=cwd))

    def set_session_title(self, session_id, title):
        return self.store.sessions.set_title(session_id, title)

    def close(self):
        self.store.close()


def open_history(database):
    if open_persistence is None:
        return SessionDB(db_path=database)
    return ProjectHistory(database)


def ensure_owned_launcher():
    """Bind Oxlyc's generated external-runtime CLI to its managed interpreter.

    Hermes DMs prefer the published launcher over HERMES_BIN. A source archive's
    launcher can name bare Python, which has none of the application's venv
    dependencies. Use Hermes' own launcher writer; never patch source or touch
    another Hermes installation. Preflight the candidate before publication.
    """
    if os.name != 'nt' or sys.prefix == sys.base_prefix:
        return
    import hermes_cli._launchers as launchers
    source = Path(launchers.__file__).resolve().parents[1]
    stamp_file = source / 'install-stamp.json'
    if not stamp_file.is_file():
        return
    stamp = json.loads(stamp_file.read_text(encoding='utf-8'))
    if stamp.get('source') != 'oxlyc-release' or stamp.get('updateMechanism') != 'external':
        return
    target = source / '.hermes/bin/hermes.exe'
    python = Path(sys.executable).resolve()
    bound = launchers._launcher_python(target)
    if bound and bound.resolve() == python:
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.oxlyc-cli-', dir=target.parent) as staging:
        candidate = launchers.mint_launcher('hermes', source, Path(staging), python, None)
        if not candidate:
            raise RuntimeError('Native Hermes CLI publication failed')
        probe = subprocess.run([str(candidate), '--version'], capture_output=True, timeout=45,
                               creationflags=subprocess.CREATE_NO_WINDOW)
        if probe.returncode:
            raise RuntimeError('Native Hermes CLI dependency preflight failed; original retained')
        backup = target.with_name('hermes.oxlyc-original.exe')
        if target.is_file() and not backup.exists():
            shutil.copy2(target, backup)
        os.replace(candidate, target)


def normalized(value):
    return os.path.normcase(os.path.abspath(value)) if value else None


@contextmanager
def portable_history_source(database):
    """Let native schema migrations prepare a consistent snapshot, never the user's source DB.

    New Hermes readers may require indexes absent in an older/read-only database.
    SQLite backup includes committed WAL data; a raw file copy does not.
    """
    with tempfile.TemporaryDirectory(prefix='oxlyc-history-read-') as temporary:
        snapshot = Path(temporary) / 'state.db'
        source = sqlite3.connect(database.resolve().as_uri() + '?mode=ro', uri=True)
        target = sqlite3.connect(snapshot)
        try:
            source.backup(target)
        finally:
            target.close()
            source.close()
        native = open_history(snapshot)
        try:
            yield native
        finally:
            native.close()


def has_project_history(database, directory):
    # A new project usually owns no rows in the shared global history. Avoid backing up and migrating
    # all messages/FTS data merely to find that out. Match exactly the canonical workspace test below.
    with closing(sqlite3.connect(database.resolve().as_uri() + '?mode=ro', uri=True)) as raw:
        columns = {row[1] for row in raw.execute('PRAGMA table_info(sessions)')}
        if not columns:
            return False
        if 'cwd' not in columns:
            return True  # Let the official migration interpret an older session schema.
        project = normalized(directory)
        return any(normalized(row[0]) == project for row in raw.execute('SELECT DISTINCT cwd FROM sessions WHERE cwd IS NOT NULL'))


def prepare_profile(root, directory, legacy_title, name, source):
    home = root if name == "default" else root / "profiles" / name
    marker = home / ".oxlyc-project-history-v1.json"
    if marker.is_file():
        return json.loads(marker.read_text(encoding="utf-8"))
    payloads = []
    database = Path(source) / "state.db"
    # An explicit project reset must never re-import its old global history,
    # including when another role is provisioned later.
    if database.is_file() and not (root / '.oxlyc-history-reset.json').exists() and has_project_history(database, directory):
        with portable_history_source(database) as src:
            rows = src.search_sessions(limit=100000)
            selected = {row["id"] for row in rows if normalized(row.get("cwd")) == normalized(directory)}
            # A compression successor may inherit its workspace indirectly.
            while True:
                descendants = {row["id"] for row in rows if row.get("parent_session_id") in selected
                               and (not row.get("cwd") or normalized(row["cwd"]) == normalized(directory))}
                if descendants.issubset(selected):
                    break
                selected.update(descendants)
            for row in rows:
                if row["id"] not in selected:
                    continue
                item = src.export_session(row["id"], include_inactive=True)
                if item["title"] == legacy_title:
                    item["title"] = "Bot Chat"
                item["cwd"] = str(directory)
                # Build the current native Bot protocol and current skills on resume.
                item["system_prompt"] = None
                item["system_prompt_hash"] = None
                payloads.append(item)
    if payloads:
        backup = home / "backups" / "project-history-import.json"
        backup.parent.mkdir(parents=True, exist_ok=True)
        if not backup.exists():
            backup.write_text(json.dumps(payloads, ensure_ascii=False), encoding="utf-8")
    dst = open_history(home / "state.db")
    try:
        result = dst.import_sessions(payloads)
        if not result.get("ok"):
            raise RuntimeError("Native history import failed; source history retained")
        canonical = next((row for row in dst.search_sessions(limit=100000)
                          if row.get("title") == "Bot Chat" and not row.get("archived")), None)
        if canonical is None:
            sid = new_session_id()
            dst.create_session(sid, source="desktop", cwd=str(directory))
            dst.set_session_title(sid, "Bot Chat")
        else:
            sid = canonical["id"]
        outcome = {"profile": name, "imported": result["imported"], "canonical": sid}
        marker.write_text(json.dumps(outcome), encoding="utf-8")
        return outcome
    finally:
        dst.close()


BOT_HOME = Path(".oxlyc") / "hermes-bots-native"
LOCAL_POLICY = "gateway.local_policy.v1:"


def object_json(raw):
    try:
        item = json.loads(raw)
    except (TypeError, ValueError):
        return {}
    return item if isinstance(item, dict) else {}


def same_path(value, expected):
    return isinstance(value, str) and Path(value).is_absolute() and normalized(value) == normalized(expected)


def rebased_policy(receipt, row, profile_path, previous, directory):
    """Relocate a Dopi-owned policy without changing the session identity or rebinding secret values."""
    from gateway.session_policy import restore_policy
    from gateway.session_policy_credentials import PREFIX, _legacy_identities, policy_identity
    from persistence.core.errors import AuthorityRefusal

    home = str((directory / BOT_HOME / profile_path).resolve())
    policy = receipt.get("policy")
    if not isinstance(policy, dict):
        return None
    stored_workspace = policy.get("cwd")
    if not isinstance(stored_workspace, str) or not Path(stored_workspace).is_absolute():
        return None
    if not same_path(row["cwd"], directory) and not any(same_path(row["cwd"], path) for path in previous):
        return None
    old_home = Path(stored_workspace) / BOT_HOME / profile_path
    if not any(same_path(stored_workspace, path) for path in previous) and not same_path(receipt.get("profile_id"), old_home):
        # The old preparer already moved the sessions row in some projects.
        # In that case the launch receipt must attest to the same former BOT home.
        return None

    ref = policy.get("config_secret_ref")
    if ref is not None:
        if not isinstance(ref, str) or not ref.startswith(PREFIX):
            return None
        reference = object_json(ref[len(PREFIX):])
        source_home = reference.get("home")
        if not (same_path(source_home, old_home) and same_path(reference.get("profile"), old_home)):
            return None
        if stored_workspace == str(directory) and source_home == home and reference["profile"] == home:
            return None
    elif stored_workspace == str(directory):
        return None

    try:
        original = restore_policy(policy)
        terminal = object_json(policy.get("terminal_json"))
        updated = dict(policy, cwd=str(directory))
        if same_path(terminal.get("TERMINAL_CWD"), stored_workspace):
            terminal["TERMINAL_CWD"] = str(directory)
            updated["terminal_json"] = json.dumps(terminal)
        moved = restore_policy(updated)
        if ref is not None:
            if "bound" not in reference and reference.get("policy") not in _legacy_identities(original):
                return None
            # Hermes still verifies the original endpoint bindings and fingerprints.
            reference.update(home=home, profile=home, policy=policy_identity(moved))
            updated["config_secret_ref"] = PREFIX + json.dumps(reference, sort_keys=True)
        return updated
    except AuthorityRefusal:
        return None


def relocate_native_policies(db, profile_path, previous, directory):
    from gateway.session import _session_key_namespace

    profile = profile_path.name if profile_path.parts else None
    namespace = _session_key_namespace(profile)
    updates = 0
    for key, raw in db.execute("SELECT key,value FROM state_meta WHERE key GLOB ?", (LOCAL_POLICY + "*",)).fetchall():
        receipt = object_json(raw)
        sid = receipt.get("session_id")
        if not isinstance(sid, str) or key != LOCAL_POLICY + sid:
            continue
        route = f"{namespace}:local:dm:{sid}"
        entry = receipt.get("entry")
        if not isinstance(entry, dict) or receipt.get("route") != route or entry.get("session_key") != route:
            continue
        target = entry.get("session_id")
        if not isinstance(target, str):
            continue
        row = db.execute("SELECT cwd,chat_id,session_key FROM sessions WHERE id=?", (target,)).fetchone()
        if not row or row["chat_id"] != sid or row["session_key"] != route:
            continue
        updated = rebased_policy(receipt, row, profile_path, previous, directory)
        if updated is None:
            continue
        receipt["policy"] = updated
        db.execute("UPDATE state_meta SET value=? WHERE key=? AND value=?", (json.dumps(receipt), key, raw))
        updates += 1
    return updates


def relocate_project_sessions(root, previous, directory, *, only_profile=None):
    # Former directories identify stored paths; only the current native
    # home is opened. The profile paths below come from that project's own store.
    previous = (previous,) if isinstance(previous, str) else previous or ()
    stores = [root / "state.db", *(root / "profiles").glob("*/state.db")]
    resolved_root = root.resolve()
    native_project = open_persistence is not None and resolved_root == (directory / BOT_HOME).resolve()
    updates = 0
    for database in stores:
        if not database.is_file() or database.resolve() != resolved_root / database.relative_to(root):
            continue
        profile_path = database.parent.relative_to(root)
        profile = profile_path.name if profile_path.parts else "default"
        if only_profile is not None and profile != only_profile:
            continue
        with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=rw", uri=True)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA trusted_schema=OFF")
            db.execute("BEGIN IMMEDIATE")
            columns = {row[1] for row in db.execute("PRAGMA table_info(sessions)")}
            if (native_project and {"id", "cwd", "chat_id", "session_key"} <= columns
                    and db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='state_meta'").fetchone()):
                updates += relocate_native_policies(db, profile_path, previous, directory)
            if previous:
                db.create_function("at_previous_workspace", 1, lambda value: any(same_path(value, path) for path in previous))
                for field in ("cwd", "git_repo_root"):
                    if field in columns:
                        db.execute(f"UPDATE sessions SET {field}=? WHERE at_previous_workspace({field}) AND {field}!=?",
                                   (str(directory), str(directory)))
    return updates


def prepare(data):
    root, directory = Path(data["root"]), Path(data["directory"])
    if not root.is_absolute() or not directory.is_absolute():
        raise ValueError("Absolute project paths required")
    ensure_owned_launcher()
    previous = data.get("previousDirectories") or data.get("previousDirectory")
    if data.get("repairProjectSessions") or previous:
        relocate_project_sessions(root, previous, directory)
    results = [prepare_profile(root, directory, data["title"], row["name"], row["source"])
               for row in data["profiles"]]
    return {"ok": True, "profiles": results}


def prepare_canvas_thread(legacy_home, thread_home, session_id):
    database = Path(legacy_home) / "state.db"
    # New chats have no source transcript. Probe by exact ID before taking a
    # snapshot so their startup doesn't copy a potentially large shared database.
    with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)) as raw:
        if not raw.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sessions'").fetchone():
            return
        if not raw.execute("SELECT 1 FROM sessions WHERE id=?", (session_id,)).fetchone():
            return
    with portable_history_source(database) as src:
        if isinstance(src, ProjectHistory):
            lineage = src.store.maintenance.export_session_lineage(session_id, include_inactive=True, include_compacted=True)
            segments = [to_legacy_export_dict(segment) for segment in lineage.segments] if lineage else []
        else:
            lineage = src.export_session_lineage(session_id)
            segments = lineage["segments"] if lineage else []
    if not segments:
        return
    for segment in segments:
        segment["cwd"] = str(thread_home)
        segment["system_prompt"] = None
        segment["system_prompt_hash"] = None
    dst = open_history(Path(thread_home) / "state.db")
    try:
        result = dst.import_sessions(segments)
        if not result.get("ok"):
            raise RuntimeError("Could not import this canvas conversation; original history retained")
    finally:
        dst.close()


if __name__ == "__main__":
    if sys.argv[1:2] == ["--canvas-thread"]:
        prepare_canvas_thread(*sys.argv[2:])
    else:
        print(json.dumps(prepare(json.loads(os.environ["OXLYC_BOT_PREPARE"]))))
