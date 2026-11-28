"""Replay real result snapshots through the production reader without changing a live DB.

Usage: managed-python check_real_delivery_reading.py BOARD_DB TASK_ID [TASK_ID ...]
The report contains only sizes, hashes and equality checks, never project content.
"""
from contextlib import closing
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
from unittest.mock import patch


def main():
    source_db = Path(sys.argv[1]).resolve()
    task_ids = sys.argv[2:]
    if not task_ids:
        raise ValueError("Provide task ids")
    plugin_path = Path(__file__).resolve().parents[2] / "resources/hermes-plugins/oxlyc-project-board/__init__.py"
    spec = importlib.util.spec_from_file_location("crew_result_reader", plugin_path)
    plugin = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(plugin)
    with closing(sqlite3.connect(source_db.as_uri() + "?mode=ro", uri=True)) as source:
        source.execute("BEGIN")
        rows = []
        for task_id in task_ids:
            row = source.execute("select id,result from tasks where id=?", (task_id,)).fetchone()
            if not row or not row[1]:
                raise ValueError(f"No formal result: {task_id}")
            rows.append(row)
    project = "isolated-regression"
    board = "oxlyc-" + hashlib.sha256(project.encode()).hexdigest()[:20]
    reports = []
    with tempfile.TemporaryDirectory(prefix="crew-real-reading-") as directory, patch.dict(os.environ):
        root = Path(directory)
        os.environ.update(HERMES_KANBAN_TASK="regression-reader", HERMES_KANBAN_BOARD=board)
        board_root = root / "kanban/boards" / board
        board_root.mkdir(parents=True)
        (board_root / "board.json").write_text(json.dumps(dict(project_id=project, default_workdir=directory)), encoding="utf-8")
        db = board_root / "kanban.db"
        with closing(sqlite3.connect(db)) as copy, copy:
            copy.execute("create table tasks(id text,result text,project_id text)")
            copy.executemany("insert into tasks values(?,?,?)", [(tid, raw, project) for tid, raw in rows])
        before = db.read_bytes()
        with patch.object(plugin, "_root", return_value=root):
            for tid, raw in rows:
                expected = plugin._parse_delivery(raw)
                catalog = json.loads(plugin.read_delivery(dict(task_id=tid)))
                assert catalog["ok"], catalog
                fragments, offset, max_response = [], 0, 0
                while True:
                    response = plugin.read_delivery(dict(task_id=tid, section="/", version=catalog["version"], offset=offset))
                    max_response = max(max_response, len(response))
                    page = json.loads(response)
                    assert page["ok"], page
                    assert page["offset"] == offset
                    fragments.append(page["content"])
                    if page["next_offset"] is None:
                        assert page["complete"]
                        break
                    assert page["next_offset"] == offset + len(page["content"])
                    offset = page["next_offset"]
                reconstructed = "".join(fragments)
                assert json.loads(reconstructed) == expected, tid
                assert hashlib.sha256(reconstructed.encode()).hexdigest() == catalog["version"]
                assert max_response < 20_000
                reports.append(dict(task_id=tid, source_chars=len(raw), delivered_chars=len(reconstructed), pages=len(fragments), max_response_chars=max_response, all_fields_equal=True, sha256=catalog["version"]))
        assert before == db.read_bytes(), "Reader changed the snapshot"
    print(json.dumps(dict(ok=True, source_opened_read_only=True, snapshots_unchanged=True, results=reports), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
