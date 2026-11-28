"""Live Hermes agent test. Run only via smoke-qoder-hermes.mts (isolated home)."""
import json
import os
import pathlib
import sqlite3

root = pathlib.Path(os.environ['HERMES_HOME'])
assert root.name.startswith('oxlyc-qoder-hermes-smoke-'), 'Requires an isolated test home'
(root / 'config.yaml').write_text('toolsets: [kanban]\n', encoding='utf-8')
from run_agent import AIAgent

agent = AIAgent(base_url=os.environ['QODER_BRIDGE_URL'], api_key=os.environ['QODER_BRIDGE_TOKEN'],
    provider='custom', api_mode='chat_completions', model='qoder-agent', enabled_toolsets=['kanban'],
    max_iterations=5, run_budget_seconds=150, quiet_mode=True, skip_context_files=True,
    skip_memory=True, skip_background_review=True, load_soul_identity=False,
    session_id='qoder-native-tool-smoke', cwd=str(root))
result = agent.run_conversation(
    'This is an isolated integration test. Use kanban_create exactly once to create a task titled '
    'Qoder Hermes bridge test, with initial_status="blocked", triage=false, assignee="unassigned", and no parents. '
    'Then use kanban_show to read the new task by its real returned id. '
    'Finally report the task id and title. Do not dispatch, start or complete any task. '
    'Use real native tools; plain text saying you will create is not completion.')
(root / 'result.json').write_text(json.dumps(result, ensure_ascii=False, default=str), encoding='utf-8')
rows = []
for database in root.rglob('kanban.db'):
    connection = sqlite3.connect(database)
    connection.row_factory = sqlite3.Row
    rows.extend(dict(row) for row in connection.execute('select id,title,status from tasks'))
    connection.close()
assert len(rows) == 1, {'tasks': rows, 'result_keys': list(result)}
assert rows[0]['title'] == 'Qoder Hermes bridge test', rows
assert rows[0]['status'] == 'blocked', rows
messages = result.get('messages', [])
tool_messages = [message for message in messages if message.get('role') == 'tool']
assert len(tool_messages) >= 2, {'tool_messages': len(tool_messages), 'keys': list(result)}
print(json.dumps({'ok': True, 'tasks': rows, 'tool_results': len(tool_messages),
    'final': result.get('final_response', '')}, ensure_ascii=False))
