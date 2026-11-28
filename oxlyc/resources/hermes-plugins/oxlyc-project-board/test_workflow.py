"""Small, long, interrupted and concurrent deliveries; no Hermes or model required."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sqlite3
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('workflow_test', Path(__file__).with_name('crew_workflow.py'))
workflow = importlib.util.module_from_spec(spec)
spec.loader.exec_module(workflow)


class WorkflowTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='剧组 分段交付-')
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.board = 'oxlyc-' + hashlib.sha256('project-a'.encode()).hexdigest()[:20]
        self.directory = self.root / 'kanban' / 'boards' / self.board
        self.directory.mkdir(parents=True)
        (self.directory / 'board.json').write_text(json.dumps({'project_id': 'project-a'}), encoding='utf-8')
        self.database = self.directory / 'kanban.db'
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute('CREATE TABLE tasks(id TEXT,status TEXT,current_run_id INTEGER,project_id TEXT,result TEXT,assignee TEXT,body TEXT)')
            conn.execute("INSERT INTO tasks VALUES('t_worker','running',7,'project-a',NULL,'cinematographer','task_kind: video_prompt')")
            conn.execute('CREATE TABLE task_links(parent_id TEXT,child_id TEXT)')
        env = patch.dict(os.environ, {'HERMES_KANBAN_BOARD': self.board, 'HERMES_KANBAN_TASK': 't_worker', 'HERMES_KANBAN_RUN_ID': '7'}, clear=True)
        env.start(); self.addCleanup(env.stop)

    def save(self, version, changes):
        return workflow.save_progress(self.root, {'draft_version': version, 'changes': changes})

    def test_long_delivery_is_lossless_provisional_and_readable_as_existing_completion_patch(self):
        saved = self.save('', [{'path': '/result/schema', 'value': 'cinematography-handoff/v2'}, {'path': '/result/cuts', 'value': []}])
        expected = []
        for i in range(25):
            cut = {'cut_id': f'CUT-{i+1}', 'duration': 4, 'plan': '保留演员原文与中文/English 专业词。' * 120}
            expected.append(cut)
            saved = self.save(saved['version'], [{'path': '/result/cuts/-', 'value': cut}])
        value = workflow.revisions.patch_draft(self.directory, 't_worker', saved['complete_result'])
        self.assertEqual(value['result']['cuts'], expected)
        self.assertTrue(saved['provisional'])
        with closing(sqlite3.connect(self.database)) as conn:
            self.assertEqual(conn.execute('SELECT status,result FROM tasks').fetchone(), ('running', None))
        # A new process reads the same file/version; no recreation of earlier prose.
        spec2 = importlib.util.spec_from_file_location('workflow_resumed', Path(__file__).with_name('crew_workflow.py'))
        resumed = importlib.util.module_from_spec(spec2); spec2.loader.exec_module(resumed)
        result = resumed.save_progress(self.root, {'draft_version': saved['version'], 'changes': [{'path': '/result/cuts/24/plan', 'value': '仅修最后一个镜头'}]})
        updated = resumed.revisions.patch_draft(self.directory, 't_worker', result['complete_result'])
        self.assertEqual(updated['result']['cuts'][:24], expected[:24])
        self.assertEqual(updated['result']['cuts'][24]['plan'], '仅修最后一个镜头')

    def test_stale_retry_and_parallel_append_never_duplicate_or_overwrite(self):
        first = self.save('', [{'path': '/result/cuts', 'value': []}])
        def attempt(i):
            try:
                return self.save(first['version'], [{'path': '/result/cuts/-', 'value': {'cut_id': str(i)}}])['ok']
            except ValueError:
                return False
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(attempt, [1, 2]))
        self.assertEqual(sorted(results), [False, True])
        value = json.loads(workflow.revisions.draft_path(self.directory, 't_worker').read_text(encoding='utf-8'))
        self.assertEqual(len(value['result']['cuts']), 1)
        with self.assertRaises(ValueError):
            self.save('', [{'path': '/result/cuts', 'value': []}])

    def test_stopped_stale_run_foreign_task_and_wrong_project_cannot_write(self):
        for field, bad, original in [('status', 'blocked', 'running'), ('current_run_id', 8, 7), ('project_id', 'other', 'project-a')]:
            with closing(sqlite3.connect(self.database)) as conn, conn:
                conn.execute('UPDATE tasks SET ' + field + '=?', (bad,))
            with self.assertRaises(ValueError):
                self.save('', [{'path': '/result/schema', 'value': 'test'}])
            with closing(sqlite3.connect(self.database)) as conn, conn:
                conn.execute('UPDATE tasks SET ' + field + '=?', (original,))
        for extra in [{'task_id': 'other'}, {'board': 'old-board'}]:
            with self.assertRaises(ValueError):
                workflow.save_progress(self.root, {'draft_version': '', 'changes': [{'path': '/result/schema', 'value': 'test'}], **extra})
        self.assertFalse((self.directory / 'drafts').exists())

    def test_invalid_or_oversized_changes_leave_last_good_draft_unchanged(self):
        first = self.save('', [{'path': '/result/cuts', 'value': []}])
        file = workflow.revisions.draft_path(self.directory, 't_worker')
        before = file.read_bytes()
        for changes in [[{'path': '/result/missing/0', 'value': 'x'}], [{'path': '/metadata/worker_session_id', 'value': 'fake'}],
                        [{'path': '/result/__proto__', 'value': {}}], [{'path': '/result/cuts/-', 'value': '大' * 25000}],
                        [{'path': '/result/cuts/-', 'value': float('nan')}]]:
            with self.assertRaises(ValueError):
                self.save(first['version'], changes)
            self.assertEqual(file.read_bytes(), before)

    def test_model_boundary_preserves_normal_calls_and_never_calls_provider_for_stopped_worker(self):
        calls = []
        request = {'messages': ['original'], 'model': 'unchanged'}
        response = object()
        def provider(value):
            calls.append(value)
            return response
        self.assertIs(workflow.execute_model(self.root, request, provider), response)
        self.assertIs(calls[0], request)
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET status='blocked'")
        with self.assertRaises(SystemExit):
            workflow.execute_model(self.root, request, provider)
        self.assertEqual(len(calls), 1)
        os.environ.pop('HERMES_KANBAN_TASK')
        self.assertIs(workflow.execute_model(self.root, request, provider), response)
        self.assertEqual(len(calls), 2)

    def test_finish_reason_uses_metadata_not_content_and_does_not_consume_streams(self):
        cases = [({'choices':[{'finish_reason':'length'}]}, 'length'),
                 (SimpleNamespace(choices=[SimpleNamespace(finish_reason='length')]), 'length'),
                 ({'stop_reason':'max_tokens'}, 'length'), ({'stopReason':'max_tokens'}, 'length'),
                 (SimpleNamespace(finish_reason='length'), 'length'),
                 ({'status':'incomplete','incomplete_details':{'reason':'max_output_tokens'}}, 'length'),
                 (SimpleNamespace(status='incomplete',incomplete_details=SimpleNamespace(reason='max_output_tokens')), 'length'),
                 ({'status':'completed'}, 'stop'), ({'status':'incomplete','incomplete_details':{'reason':'content_filter'}}, None),
                 ({'choices':[{'finish_reason':'stop','message':{'content':'length max_tokens'}}]}, 'stop'),
                 (None, None), ({'choices':[]}, None)]
        for response, reason in cases:
            with self.subTest(response=response):
                self.assertEqual(workflow.response_finish_reason(response), reason)
        consumed = []
        def future_stream():
            consumed.append(True)
            yield {'finish_reason':'length'}
        stream = future_stream()
        self.assertIsNone(workflow.response_finish_reason(stream))
        self.assertEqual(consumed, [])

    def test_every_raw_response_is_observed_once_and_progress_resets_only_its_run(self):
        progress = self.directory/'submission-attempts/t_worker-7.model-progress.json'
        def call(reason):
            response = {'choices':[{'finish_reason':reason}]}
            self.assertIs(workflow.execute_model(self.root, {}, lambda request: response), response)
            return json.loads(progress.read_text(encoding='utf-8'))['length_failures']
        self.assertEqual(call('length'), 1)
        self.assertEqual(call('tool_calls'), 0)
        self.assertEqual(call('length'), 1)
        self.save('', [{'path':'/result/cuts','value':[{'plan':'人物缓慢转头，完整保留表演'}]}])
        self.assertEqual(call('length'), 1)
        self.assertEqual(call('stop'), 0)
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET current_run_id=8")
        os.environ['HERMES_KANBAN_RUN_ID'] = '8'
        response = {'stop_reason':'max_tokens'}
        self.assertIs(workflow.execute_model(self.root, {}, lambda request: response), response)
        self.assertEqual(json.loads((progress.parent/'t_worker-8.model-progress.json').read_text(encoding='utf-8'))['length_failures'], 1)
        self.assertEqual(json.loads(progress.read_text(encoding='utf-8'))['length_failures'], 0)

    def test_observer_failure_does_not_repeat_provider_or_mutate_response(self):
        response, calls = {'choices':[{'finish_reason':'stop'}]}, []
        def provider(request):
            calls.append(request)
            return response
        with patch.object(workflow, 'observe_model_progress', side_effect=OSError('private details')):
            with self.assertLogs(workflow.__name__, level='WARNING') as logs:
                self.assertIs(workflow.execute_model(self.root, {}, provider), response)
        self.assertEqual(len(calls), 1)
        self.assertNotIn('private details', ''.join(logs.output))

    def test_empty_scaffolding_and_metadata_do_not_reset_protection(self):
        with patch.object(workflow, 'park_worker') as parked:
            workflow.observe_model_progress(self.root, 'length')
            self.save('', [{'path': '/result/cuts', 'value': []}, {'path': '/metadata/note', 'value': '已经努力工作'}])
            workflow.observe_model_progress(self.root, 'length')
            parked.assert_called_once()

    def test_root_successful_tool_loops_are_bounded_and_real_work_resets_idle(self):
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET assignee='film-director',body='task_kind: video_prompt\nstage: root_orchestration'")
        with patch.object(workflow, 'park_worker') as parked:
            for _ in range(workflow.IDLE_REQUEST_LIMIT - 1):
                workflow.observe_model_progress(self.root, 'tool_calls')
            parked.assert_not_called()
            saved = self.save('', [{'path': '/result/brief', 'value': {'story_intent': '用短促的告别呈现关系的终结', 'total_duration': 8}}])
            self.assertEqual(saved['checkpoint']['stage'], 'performance')
            workflow.observe_model_progress(self.root, 'tool_calls')
            for _ in range(workflow.IDLE_REQUEST_LIMIT - 1):
                workflow.observe_model_progress(self.root, 'tool_calls')
            parked.assert_not_called()
            workflow.observe_model_progress(self.root, 'tool_calls')
            parked.assert_called_once()

    def test_save_uses_native_wrapper_without_changing_the_execution_tool_table(self):
        request = {'model': 'deepseek-flash', 'messages': [{'role': 'system', 'content': '用户规则'}],
                   'tools': [{'type': 'function', 'function': {'name': name}} for name in ('kanban_show', 'kanban_complete', 'tool_call')]}
        original = json.dumps(request)
        requests = []
        raw = [{'function': {'name': name}} for name in ('kanban_save_draft', 'kanban_read_result')]
        with patch.object(workflow.checkpoint, 'kanban_catalog', return_value=(raw, {'kanban_save_draft', 'kanban_read_result'})):
            workflow.execute_model(self.root, request, lambda req: requests.append(req) or {'choices':[{'finish_reason':'tool_calls'}]},
                base_url='https://api.deepseek.com/v1', api_mode='chat_completions', api_call_count=1)
        self.assertEqual(json.dumps(request), original)
        self.assertIs(requests[0]['tools'], request['tools'])
        self.assertNotIn('kanban_save_draft', [t['function']['name'] for t in requests[0]['tools']])
        self.assertEqual(requests[0]['max_tokens'], 65536)
        self.assertIn('用户规则', requests[0]['messages'][0]['content'])
        ctx = workflow.worker_context(self.root)
        self.assertEqual(workflow.checkpoint.invocation(ctx, 'kanban_save_draft', {'draft_version': ''}),
            {'name': 'tool_call', 'arguments': {'calls': [{'name': 'kanban_save_draft', 'arguments': {'draft_version': ''}}]}})

    def test_missing_tool_capability_stops_before_provider_but_unbound_and_nonvideo_are_unchanged(self):
        request, calls = {'messages': [], 'tools': []}, []
        with patch.object(workflow, 'park_worker') as parked:
            with self.assertRaises(SystemExit):
                workflow.execute_model(self.root, request, lambda req: calls.append(req))
            self.assertEqual(calls, [])
            self.assertEqual(parked.call_args.kwargs['code'], 'tool_unavailable')
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET body='task_kind: asset_design'")
        workflow.execute_model(self.root, request, lambda req: calls.append(req))
        os.environ.pop('HERMES_KANBAN_TASK')
        workflow.execute_model(self.root, request, lambda req: calls.append(req))
        self.assertEqual(calls, [request, request])

    def test_direct_tools_and_nonchat_transports_keep_native_shapes(self):
        names = ('kanban_show', 'kanban_complete', 'kanban_save_draft', 'kanban_read_result')
        cases = [({'messages': [], 'system': [{'type': 'text', 'text': '保留规则'}], 'tools': [{'name': n, 'input_schema': {}} for n in names]}, 'anthropic_messages'),
                 ({'input': '保留用户输入', 'instructions': '保留规则', 'tools': [{'type': 'function', 'name': n} for n in names]}, 'codex_responses')]
        for request, mode in cases:
            before = json.dumps(request)
            value = workflow.checkpoint.prepare(request, workflow.worker_context(self.root), {}, {}, workflow.SAVE_SCHEMA, {}, api_mode=mode)
            self.assertIs(value['tools'], request['tools'])
            self.assertEqual(json.dumps(request), before)
            self.assertNotIn('messages', value) if 'input' in request else self.assertEqual(value['messages'], [])
            self.assertEqual(workflow.checkpoint.invocation(workflow.worker_context(self.root), 'kanban_save_draft', {}), {'name': 'kanban_save_draft', 'arguments': {}})

    def test_preflight_recognizes_structured_and_line_task_envelopes(self):
        structured = json.dumps({'schema': 'crew-final-task/v1', 'stage': 'final_synthesis',
                                 'crew_brief': {'task_kind': 'video_prompt'}})
        for body in (structured, structured + '\ndelivery_policy: delivery-first/v1',
                     'stage: final_synthesis\ntask_kind: video_prompt'):
            with self.subTest(body=body):
                task = {'assignee': 'film-director', 'body': body}
                self.assertTrue(workflow.is_video_task(task))
                with closing(sqlite3.connect(self.database)) as conn, conn:
                    conn.execute("UPDATE tasks SET assignee='film-director',body=?", (body,))
                with patch.object(workflow, 'park_worker') as parked:
                    with self.assertRaises(SystemExit):
                        workflow.execute_model(self.root, {'messages': [], 'tools': []}, lambda _: self.fail('缺工具不能请求模型'))
                    self.assertEqual(parked.call_args.kwargs['code'], 'tool_unavailable')
        self.assertFalse(workflow.is_video_task({'assignee': 'film-director', 'body': '用户剧本正文\n' + structured}))

    def test_unreadable_draft_does_not_silently_bypass_preflight_or_request_model(self):
        ctx = workflow.worker_context(self.root)
        file = workflow.revisions.draft_path(ctx['directory'], ctx['task_id'])
        file.parent.mkdir(parents=True)
        file.write_text('{"result":', encoding='utf-8')
        before = file.read_bytes()
        with patch.object(workflow, 'park_worker') as parked:
            with self.assertRaises(SystemExit):
                workflow.execute_model(self.root, {'messages': [], 'tools': []}, lambda _: self.fail('损坏状态不能绕过检查去调用模型'))
            self.assertEqual(parked.call_args.kwargs['code'], 'delivery_preflight_failed')
        self.assertEqual(file.read_bytes(), before)

    def test_preparation_credit_is_unique_capped_and_not_creative_progress(self):
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET assignee='film-director',body='task_kind: video_prompt\nstage: root_orchestration'")
        ctx = workflow.worker_context(self.root)
        with closing(sqlite3.connect(self.database)) as conn:
            task = workflow.current_worker(conn, ctx)
        for _ in range(20):
            workflow.record_preparation(self.root, 'skill_view', {}, {'success': True, 'content': '同一份专业资料'})
            workflow.record_preparation(self.root, 'wiki_read_page', {}, {'ok': False, 'error': '失败', 'content': '不能计数'})
        self.assertEqual(workflow.idle_request_limit(self.root, ctx, task), workflow.IDLE_REQUEST_LIMIT + 1)
        for i in range(30):
            workflow.record_preparation(self.root, 'skill_view', {}, {'success': True, 'content': f'资料{i}'})
        self.assertEqual(workflow.idle_request_limit(self.root, ctx, task), workflow.IDLE_REQUEST_LIMIT + 12)
        self.assertFalse(workflow.revisions.draft_path(self.directory, ctx['task_id']).exists())
        self.save('', [{'path': '/result/brief', 'value': {'story_intent': '完整的告别'}}])
        workflow.observe_model_progress(self.root, 'tool_calls')
        self.assertEqual(workflow.idle_request_limit(self.root, ctx, task), workflow.IDLE_REQUEST_LIMIT)

    def test_last_preparation_read_can_finish_but_repeat_read_cannot_buy_unlimited_requests(self):
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET assignee='film-director',body='task_kind: video_prompt\nstage: root_orchestration'")
        response = {'choices': [{'finish_reason': 'tool_calls', 'message': {'tool_calls': [{'function': {'name': 'skill_view'}}]}}]}
        with patch.object(workflow, 'park_worker') as parked:
            for _ in range(workflow.IDLE_REQUEST_LIMIT - 1):
                workflow.observe_model_progress(self.root, 'tool_calls')
            workflow.execute_model(self.root, {}, lambda _: response)
            workflow.record_preparation(self.root, 'skill_view', {}, {'success': True, 'content': '本阶段资料'})
            workflow.execute_model(self.root, {}, lambda _: response)
            workflow.record_preparation(self.root, 'skill_view', {}, {'success': True, 'content': '本阶段资料'})
            parked.assert_not_called()
            with self.assertRaises(SystemExit):
                workflow.execute_model(self.root, {}, lambda _: self.fail('不应有额外付费请求'))
            parked.assert_called_once()

    def test_known_budget_retry_and_unknown_provider_preserve_explicit_settings(self):
        ctx = {'directory': self.directory, 'task_id': 't_worker', 'run_id': 7}
        meta = {'base_url': 'https://api.deepseek.com/v1', 'api_mode': 'chat_completions', 'api_call_count': 90}
        cp = workflow.checkpoint
        request = {'model': 'deepseek-flash'}
        self.assertEqual(cp.budget_request(request, ctx, **meta)['max_tokens'], 65536)
        self.assertEqual(cp.budget_request({**request, 'max_tokens': 8192}, ctx, **meta)['max_tokens'], 65536)
        self.assertEqual(cp.budget_request({**request, 'max_tokens': 8192}, ctx, **{**meta, 'api_call_count': 91})['max_tokens'], 8192)
        explicit = {**request, 'extra_body': {'max_tokens': 4096}}
        self.assertIs(cp.budget_request(explicit, ctx, **meta), explicit)
        for overrides in ({'base_url':'https://relay.example/v1'}, {'api_mode':'anthropic_messages'}, {'base_url':'https://api.deepseek.com/anthropic'}):
            self.assertIs(cp.budget_request(request, ctx, **{**meta, **overrides}), request)

    def test_pending_last_chance_save_executes_but_empty_save_cannot_buy_more_model_calls(self):
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET assignee='film-director',body='task_kind: video_prompt\nstage: root_orchestration'")
        response = {'choices': [{'finish_reason': 'tool_calls', 'message': {'tool_calls': [
            {'function': {'name': 'kanban_save_draft'}}]}}]}
        with patch.object(workflow, 'park_worker') as parked:
            for _ in range(workflow.IDLE_REQUEST_LIMIT - 1):
                workflow.observe_model_progress(self.root, 'tool_calls')
            workflow.execute_model(self.root, {}, lambda req: response)
            parked.assert_not_called()  # Let the last permitted response's save execute.
            self.save('', [{'path': '/result/brief', 'value': {}}])
            calls = []
            with self.assertRaises(SystemExit):
                workflow.execute_model(self.root, {}, lambda req: calls.append(req))
            self.assertEqual(calls, [])
            parked.assert_called_once()

    def test_raw_truncation_usage_is_recorded_once_without_private_payload(self):
        ctx = {'directory': self.directory, 'task_id': 't_worker', 'run_id': 7}
        response = {'id': 'unique-test-response', 'usage': {'prompt_tokens': 20, 'completion_tokens': 30}, 'reasoning_content': 'private-thought'}
        request = {'model': 'test', 'max_tokens': 100, 'messages': [{'content':'private-script'}], 'api_key': 'private-key'}
        workflow.checkpoint.record_call(ctx, request, response, 'length', api_call_count=2)
        workflow.checkpoint.write_usage(ctx, {'input_tokens': 20, 'output_tokens': 30}, 'unique-test-response')
        rows = (self.directory / 'logs/t_worker.usage.jsonl').read_text().splitlines()
        self.assertEqual(len(rows), 1)
        telemetry = (self.directory / 'logs/t_worker.model-calls.jsonl').read_text()
        for secret in ('private-thought', 'private-script', 'private-key'):
            self.assertNotIn(secret, telemetry)
        self.assertEqual(json.loads(telemetry)['finish_reason'], 'length')
        workflow.checkpoint.record_call(ctx, {}, {}, None)
        last = json.loads((self.directory / 'logs/t_worker.model-calls.jsonl').read_text().splitlines()[-1])
        self.assertFalse(last['usage_available'])
        workflow.checkpoint.record_call(ctx, {'extra_body': {'max_tokens': 4000, 'secret': 'hidden'}}, {}, None)
        last = json.loads((self.directory / 'logs/t_worker.model-calls.jsonl').read_text().splitlines()[-1])
        self.assertEqual(last['extra_output_limit'], {'max_tokens': 4000})
        self.assertEqual(last['limit_source'], 'request')
        self.assertNotIn('hidden', json.dumps(last))

    def test_cache_usage_is_counted_once_and_telemetry_failure_does_not_disable_guard(self):
        ctx = workflow.worker_context(self.root)
        usage = {'input_tokens': 5, 'output_tokens': 7, 'cache_read_input_tokens': 100, 'cache_creation_input_tokens': 20}
        workflow.checkpoint.record_call(ctx, {}, {'id': 'messages-test', 'usage': usage}, 'stop')
        row = json.loads((self.directory / 'logs/t_worker.usage.jsonl').read_text())
        self.assertEqual((row['input_tokens'], row['total_tokens']), (125, 132))
        with patch.object(workflow.checkpoint, 'record_call', side_effect=OSError('disk')), patch.object(workflow, 'observe_model_progress') as observe:
            response = {'choices': [{'finish_reason': 'length'}]}
            self.assertIs(workflow.execute_model(self.root, {}, lambda _: response), response)
            observe.assert_called_once_with(self.root, finish_reason='length', pending_submission=False)

    def test_formal_parent_pointers_include_real_blocking_omitted_by_dispatch_and_no_unrelated_results(self):
        parent = {'brief': {'blocking_plan': {'scenes': ['实际站位']}, 'cut_plan': [1], 'performance_blocks': [2]}}
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("INSERT INTO tasks VALUES('t_root','done',NULL,'project-a',?,'film-director','')", (json.dumps(parent),))
            conn.execute("INSERT INTO tasks VALUES('t_unrelated','done',NULL,'other',?,'film-director','')", (json.dumps(parent),))
            conn.execute("INSERT INTO task_links VALUES('t_root','t_worker')")
        sources = workflow.task_sources(self.root, self.board, {'id': 't_worker'})
        self.assertEqual(len(sources), 1)
        self.assertEqual(sources[0]['task_id'], 't_root')
        self.assertIn('/brief/blocking_plan', sources[0]['critical_sections'])
        self.assertEqual(sources[0]['version'], workflow.revisions.digest(parent))

    def test_department_preparation_credit_is_bounded_and_same_hash_does_not_extend(self):
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET assignee='cinematographer',body='task_kind: video_prompt\nstage: department_handoff\ndepartment_projection: cinematographer/v1'")
        ctx = workflow.worker_context(self.root)
        with closing(sqlite3.connect(self.database)) as conn:
            task = workflow.current_worker(conn, ctx)
        for _ in range(10):
            workflow.record_preparation(self.root, 'skill_view', {}, {'success': True, 'content': 'same cinematography notes'})
        self.assertEqual(workflow.idle_request_limit(self.root, ctx, task), workflow.IDLE_REQUEST_LIMIT + 1)
        for i in range(20):
            workflow.record_preparation(self.root, 'skill_view', {}, {'success': True, 'content': f'notes-{i}'})
        self.assertEqual(workflow.idle_request_limit(self.root, ctx, task), workflow.IDLE_REQUEST_LIMIT + 6)

    def test_stage_effort_raises_only_for_final_or_hard_repair(self):
        cp = workflow.checkpoint
        low = {'model': 'x', 'reasoning_effort': 'low'}
        final_task = {'assignee': 'film-director', 'body': 'task_kind: video_prompt\nstage: final_synthesis'}
        self.assertEqual(cp.stage_effort(low, final_task, {})['reasoning_effort'], 'medium')
        repair_task = {'assignee': 'film-director', 'body': 'crew-repair-scope/v1 x\ntask_kind: video_prompt\nstage: director_revision'}
        self.assertEqual(cp.stage_effort(low, repair_task, {'length_failures': 1})['reasoning_effort'], 'medium')
        root = {'assignee': 'film-director', 'body': 'task_kind: video_prompt\nstage: root_orchestration'}
        self.assertIs(cp.stage_effort(low, root, {}), low)
        high = {'model': 'x', 'reasoning_effort': 'high'}
        self.assertIs(cp.stage_effort(high, final_task, {}), high)

    def test_structural_repairs_reset_idle_budget_but_empty_scaffolds_and_metadata_do_not(self):
        saved = self.save('', [{'path': '/result/brief', 'value': {'story_intent': '完整的告别',
            'references': [{'description': '月台文字设定'}]}}])
        workflow.observe_model_progress(self.root, 'tool_calls')
        progress = self.directory / 'submission-attempts/t_worker-7.model-progress.json'
        for _ in range(12):
            workflow.observe_model_progress(self.root, 'tool_calls')
        self.assertEqual(json.loads(progress.read_text())['idle_requests'], 12)
        saved = self.save(saved['version'], [{'path': '/result/brief/references/0/tag', 'value': ''}])
        workflow.observe_model_progress(self.root, 'tool_calls')
        self.assertEqual(json.loads(progress.read_text())['idle_requests'], 0)
        self.save(saved['version'], [{'path': '/metadata/note', 'value': '只能记账，不能冒充交付进展'}])
        workflow.observe_model_progress(self.root, 'tool_calls')
        self.assertEqual(json.loads(progress.read_text())['idle_requests'], 1)
        self.assertEqual(workflow.checkpoint.delivery_progress_digest({'result': {'brief': {}}, 'metadata': {}}), '')

    def test_dispatch_progress_is_verified_and_duplicate_receipts_cannot_reset_idle_forever(self):
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("INSERT INTO tasks(id,status,assignee) VALUES('t_child','todo','gaffer')")
        progress = self.directory / 'submission-attempts/t_worker-7.model-progress.json'
        for _ in range(12):
            workflow.observe_model_progress(self.root, 'tool_calls')
        workflow.record_workflow_progress(self.root, 'kanban_create', {}, {'ok': True, 'task_id': 't_child'})
        self.assertEqual(json.loads(progress.read_text())['idle_requests'], 0)
        workflow.observe_model_progress(self.root, 'tool_calls')
        for name, result in [('kanban_create', {'ok': True, 'task_id': 't_child'}),
                             ('kanban_create', {'ok': True, 'task_id': 't_missing'}),
                             ('kanban_create', {'ok': False, 'task_id': 't_child'}),
                             ('kanban_show', {'ok': True, 'task_id': 't_child'})]:
            workflow.record_workflow_progress(self.root, name, {}, result)
        self.assertEqual(json.loads(progress.read_text())['idle_requests'], 1)
        self.assertEqual(len(json.loads(progress.read_text())['workflow_progress_keys']), 1)

    def test_tool_ratio_write_failure_never_raises(self):
        ctx = {'directory': self.directory, 'task_id': 't_worker', 'run_id': 7}
        workflow.record_tool_ratio(ctx, 'skill_view')
        workflow.record_tool_ratio(ctx, 'kanban_save_draft')
        file = self.directory / 'submission-attempts' / 't_worker-7.model-progress.json'
        data = json.loads(file.read_text(encoding='utf-8'))
        self.assertEqual(data['tool_ratio']['idle_tools'], 1)
        self.assertEqual(data['tool_ratio']['creation_tools'], 1)


if __name__ == '__main__':
    unittest.main()
