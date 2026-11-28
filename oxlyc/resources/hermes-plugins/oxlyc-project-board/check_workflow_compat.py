"""Exercise plugin tools and no-progress protection on a disposable native board."""
from contextlib import closing
import hashlib
import json
import os
import time
from types import SimpleNamespace


def native_retry_call():
    """Use real Hermes provider-boundary AND response-retry phases, no network.
    A truncated tool response bypasses post_api_request in this real path.
    This is intentionally not a direct invocation of our protection callback.
    """
    from agent.turn_api_call import perform_api_call
    from agent.turn_response_check import check_api_response
    from agent.turn_retry_state import TurnRetryState
    from agent.transports.chat_completions import ChatCompletionsTransport
    from openai.types.chat import ChatCompletion
    response = ChatCompletion(id='test-truncated', created=1, model='local-test', object='chat.completion', choices=[{
        'index':0, 'finish_reason':'length', 'message':{'role':'assistant', 'content':None, 'tool_calls':[
            {'id':'call-incomplete', 'type':'function', 'function':{'name':'kanban_save_draft','arguments':'{"changes":['}}]}}])
    transport = ChatCompletionsTransport()
    provider_calls = []
    def assembled_response(request, **kwargs):
        provider_calls.append(request)
        return response
    agent = SimpleNamespace(base_url='', provider='custom', model='local-test', api_mode='chat_completions',
        session_id='native-retry-test', platform='test', _disable_streaming=False, _has_stream_consumers=lambda:True,
        _interruptible_streaming_api_call=assembled_response, _has_pending_redirect=lambda:False,
        thinking_callback=None, quiet_mode=True, verbose_logging=False, _get_transport=lambda:transport,
        _should_treat_stop_as_truncated=lambda *args:False, context_compressor=None, log_prefix='',
        _vprint=lambda *args, **kwargs:None, _buffer_vprint=lambda *args:None, max_tokens=2048,
        _requested_output_cap_from_api_kwargs=lambda request:request.get('max_tokens'))
    retry = TurnRetryState()
    def call():
        request = {'model':'local-test','messages':[{'role':'user','content':'保存当前 CUT'}], 'max_tokens':2048}
        api = perform_api_call(agent, api_kwargs=request, _original_api_kwargs=request, _llm_middleware_trace=[],
            _moa_prepared_request=None, _retry=retry, thinking_spinner=None, retry_count=0, api_call_count=1,
            api_request_id='fake-request', effective_task_id='retry-test', turn_id='test', interrupted=False)
        assert api.response is response, 'Execution middleware must return the original assembled response'
        checked = check_api_response(agent, response=api.response, _retry=retry, thinking_spinner=None,
            messages=request['messages'], api_messages=request['messages'], api_kwargs=request, active_system_prompt='',
            conversation_history=[], finish_reason=None, retry_count=0, max_retries=3, compression_attempts=0,
            max_compression_attempts=2, length_continue_retries=0, truncated_response_parts=[],
            truncated_tool_call_retries=0, current_turn_user_idx=0, api_call_count=1, api_request_id='fake-request',
            api_start_time=time.time(), effective_task_id='retry-test', turn_id='test',
            _preflight_compression_blocked=False, _last_preflight_pressure=None)
        assert checked.action == 'continue', 'Must exercise actual retry BEFORE response intake/post_api_request'
    return call, provider_calls


