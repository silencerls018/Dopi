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
            from tools.mcp_tool_discovery import discover_mcp_tools
            discover_mcp_tools()
            from hermes_cli.config import load_config
            from hermes_cli.tools_config import _get_platform_tools
            from model_tools import get_tool_definitions
            config = load_config()
            drama_probe = os.environ.get('TEST_MCP_DRAMA') == '1'
            enabled = sorted(_get_platform_tools(config, 'cli' if drama_probe else 'api_server'))
            definitions = get_tool_definitions(
                enabled_toolsets=enabled, quiet_mode=True, skip_tool_search_assembly=True,
            )
            names = [item['function']['name'] for item in definitions]
            if drama_probe:
                from model_tools import handle_function_call
                matches = [name for name in names if name.endswith('__oxlyc_drama_analysis')]
                assert len(matches) == 1, f'{home.name}: expected one project analysis tool, found {matches}'
                def analyze(arguments):
                    response = json.loads(handle_function_call(
                        matches[0], arguments, enabled_tools=names, enabled_toolsets=enabled,
                    ))
                    result = response.get('result', response)
                    return json.loads(result) if isinstance(result, str) else result

                result = analyze({'action': 'status'})
                assert 'libraryLink' in result, f'{home.name}: missing project receipt: {result}'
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

                project = call('oxlyc_create_project', {'name': 'MCP test ' + home.name})
                project_id = project['id']
                created = call('oxlyc_create_image_node', {
                    'projectId': project_id, 'prompt': 'before', 'title': 'test',
                })
                node_id = created['ids'][0]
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
