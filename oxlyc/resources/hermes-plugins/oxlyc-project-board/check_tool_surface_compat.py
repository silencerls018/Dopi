"""Real Hermes tool selection -> model response validation -> dispatch -> disk.

Only the provider response is synthetic. Everything runs in the caller's
disposable home; no network/model request or live project mutation is made.
"""
from contextlib import closing
import hashlib
import json
import os
from types import SimpleNamespace


class NativeModelHarness:
    def __init__(self, session='native-tool-surface'):
        from agent.agent_init import _load_tools
        from agent.agent_runtime_helpers import repair_tool_call
        from agent.transports.chat_completions import ChatCompletionsTransport
        transport = ChatCompletionsTransport()
        self.count = 0
        self.provider_calls = 0
        self.target = None
        self.agent = SimpleNamespace(base_url='', provider='custom', model='local-test', api_mode='chat_completions',
            session_id=session, platform='test', _disable_streaming=False, _has_stream_consumers=lambda: True,
            _interruptible_streaming_api_call=self.respond, _has_pending_redirect=lambda: False,
            thinking_callback=None, quiet_mode=True, verbose_logging=False, _get_transport=lambda: transport,
            _should_treat_stop_as_truncated=lambda *a: False, context_compressor=None, log_prefix='',
            _vprint=lambda *a, **kw: None, _buffer_vprint=lambda *a: None, max_tokens=2048,
            _requested_output_cap_from_api_kwargs=lambda req: req.get('max_tokens'),
            _uniquify_tool_call_ids=lambda calls: None, _invalid_tool_retries=0, _invalid_json_retries=0,
            _build_assistant_message=lambda msg, reason: msg.model_dump(exclude_none=True))
        _load_tools(self.agent, ['kanban'], None)
        self.agent._repair_tool_call = lambda name: repair_tool_call(self.agent, name)

    def respond(self, request, **kwargs):
        from openai.types.chat import ChatCompletion
        self.provider_calls += 1
        # The regression was an API-visible table that differed from this snapshot.
        assert request['tools'] == self.agent.tools, 'OXLYC changed the native execution tool table'
        name, args = self.target
        route = name if name in self.agent.valid_tool_names else 'tool_call'
        assert route in self.agent.valid_tool_names
        content = '\n'.join(m.get('content', '') for m in request['messages'] if isinstance(m.get('content'), str))
        if route == 'tool_call':
            assert '只能用 tool_call' in content and name in content
            args = {'calls': [{'name': name, 'arguments': args}]}
        return ChatCompletion(id=f'offline-{self.agent.session_id}-{self.count}', created=1, model='local-test', object='chat.completion',
            choices=[{'index': 0, 'finish_reason': 'tool_calls', 'message': {'role': 'assistant', 'content': None,
                'tool_calls': [{'id': f'call-{self.count}', 'type': 'function', 'function': {'name': route, 'arguments': json.dumps(args, ensure_ascii=False)}}]}}])

    def call(self, name, arguments):
        from agent.turn_api_call import perform_api_call
        from agent.turn_retry_state import TurnRetryState
        from agent.turn_tool_validation import validate_tool_calls
        from model_tools import handle_function_call
        from unittest.mock import patch
        self.count += 1
        self.target = name, arguments
        request = {'model': 'local-test', 'messages': [{'role': 'system', 'content': '保留用户剧情和对白'},
                   {'role': 'user', 'content': '完成当前本岗任务'}], 'tools': self.agent.tools, 'max_tokens': 2048}
        api = perform_api_call(self.agent, api_kwargs=request, _original_api_kwargs=request, _llm_middleware_trace=[],
            _moa_prepared_request=None, _retry=TurnRetryState(), thinking_spinner=None, retry_count=0, api_call_count=self.count,
            api_request_id=f'fake-{self.count}', effective_task_id='tool-surface-test', turn_id='test', interrupted=False)
        message = api.response.choices[0].message
        original_name = message.tool_calls[0].function.name
        verdict = validate_tool_calls(self.agent, message, 'tool_calls', messages=[], conversation_history=[],
                                      api_call_count=self.count, effective_task_id='tool-surface-test')
        assert verdict.action == 'ok', f'Real tool validator rejected {name}: {verdict.action}'
        call = message.tool_calls[0]
        assert call.function.name == original_name, 'Unexpected fuzzy tool-name repair'
        # Full Agent initialization exports this before tools execute. Recreate
        # that process context; let native kanban_complete stamp its evidence,
        # never inject worker_session_id into model-authored metadata.
        with patch.dict(os.environ, {'HERMES_SESSION_ID': self.agent.session_id}):
            return handle_function_call(call.function.name, json.loads(call.function.arguments),
                session_id=self.agent.session_id, enabled_tools=list(self.agent.valid_tool_names), enabled_toolsets=['kanban'])