def check_workflow(root):
    from hermes_cli import kanban_db as kb
    from hermes_cli.kanban_db_connect import connect
    from hermes_cli.lifecycle import invoke_hook
    from tools.interrupt import is_interrupted, clear_current_thread_interrupt
    from tools.registry import registry
    from tools.kanban_tools import _handle_show
    project = 'workflow-compat'
    board = 'oxlyc-' + hashlib.sha256(project.encode()).hexdigest()[:20]
    kb.create_board(board, project_id=project, default_workdir=str(root))
    with closing(connect(board=board)) as conn:
        task = kb.create_task(conn, title='分段保存与无进展保护', assignee='cinematographer', project_id=project, board=board,
                              body='task_kind: video_prompt\ndepartment_projection: cinematographer/v1')
        with conn:
            conn.execute("UPDATE tasks SET status='ready' WHERE id=?", (task,))
        claim = kb.claim_task(conn, task)
    os.environ.update(HERMES_KANBAN_TASK=task, HERMES_KANBAN_BOARD=board, HERMES_KANBAN_RUN_ID=str(claim.current_run_id))
    try:
        shown = invoke_hook('transform_tool_result', tool_name='kanban_show', args={'task_id': task}, result=_handle_show({'task_id': task, 'board': board}), session_id='workflow')
        assert json.loads(next(v for v in shown if isinstance(v, str)))['draft_progress']['tool'] == 'kanban_save_draft'
        saved = json.loads(registry.dispatch('kanban_save_draft', {'draft_version': '', 'changes': [
            {'path': '/result/schema', 'value': 'cinematography-handoff/v2'}, {'path': '/result/cuts', 'value': []}]}))
        assert saved['ok'], saved
        retry_call, actual_provider_calls = native_retry_call()
        retry_call()
        invoke_hook('post_api_request', finish_reason='length')
        with closing(connect(board=board)) as conn:
            assert kb.get_task(conn, task).status == 'running', 'Late observer must not double-count the same response'
        assert not is_interrupted()
        saved = json.loads(registry.dispatch('kanban_save_draft', {'draft_version': saved['version'], 'changes': [
            {'path': '/result/cuts/-', 'value': {'cut_id': 'CUT-1', 'duration': 4, 'plan': '固定机位/locked-off shot，保留完整表演。'}}]}))
        assert saved['ok'], saved
        retry_call()
        assert not is_interrupted(), 'Saved progress must reset the truncation counter'
        retry_call()
        # Check the actual next-request boundary, not only the interrupt flag.
        try:
            retry_call()
            raise AssertionError('Parked worker was allowed to call provider again')
        except SystemExit:
            pass
        assert len(actual_provider_calls) == 3, 'No fourth request after two truncations without a new draft'
        with closing(connect(board=board)) as conn:
            actual = kb.get_task(conn, task)
            assert actual.status == 'blocked' and actual.block_kind == 'capability' and not actual.result
        report = json.loads((root / 'kanban' / 'boards' / board / 'delivery-diagnostics' / (task + '.json')).read_text(encoding='utf-8'))
        assert report['draftSaved'] and report['stopped'] and '工具参数格式错误或不完整' in report['summary']
        assert report['issues'][0]['code'] == 'tool_arguments_invalid'
        catalog = json.loads(registry.dispatch('kanban_read_result', {'task_id': task, 'draft': True}))
        assert catalog['ok'] and catalog['version'] == saved['version']
        assert '/result/cuts' in [s['section'] for s in catalog['sections']]
        refused = json.loads(registry.dispatch('kanban_save_draft', {'draft_version': saved['version'], 'changes': [{'path': '/result/status', 'value': 'complete'}]}))
        assert not refused['ok'], 'A stopped worker must not save new progress'
    finally:
        clear_current_thread_interrupt()
        for key in ('HERMES_KANBAN_TASK', 'HERMES_KANBAN_BOARD', 'HERMES_KANBAN_RUN_ID'):
            os.environ.pop(key, None)
    print('PASS: real Hermes provider/response-retry phases catch truncation before post_api_request; progress resets budget; no next provider call, drafts preserved')


