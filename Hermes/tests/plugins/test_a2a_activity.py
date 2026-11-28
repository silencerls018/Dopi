from __future__ import annotations

import json
import sqlite3

from plugins.platforms.a2a.activity import read_activity


def _append(path, row):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(row, ensure_ascii=False) + "\n")


def test_reads_new_records_with_source_session(tmp_path):
    session_id = "oxlyc:role:project-1:director:creation:active"
    _append(tmp_path / "a2a_audit.jsonl", {
        "direction": "outbound", "peer": "art-director", "task_id": "task-1",
        "summary": "design it", "source_session_id": session_id,
    })
    conversation = tmp_path / "a2a_conversations" / "ctx-1.jsonl"
    _append(conversation, {"ts": 1, "role": "user", "text": "design it", "task_id": "task-1",
                           "peer": "art-director", "source_session_id": session_id})
    _append(conversation, {"ts": 2, "role": "agent", "text": "done", "task_id": "task-1",
                           "peer": "art-director", "source_session_id": session_id})

    events = read_activity(tmp_path)

    assert [event["kind"] for event in events] == ["a2a-request", "a2a-reply"]
    assert all(event["sourceSessionId"] == session_id for event in events)


def test_recovers_legacy_records_from_tool_call_session(tmp_path):
    session_id = "oxlyc:role:project-old:director:generation:active"
    connection = sqlite3.connect(tmp_path / "state.db")
    connection.execute("CREATE TABLE messages (session_id TEXT, active INTEGER, tool_calls TEXT)")
    inner = json.dumps({"name": "a2a_call", "arguments": {"agent": "gaffer", "message": "light it"}})
    calls = json.dumps([{"function": {"name": "tool_call", "arguments": inner}}])
    connection.execute("INSERT INTO messages VALUES (?, 1, ?)", (session_id, calls))
    connection.commit()
    connection.close()
    _append(tmp_path / "a2a_audit.jsonl", {
        "direction": "outbound", "peer": "gaffer", "task_id": "task-old", "summary": "light it",
    })
    conversation = tmp_path / "a2a_conversations" / "ctx-old.jsonl"
    _append(conversation, {"ts": 3, "role": "user", "text": "light it", "task_id": "task-old"})
    _append(conversation, {"ts": 4, "role": "agent", "text": "lit", "task_id": "task-old"})

    events = read_activity(tmp_path)

    assert len(events) == 2
    assert all(event["sourceSessionId"] == session_id for event in events)
