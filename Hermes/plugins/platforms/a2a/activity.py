"""Read persisted outbound A2A exchanges for Oxlyc crew chat projection.

New records carry ``source_session_id`` directly. Older records are recovered
read-only from the director profile's session store by matching the persisted
request to the corresponding ``a2a_call`` tool invocation.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
from pathlib import Path
from typing import Any


def _json_lines(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    try:
        with path.open("r", encoding="utf-8") as handle:
            for line in handle:
                try:
                    value = json.loads(line)
                except (json.JSONDecodeError, TypeError):
                    continue
                if isinstance(value, dict):
                    rows.append(value)
    except OSError:
        pass
    return rows


def _a2a_call_from_tool_calls(raw: str) -> tuple[str, str] | None:
    try:
        calls = json.loads(raw or "[]")
    except (json.JSONDecodeError, TypeError):
        return None
    if not isinstance(calls, list):
        return None
    for call in calls:
        try:
            fn = call.get("function") or {}
            if fn.get("name") != "tool_call":
                continue
            wrapper = json.loads(fn.get("arguments") or "{}")
            if wrapper.get("name") != "a2a_call":
                continue
            args = wrapper.get("arguments") or {}
            peer = str(args.get("agent") or args.get("agent_name") or args.get("name") or "").strip()
            text = str(args.get("message") or args.get("text") or args.get("task") or "").strip()
            if peer and text:
                return peer, text
        except (AttributeError, json.JSONDecodeError, TypeError):
            continue
    return None


def _legacy_session_map(profile_home: Path) -> dict[tuple[str, str], str]:
    db = profile_home / "state.db"
    if not db.exists():
        return {}
    found: dict[tuple[str, str], str] = {}
    try:
        connection = sqlite3.connect(f"file:{db.as_posix()}?mode=ro", uri=True)
        try:
            rows = connection.execute(
                "SELECT session_id, tool_calls FROM messages "
                "WHERE active = 1 AND tool_calls IS NOT NULL AND tool_calls LIKE '%a2a_call%'"
            )
            for session_id, raw in rows:
                parsed = _a2a_call_from_tool_calls(raw)
                if parsed:
                    found[parsed] = str(session_id)
        finally:
            connection.close()
    except sqlite3.Error:
        return {}
    return found


def read_activity(profile_home: Path) -> list[dict[str, Any]]:
    audit_by_task = {
        str(row.get("task_id") or ""): row
        for row in _json_lines(profile_home / "a2a_audit.jsonl")
        if row.get("direction") == "outbound" and row.get("task_id")
    }
    legacy = _legacy_session_map(profile_home)
    events: list[dict[str, Any]] = []
    conversation_dir = profile_home / "a2a_conversations"
    rows = [
        row
        for file in (sorted(conversation_dir.glob("*.jsonl")) if conversation_dir.exists() else [])
        for row in _json_lines(file)
    ]
    request_by_task = {
        str(row.get("task_id") or ""): str(row.get("text") or "").strip()
        for row in rows
        if row.get("role") == "user" and row.get("task_id") and row.get("text")
    }
    for row in rows:
        task_id = str(row.get("task_id") or "").strip()
        text = str(row.get("text") or "").strip()
        if not task_id or not text:
            continue
        audit = audit_by_task.get(task_id, {})
        peer = str(row.get("peer") or audit.get("peer") or "").strip()
        source_session_id = str(
            row.get("source_session_id") or audit.get("source_session_id") or ""
        ).strip()
        if not source_session_id and peer:
            request_text = request_by_task.get(task_id, text)
            source_session_id = legacy.get((peer, request_text), "")
        if not peer or not source_session_id:
            continue
        role = str(row.get("role") or "")
        kind = "a2a-request" if role == "user" else "a2a-reply" if role == "agent" else ""
        if not kind:
            continue
        events.append({
            "id": f"{task_id}:{kind}",
            "taskId": task_id,
            "kind": kind,
            "peer": peer,
            "sourceSessionId": source_session_id,
            "content": text,
            "at": float(row.get("ts") or 0),
        })
    unique = {event["id"]: event for event in events}
    return sorted(unique.values(), key=lambda event: event["at"])


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--profile-home", required=True)
    args = parser.parse_args(argv)
    print(json.dumps(read_activity(Path(args.profile_home)), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
