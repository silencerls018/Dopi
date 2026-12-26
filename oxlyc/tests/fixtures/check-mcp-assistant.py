"""Run real discovery and tool calls against the test's disposable Dopi server, without a model."""
import json
import sys
from importlib.util import find_spec
from pathlib import Path

from agent.secret_scope import reset_secret_scope, set_multiplex_active, set_secret_scope
from hermes_constants import reset_hermes_home_override, set_hermes_home_override


def check(bot, other, message):
    if find_spec("tools.mcp_tool_discovery"):
        from tools.mcp_tool_discovery import discover_mcp_tools
    else:
        from tools.mcp import discover_mcp_tools
    discover_mcp_tools()
    from hermes_cli.config import load_config
    from hermes_cli.tools_config import _get_platform_tools
    from model_tools import get_tool_definitions, handle_function_call

    enabled = sorted(_get_platform_tools(load_config(), "cli" if bot else "api_server"))
    definitions = get_tool_definitions(enabled_toolsets=enabled, quiet_mode=True, skip_tool_search_assembly=True)
    tools = {item["function"]["name"]: item["function"] for item in definitions}
    names = {name.split("__")[-1]: name for name in tools if "__oxlyc_" in name}

    def call(tool, args):
        raw = json.loads(handle_function_call(names[tool], args, enabled_tools=list(tools), enabled_toolsets=enabled))
        result = raw.get("result", raw)
        return json.loads(result) if isinstance(result, str) else result

    def run(tool, args):
        return call(tool, args) if bot else call("oxlyc_canvas_run", {"name": tool, "arguments": args})

    if bot:
        assert {"oxlyc_generation_status", "oxlyc_generation_task"}.isdisjoint(names), names
        schema = tools[names["oxlyc_edit_canvas"]]["parameters"]
        assert "projectId" not in schema.get("required", []), schema
    else:
        assert set(names) == {"oxlyc_canvas_directory", "oxlyc_canvas_run"}, names
        schema = call("oxlyc_canvas_directory", {"tool": "oxlyc_edit_canvas"})["tools"][0]["inputSchema"]
    assert {"dryRun", "ifRevision"} <= schema["properties"].keys(), schema

    def read(**extra):
        filters = {"kind": "text"} if bot else {"selectedOnly": True}
        return run("oxlyc_read_canvas", {"context": {**filters, "include": ["version"], **extra}})

    first = read()
    assert first["totalNodes"] == 2 and len(first["nodes"]) == 1, first
    assert first["selectionSource"] == ("unavailable" if bot else "turn"), first
    node = first["nodes"][0]
    assert node["title"] == "清晨" and node["version"] and (bot or node["selected"]), node
    assert read(since=first["viewToken"])["unchanged"]
    if not bot:
        intent = run("oxlyc_resolve_canvas_request", {
            "target": "清晨", "userQuote": message, "effects": ["edit"], "nodeIds": [node["id"]],
        })
        assert intent["status"] == "ready", intent
    update = {"type": "update", "nodeId": node["id"], "title": "晨雾"}
    edit = {"operations": [update], "ifRevision": first["revision"]}
    preview = run("oxlyc_edit_canvas", {**edit, "dryRun": True})
    assert preview["status"] == "preview" and not preview["performed"], preview
    assert read() == first
    commit = run("oxlyc_edit_canvas", edit)
    assert commit.get("verification") == "matched", commit
    replay = run("oxlyc_edit_canvas", edit)
    if bot:
        assert "版本已变化" in replay.get("error", ""), replay
    else:
        assert replay["status"] == "blocked" and replay["reason"] == "revision_changed" and not replay["performed"], replay
    after = read(since=first["viewToken"])
    assert not after["unchanged"] and after["revision"] != first["revision"], after
    changed = after["nodes"][0]
    assert changed["id"] == node["id"] and changed["title"] == "晨雾" and changed["version"] == node["version"], changed
    if bot:
        read_schema = tools[names["oxlyc_read_canvas"]]["parameters"]
        assert "hasGenerationTask" in read_schema["properties"]["context"]["properties"], read_schema
        references = run("oxlyc_read_canvas", {"context": {"hasGenerationTask": True}})
        assert [row["title"] for row in references["nodes"]] == ["未选中"], references
        legacy = run("oxlyc_edit_canvas", {"operations": [{**update, "title": "日出"}]})
        assert legacy.get("verification") == "matched" and read()["nodes"][0]["title"] == "日出", legacy
    denied = run("oxlyc_read_canvas", {"projectId": other})
    assert "项目" in denied.get("error", ""), denied


if __name__ == "__main__":
    home = Path(sys.argv[1])
    set_multiplex_active(True)
    home_token = set_hermes_home_override(str(home))
    secret_token = set_secret_scope({})
    try:
        check(home.name == "bot", sys.argv[2], sys.argv[3])
        print("PASS", home.name, flush=True)
    finally:
        reset_secret_scope(secret_token)
        reset_hermes_home_override(home_token)