def check_staged_final(board, fixture, reject_empty_frame=False, broken_envelopes=False):
    """Assemble both actual prompt variants via model-facing tools and complete.
    The caller provides a disposable complete graph; no provider is involved."""
    from hermes_cli import kanban_db as kb
    from hermes_cli.kanban_db_connect import connect
    original = next(task for task in fixture['tasks'] if task['id'] == 't_final')
    value = json.loads(original['result'])
    with closing(connect(board=board)) as conn:
        with conn:
            conn.execute("UPDATE tasks SET status='ready' WHERE id='t_final'")
        claimed = kb.claim_task(conn, 't_final')
    os.environ.update(HERMES_KANBAN_TASK='t_final', HERMES_KANBAN_BOARD=board, HERMES_KANBAN_RUN_ID=str(claimed.current_run_id))
    try:
        from check_tool_surface_compat import NativeModelHarness
        from check_tool_envelope_compat import BrokenEnvelopeHarness
        harness = (BrokenEnvelopeHarness if broken_envelopes else NativeModelHarness)('staged-final')
        harness.call('kanban_show', {'task_id': 't_final'})
        fields = [{'path': '/result/' + k, 'value': v} for k, v in value.items() if k != 'variants']
        fields += [{'path': '/metadata/' + k, 'value': v} for k, v in original['runs'][0]['metadata'].items() if k != 'worker_session_id']
        fields.append({'path': '/result/variants', 'value': {'15s': [], '30s': []}})
        catalog = json.loads(harness.call('kanban_read_result', {'task_id': 't_final', 'draft': True}))
        version = catalog['version'] if catalog.get('ok') else ''
        # Exercise several small calls rather than one artificially huge submission.
        for change in fields:
            saved = json.loads(harness.call('kanban_save_draft', {'draft_version': version, 'changes': [change]}))
            assert saved['ok'], saved
            version = saved['version']
        if broken_envelopes:
            # Repairing syntax never bypasses native version/path guards. Each
            # attempt gets exactly one synthetic provider call, not a paid retry.
            for bad in (
                {'draft_version': '', 'changes': [{'path': '/result/variants', 'value': {}}]},
                {'draft_version': version, 'changes': [{'path': '/metadata/worker_session_id', 'value': 'forged'}]},
            ):
                before = harness.provider_calls
                refused = json.loads(harness.call('kanban_save_draft', bad))
                assert not refused.get('ok') and refused.get('error'), refused
                assert harness.provider_calls == before + 1
                unchanged = json.loads(harness.call('kanban_read_result', {'task_id': 't_final', 'draft': True}))
                assert unchanged['ok'] and unchanged['version'] == version, unchanged
        for variant in ('15s', '30s'):
            for unit in value['variants'][variant]:
                saved = json.loads(harness.call('kanban_save_draft', {'draft_version': version, 'changes': [
                    {'path': '/result/variants/' + variant + '/-', 'value': unit}]}))
                assert saved['ok'], saved
                version = saved['version']
        if reject_empty_frame:
            original_prompt = value['variants']['15s'][0]['prompt']
            prefix, rest = original_prompt.split('首帧与场面调度 / FIRST FRAME AND SPATIAL BLOCKING\n', 1)
            _, suffix = rest.split('\n\n镜头形式 / FORMAT MODE', 1)
            bad_prompt = prefix + '首帧与场面调度 / FIRST FRAME AND SPATIAL BLOCKING\n待补充\n\n镜头形式 / FORMAT MODE' + suffix
            saved = json.loads(harness.call('kanban_save_draft', {'draft_version': version, 'changes': [
                {'path': '/result/variants/15s/0/prompt', 'value': bad_prompt}]}))
            assert saved['ok'], saved
            rejected = harness.call('kanban_complete', {'task_id': 't_final', 'result': saved['complete_result']})
            assert 'video_prompt_missing_content' in rejected and not json.loads(rejected).get('ok'), rejected
            with closing(connect(board=board)) as conn:
                assert kb.get_task(conn, 't_final').status == 'running', 'First repair should not redispatch or park'
                assert conn.execute('SELECT COUNT(*) FROM tasks').fetchone()[0] == len(fixture['tasks'])
            catalog = json.loads(harness.call('kanban_read_result', {'task_id': 't_final', 'draft': True}))
            assert catalog['ok'], catalog
            saved = json.loads(harness.call('kanban_save_draft', {'draft_version': catalog['version'], 'changes': [
                {'path': '/result/variants/15s/0/prompt', 'value': original_prompt}]}))
            assert saved['ok'], saved
        result = harness.call('kanban_complete', {'task_id': 't_final', 'result': saved['complete_result']})
        assert json.loads(result).get('ok'), result
        if broken_envelopes:
            assert harness.broken_saves >= 2
            print('PASS: real Hermes malformed save envelopes repaired without rewriting inner arguments; native completion still validates full final delivery')
        with closing(connect(board=board)) as conn:
            actual = kb.get_task(conn, 't_final')
            assert actual.status == 'done'
            final = json.loads(actual.result)
            for variant in ('15s', '30s'):
                assert len(final['variants'][variant]) == len(value['variants'][variant])
                assert final['variants'][variant][0]['prompt'] == value['variants'][variant][0]['prompt']
    finally:
        for key in ('HERMES_KANBAN_TASK', 'HERMES_KANBAN_BOARD', 'HERMES_KANBAN_RUN_ID'):
            os.environ.pop(key, None)
    print('PASS: staged 15s/30s final assembled losslessly and accepted by real native completion through the full delivery gate')


