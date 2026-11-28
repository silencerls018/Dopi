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
from contextlib import contextmanager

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


def prepare_profile(root, directory, legacy_title, name, source):
    home = root if name == "default" else root / "profiles" / name
    marker = home / ".oxlyc-project-history-v1.json"
    if marker.is_file():
        return json.loads(marker.read_text(encoding="utf-8"))
    payloads = []
    database = Path(source) / "state.db"
    # An explicit project reset must never re-import its old global history,
    # including when another role is provisioned later.
    if database.is_file() and not (root / '.oxlyc-history-reset.json').exists():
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


def prepare(data):
    root, directory = Path(data["root"]), Path(data["directory"])
    if not root.is_absolute() or not directory.is_absolute():
        raise ValueError("Absolute project paths required")
    ensure_owned_launcher()
    results = [prepare_profile(root, directory, data["title"], row["name"], row["source"])
               for row in data["profiles"]]
    return {"ok": True, "profiles": results}


if __name__ == "__main__":
    print(json.dumps(prepare(json.loads(os.environ["OXLYC_BOT_PREPARE"]))))
