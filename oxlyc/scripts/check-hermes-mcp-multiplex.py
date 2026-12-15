"""No model calls: verify the real Hermes per-profile tool catalog in one process.

The caller supplies disposable profile directories with test MCP configuration.
"""
import json
import os
import sys
from pathlib import Path

from agent.secret_scope import set_multiplex_active, set_secret_scope, reset_secret_scope
from hermes_constants import set_hermes_home_override, reset_hermes_home_override


def main():
    set_multiplex_active(True)
    for directory in sys.argv[1:]:
        home = Path(directory)
        home_token = set_hermes_home_override(str(home))
        secret_token = set_secret_scope({})
        try:
            from importlib.util import find_spec
            if find_spec("tools.mcp_tool_discovery"):
                from tools.mcp_tool_discovery import discover_mcp_tools
            else:
                from tools.mcp import discover_mcp_tools
            discover_mcp_tools()
            from hermes_cli.config import load_config
            from hermes_cli.tools_config import _get_platform_tools
            from model_tools import get_tool_definitions
            config = load_config()
            drama_probe = os.environ.get('TEST_MCP_DRAMA') == '1'
            platform = 'cli' if drama_probe or (home.name == 'oxlyc' and os.environ.get('TEST_MCP_EDIT') == '1') else 'api_server'
            enabled = sorted(_get_platform_tools(config, platform))
            definitions = get_tool_definitions(
                enabled_toolsets=enabled, quiet_mode=True, skip_tool_search_assembly=True,
            )
            names = [item['function']['name'] for item in definitions]
            if os.environ.get("TEST_MCP_DIRECTORY") == "1":
                from model_tools import handle_function_call
                directory, run = sorted(name for name in names if "__oxlyc_" in name)
                assert directory.endswith("__oxlyc_canvas_directory") and run.endswith("__oxlyc_canvas_run"), names
                def call(tool, args):
                    response = json.loads(handle_function_call(tool, args, enabled_tools=names, enabled_toolsets=enabled))
                    assert "error" not in response, response
                    return json.loads(response["result"])
                # A denied canvas review is a received application result. Three such replies
                # must not trip Hermes' server-wide MCP circuit breaker.
                for _ in range(3):
                    denied = call(run, {"name": "oxlyc_resolve_canvas_request", "arguments": {
                        "userQuote": "not a quote from this turn", "target": "test", "effects": ["edit"],
                    }})
                    assert denied["status"] == "blocked" and denied["reason"] == "quote_required", denied
                source = "oxlyc_load_canvas_skill"
                # Reusing the old ZIP for several files must not pause the whole server.
                selected = {"name": source, "arguments": {"name": os.environ["TEST_SELECTED_SKILL"]}}
                for i in range(5):
                    stale = call(run, {"name": "oxlyc_read_chat_attachment", "arguments": {
                        "attachmentId": "hermes-old", "archiveEntry": f"old/references/{i}.md",
                    }})
                    assert stale["status"] == "blocked" and stale["performed"] is False, stale
                    assert stale["reason"] == "attachment_unavailable" and stale["selectedSkill"] == selected, stale
                entry = call(run, stale["selectedSkill"])
                assert "references/example.md" in entry["files"], entry
                reference = call(run, {"name": source, "arguments": {
                    "name": entry["name"], "resource": "references/example.md",
                }})
                assert reference["content"] == "Current reference", reference
                tool, = call(directory, {"tool": source})["tools"]
                assert tool["name"] == source and tool["inputSchema"]["properties"]
                loaded = call(run, {"name": source, "arguments": {"name": os.environ["TEST_MCP_SKILL"]}})
                assert loaded, "Missing scoped Skill result"
                print(f"PASS: {home.name} Hermes directory and scoped execution", flush=True)
                continue
            if drama_probe:
                from hermes_cli.plugin_isolation import ISOLATION_HOST, isolation_mode
                from hermes_cli.plugins import discover_plugins
                from model_tools import handle_function_call

                assert isolation_mode() == ISOLATION_HOST
                discover_plugins()
                matches = [name for name in names if name.endswith('__oxlyc_drama_analysis')]
                assert len(matches) == 1, f'{home.name}: expected one project analysis tool, found {matches}'
                def call(tool, arguments):
                    response = json.loads(handle_function_call(tool, arguments, enabled_tools=names, enabled_toolsets=enabled))
                    result = response.get('result', response)
                    return json.loads(result) if isinstance(result, str) else result

                def analyze(arguments, tool=matches[0]):
                    return call('tool_call', {'calls': [{'name': tool, 'arguments': arguments}]})

                foreign = call(matches[0], {'action': 'status', 'projectId': 'another-project'})
                assert '请求属于其他项目' in foreign.get('error', ''), foreign
                result = analyze({'action': 'status'})
                assert 'libraryLink' in result, f'{home.name}: missing project receipt: {result}'
                if home.name == 'storyboard-artist':
                    tool = next(name for name in names if name.endswith('__oxlyc_scene_blocking'))
                    scenes = analyze({'action': 'list'}, tool)
                    assert [s['sceneId'] for s in scenes['scenes']] == ['01', '02'], scenes
                    scene = analyze({'action': 'read', 'sceneId': '02'}, tool)
                    assert '旧伞收起。' in scene['sourceText'] and '45°' in scene['skill'], scene
                    print('PASS: storyboard-artist project blocking', flush=True)
                if home.name == 'production-designer':
                    job = analyze({'action': 'start', 'mode': 'analysis', 'scenes': ['02']})
                    assert job['total'] == 1 and '旧伞收起。' in job['nextUnit']['text'], job
                    material = analyze({'action': 'material', 'taskId': job['taskId'], 'path': 'SKILL.md'})
                    assert 'drama-master-table' in material['text'], material
                    print('PASS: production-designer scoped breakdown with original Skill', flush=True)
                print(f'PASS: {home.name} native BOT project analysis', flush=True)
                continue
            for tool in ('oxlyc_read_canvas', 'oxlyc_set_node_prompt'):
                assert any(name.endswith('__' + tool) for name in names), (
                    f'{home.name}: missing {tool}; available={names}'
                )
            print(f'PASS: {home.name} real Hermes canvas catalog', flush=True)
            if os.environ.get('TEST_MCP_READ_PROJECT'):
                from model_tools import handle_function_call
                read_name = next(name for name in names if name.endswith('__oxlyc_read_canvas'))
                response = json.loads(handle_function_call(
                    read_name, {'projectId': os.environ['TEST_MCP_READ_PROJECT']},
                    enabled_tools=names, enabled_toolsets=enabled,
                ))
                payload = response.get('result', response)
                canvas = json.loads(payload) if isinstance(payload, str) else payload
                assert isinstance(canvas.get('nodes'), list), f'Live canvas read failed: {canvas}'
                print(f'PASS: {home.name} live read-only canvas; nodes={len(canvas["nodes"])}', flush=True)
            if os.environ.get('TEST_MCP_EDIT') == '1':
                from model_tools import handle_function_call

                def call(tool, arguments):
                    name = next(name for name in names if name.endswith('__' + tool))
                    result = json.loads(handle_function_call(
                        name, arguments, enabled_tools=names, enabled_toolsets=enabled,
                    ))
                    assert not result.get('isError') and not result.get('error'), result
                    payload = result.get('result', result)
                    return json.loads(payload) if isinstance(payload, str) else payload

                for tool in ('oxlyc_find_canvas_nodes', 'oxlyc_organize_canvas', 'oxlyc_manage_canvas_scenes', 'oxlyc_canvas_control'):
                    assert any(name.endswith('__' + tool) for name in names), f'{home.name}: missing {tool}'
                project = call('oxlyc_create_project', {'name': 'MCP test ' + home.name})
                project_id = project['id']
                created = call('oxlyc_create_image_node', {
                    'projectId': project_id, 'prompt': 'before', 'title': 'test',
                })
                node_id = created['ids'][0]
                found = call('oxlyc_find_canvas_nodes', {'projectId': project_id, 'query': 'test'})
                assert found['nodes'][0]['id'] == node_id, found
                call('oxlyc_organize_canvas', {'projectId': project_id})
                expected_prompt = 'after-' + home.name + ('\n"Long original prompt" — 中文😀' * 240)
                call('oxlyc_set_node_prompt', {
                    'projectId': project_id, 'nodeId': node_id, 'prompt': expected_prompt,
                })
                canvas = call('oxlyc_read_canvas', {'projectId': project_id})
                assert 'after-' + home.name in json.dumps(canvas), canvas
                combined = ''
                offset = 0
                version = None
                while offset is not None:
                    args = {'projectId': project_id, 'nodeId': node_id, 'promptOffset': offset}
                    if version is not None:
                        args['version'] = version
                    chunk = call('oxlyc_read_canvas', args)
                    assert len(json.dumps(chunk, ensure_ascii=False)) < 6000
                    combined += chunk['prompt']
                    offset, version = chunk['nextOffset'], chunk['version']
                assert combined == expected_prompt, 'Full prompt did not survive paginated MCP readback'
                print(f'PASS: {home.name} real Hermes canvas edit', flush=True)
        finally:
            reset_secret_scope(secret_token)
            reset_hermes_home_override(home_token)


if __name__ == '__main__':
    main()