def check_screen_delivery(root, fixture, typed_mode=None, strict=False):
    """New-policy submission, local repair and exact screen-space preservation."""
    import copy
    from hermes_cli import kanban_db as kb
    from hermes_cli.kanban_db_connect import connect
    project = 'screen-space-compat' + ('-typed-' + typed_mode if typed_mode else '') + ('-strict' if strict else '')
    board = 'oxlyc-' + hashlib.sha256(project.encode()).hexdigest()[:20]
    kb.create_board(board, project_id=project, default_workdir=str(root))
    case = copy.deepcopy(fixture)
    root_task = next(t for t in case['tasks'] if t['id'] == 't_root')
    plan = json.loads(root_task['result'])
    plan['brief']['delivery_policy'] = 'delivery-first/v1'
    plan['brief']['blocking_plan'] = {'schema': 'actor-blocking/v1', 'scenes': [{'scene_id': '月台',
        'geography': '月台钟位于雨棚下', 'actors': [
            {'actor': '林夏', 'position': '月台钟旁', 'facing': '朝轨道', 'gaze': '钟面'},
            {'actor': '不入画的测试人物', 'position': '雨棚另一端', 'facing': '朝出口', 'gaze': '手表'},
        ]}], 'changes': []}
    root_task['result'] = json.dumps(plan, ensure_ascii=False)
    root_task['body'] = 'stage: root_orchestration\nplan_gate: director-plan/v1\ntask_kind: video_prompt\ndelivery_policy: delivery-first/v1'
    final = next(t for t in case['tasks'] if t['id'] == 't_final')
    final['body'] += '\ndelivery_policy: delivery-first/v1\nexpected_schema: final-video-prompts/v2'
    if typed_mode:
        from check_prompt_unit_compat import prepare_case
        prepare_case(case)
    if strict:
        strict_plan = json.loads(root_task['result'])
        strict_plan['brief'].pop('delivery_policy', None)
        strict_plan['brief'].pop('blocking_plan', None)
        root_task['result'] = json.dumps(strict_plan, ensure_ascii=False)
        root_task['body'] = root_task['body'].replace('\ndelivery_policy: delivery-first/v1', '')
        final['body'] = final['body'].replace('\ndelivery_policy: delivery-first/v1', '') + '\ngeneration_policy: performance-first/v1'
    with closing(connect(board=board)) as conn, conn:
        for task in case['tasks']:
            conn.execute('INSERT INTO tasks(id,title,body,assignee,status,result,project_id,created_at) VALUES(?,?,?,?,?,?,?,?)',
                         (task['id'], task['title'], task.get('body'), task['assignee'], 'done', task['result'], project, 1))
            for run in task['runs']:
                conn.execute('INSERT INTO task_runs(task_id,profile,status,outcome,metadata,started_at,ended_at) VALUES(?,?,?,?,?,?,?)',
                             (task['id'], run['profile'], run['status'], run['outcome'], json.dumps(run['metadata']), 1, 2))
        for link in case['links']:
            conn.execute('INSERT INTO task_links(parent_id,child_id) VALUES(?,?)', (link['parent_id'], link['child_id']))
    if typed_mode:
        from check_prompt_unit_compat import check_typed_final
        check_typed_final(board, case, typed_mode, strict=strict)
    else:
        check_staged_final(board, case, reject_empty_frame=True, broken_envelopes=True)
    with closing(connect(board=board)) as conn:
        actual = json.loads(kb.get_task(conn, 't_final').result)
        if not strict:
            assert actual['blocking_plan'] == plan['brief']['blocking_plan'], 'World continuity must survive internally'
        assert all('不入画的测试人物' not in u['prompt'] for units in actual['variants'].values() for u in units)
    print('PASS: screen-space final keeps internal continuity out of prompts; missing first frame is repaired in-place without redispatch')
    # Pass the actual completed native records to the desktop export test,
    # rather than testing export against a separately fabricated final result.
    from tools.kanban_tools import _handle_show
    shows = {task['id']: json.loads(_handle_show({'task_id': task['id'], 'board': board})) for task in case['tasks']}
    return {'boardId': board, 'projectId': project, 'tasks': [shown['task'] for shown in shows.values()], 'shows': shows}