def check_tool_surface(root):
    from hermes_cli import kanban_db as kb
    from hermes_cli.kanban_db_connect import connect
    from tools.interrupt import clear_current_thread_interrupt
    from tools import tool_search
    import model_tools
    from unittest.mock import patch
    for mode in ('on', 'off'):
        cfg = tool_search.ToolSearchConfig.from_raw({'enabled': mode})
        with patch.object(tool_search, 'load_config', return_value=cfg), patch.object(tool_search, 'load_config_readonly', return_value=cfg):
            model_tools._clear_tool_defs_cache()
            project = 'tool-surface-' + mode
            board = 'oxlyc-' + hashlib.sha256(project.encode()).hexdigest()[:20]
            kb.create_board(board, project_id=project, default_workdir=str(root))
            directory = root / 'kanban/boards' / board
            # The original is longer than one tool page; verify exact reconstruction.
            text = '女人望着窗外，说：“他不来了。”\n' * 1300
            identity = hashlib.sha256(project.encode()).hexdigest()
            snapshot = {'schema': 'crew-input/v1', 'projectId': project, 'directory': str(root), 'text': text,
                        'textHash': hashlib.sha256(text.encode()).hexdigest(), 'label': '原文', 'scope': 'script'}
            (directory / 'inputs').mkdir()
            (directory / 'inputs' / (identity + '.json')).write_text(json.dumps(snapshot), encoding='utf-8')
            body = 'stage: root_orchestration\ntask_kind: video_prompt\n' + text + '\noxlyc_input_snapshot: ' + identity
            with closing(connect(board=board)) as conn:
                task = kb.create_task(conn, title='真实工具通道', assignee='film-director', project_id=project, board=board, body=body)
                with conn:
                    conn.execute("UPDATE tasks SET status='ready' WHERE id=?", (task,))
                claim = kb.claim_task(conn, task)
            os.environ.update(HERMES_KANBAN_TASK=task, HERMES_KANBAN_BOARD=board, HERMES_KANBAN_RUN_ID=str(claim.current_run_id))
            try:
                harness = NativeModelHarness('surface-' + mode)
                assert ('kanban_save_draft' in harness.agent.valid_tool_names) == (mode == 'off')
                shown = json.loads(harness.call('kanban_show', {'task_id': task}))
                page = shown['source_input']
                parts = [page['text']]
                while page['next_offset'] is not None:
                    next_call = page['next_call']
                    assert next_call['name'] == ('tool_call' if mode == 'on' else 'kanban_read_input')
                    page = json.loads(harness.call('kanban_read_input', {'offset': page['next_offset'], 'version': page['version']}))
                    assert page['ok'], page
                    parts.append(page['text'])
                assert ''.join(parts) == text
                # Missing required parameters are rejected, not silently filled in.
                bad = json.loads(harness.call('kanban_save_draft', {'changes': []}))
                assert bad.get('error') and not (directory / 'drafts' / (task + '.json')).exists(), bad
                progress_file = directory / 'submission-attempts' / f'{task}-{claim.current_run_id}.model-progress.json'
                prep = json.loads((directory / 'submission-attempts' / f'{task}-{claim.current_run_id}.preparation.json').read_text())
                state = json.loads(progress_file.read_text())
                state['idle_requests'] = 12 + len(prep['reads']) + len(prep['input_pages']) - 1
                progress_file.write_text(json.dumps(state), encoding='utf-8')
                saved = json.loads(harness.call('kanban_save_draft', {'draft_version': '', 'changes': [
                    {'path': '/result/schema', 'value': 'director-plan/v1'},
                    {'path': '/result/brief', 'value': {'story_intent': '等待结束后的平静承认', 'total_duration': 8}}]}))
                assert saved['ok'] and saved['provisional'], saved
                catalog = json.loads(harness.call('kanban_read_result', {'task_id': task, 'draft': True}))
                assert catalog['ok'] and catalog['version'] == saved['version'], catalog
                draft = directory / 'drafts' / (task + '.json')
                original = draft.read_bytes()
                rejected = json.loads(harness.call('kanban_save_draft', {'board': 'other-board', 'draft_version': saved['version'],
                    'changes': [{'path': '/result/brief/story_intent', 'value': '错误项目'}]}))
                assert rejected.get('error') and draft.read_bytes() == original, rejected
                with closing(connect(board=board)) as conn:
                    assert kb.get_task(conn, task).status == 'running'
                    assert conn.execute('SELECT COUNT(*) FROM tasks').fetchone()[0] == 1
                    kb.block_task(conn, task, reason='test-stop', kind='capability', expected_run_id=claim.current_run_id)
                before = harness.provider_calls
                try:
                    harness.call('kanban_save_draft', {'draft_version': saved['version'], 'changes': []})
                    raise AssertionError('Stopped worker called provider')
                except SystemExit:
                    pass
                assert harness.provider_calls == before and draft.read_bytes() == original
                clear_current_thread_interrupt()
                # The real execution middleware must diagnose missing capabilities
                # before any provider call, not ask a department to rewrite content.
                with closing(connect(board=board)) as conn:
                    missing = kb.create_task(conn, title='缺工具预检', assignee='gaffer', project_id=project, board=board,
                                             body='task_kind: video_prompt\ndepartment_projection: lighting/v1')
                    with conn:
                        conn.execute("UPDATE tasks SET status='ready' WHERE id=?", (missing,))
                    missing_claim = kb.claim_task(conn, missing)
                os.environ.update(HERMES_KANBAN_TASK=missing, HERMES_KANBAN_RUN_ID=str(missing_claim.current_run_id))
                unavailable = NativeModelHarness('missing-' + mode)
                unavailable.agent.tools = []
                unavailable.agent.valid_tool_names = set()
                try:
                    unavailable.call('kanban_save_draft', {'draft_version': '', 'changes': []})
                    raise AssertionError('Missing capabilities did not stop before provider')
                except SystemExit:
                    pass
                assert unavailable.provider_calls == 0
                report = json.loads((directory / 'delivery-diagnostics' / (missing + '.json')).read_text(encoding='utf-8'))
                assert report['issues'][0]['code'] == 'tool_unavailable' and report['stopped']
                with closing(connect(board=board)) as conn:
                    assert kb.get_task(conn, missing).status == 'blocked'
            finally:
                clear_current_thread_interrupt()
                for key in ('HERMES_KANBAN_TASK', 'HERMES_KANBAN_BOARD', 'HERMES_KANBAN_RUN_ID'):
                    os.environ.pop(key, None)
    model_tools._clear_tool_defs_cache()
    print('PASS: real selected tools -> provider boundary -> tool validator -> scoped dispatch -> draft disk, search on/off, last-save, stopped-worker and missing-capability protection')
