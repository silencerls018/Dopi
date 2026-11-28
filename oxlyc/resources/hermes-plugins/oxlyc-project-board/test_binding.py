"""Stdlib-only unit tests; no model calls or live project changes."""
import hashlib
from contextlib import closing
import importlib.util
import json
import logging
import os
import sqlite3
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest.mock import patch, Mock


class BindingTests(unittest.TestCase):
    def test_leading_bracketed_machine_headers_are_normalized_without_touching_script(self):
        original = ('【stage】root_orchestration\n【task_kind】video_prompt\n'
                    '【plan_gate】director-plan/v1\n【creative_workflow】director-acting-dp/v1\n\n'
                    '剧本原文：\n【stage】这是演员念出的字。')
        normalized = self.plugin.file_choice.inputs.normalize_envelope(original)
        self.assertIn('stage: root_orchestration\ntask_kind: video_prompt', normalized)
        self.assertIn('creative_workflow: director-acting-dp/v1', normalized)
        self.assertIn('【stage】这是演员念出的字。', normalized)
        self.assertEqual(self.plugin.file_choice.inputs.normalize_envelope(normalized), normalized)

    def test_draft_storage_failure_is_system_error_not_creative_rejection(self):
        with patch.object(self.plugin, 'bind_board', return_value={'action': 'modify', 'args': {}}):
            for error in (PermissionError('cannot write'), sqlite3.OperationalError('database locked')):
                with patch.object(self.plugin.workflow, 'save_progress', side_effect=error):
                    result = json.loads(self.plugin.save_draft({'draft_version': '', 'changes': []}))
                    self.assertEqual(result['code'], 'draft_storage_unavailable')
                    self.assertEqual(result['category'], 'system')
                    self.assertFalse(result['ok'])

    def test_delivery_policy_only_marks_new_video_cards(self):
        body = 'stage: root_orchestration\nplan_gate: director-plan/v1\ntask_kind: video_prompt\n用户对白逐字保留：你回来了。\n旧派工必须填齐 coverage_plan。'
        marked = self.plugin.mark_generation_policy(body)
        self.assertIn('delivery_policy: delivery-first/v1', marked)
        self.assertTrue(marked.startswith(body))  # Do not erase prose or user locks.
        self.assertIn(self.plugin.workflow.DELIVERY_FIRST_GUIDANCE, marked)
        self.assertEqual(marked, self.plugin.mark_generation_policy(marked))
        self.assertNotIn('delivery_policy:', self.plugin.mark_generation_policy('stage: root_orchestration\ntask_kind: asset_design'))
        alias = 'stage: root_orchestration\ntask_kind: video_creation\n用户要求：保留笑到哭的完整节拍'
        normalized = self.plugin.mark_generation_policy(alias)
        self.assertIn('task_kind: video_prompt\n', normalized)
        self.assertIn('delivery_policy: delivery-first/v1', normalized)
        self.assertIn('用户要求：保留笑到哭的完整节拍', normalized)
        self.assertEqual(normalized, self.plugin.mark_generation_policy(normalized))
        historical = 'crew-repair-scope/v1 {}\n' + body
        self.assertEqual(historical, self.plugin.mark_generation_policy(historical))
        camera = 'stage: department_work\ntask_kind: video_prompt\nresult_contract: camera_plan/v2\n镜头按情绪推进。'
        canonical = self.plugin.mark_generation_policy(camera, 'cinematographer')
        self.assertIn('stage: department_handoff', canonical)
        self.assertIn('result_contract: cinematography-handoff/v2', canonical)
        self.assertIn('镜头按情绪推进。', canonical)
        self.assertEqual(canonical, self.plugin.mark_generation_policy(canonical, 'cinematographer'))
        self.assertEqual(camera, self.plugin.mark_generation_policy(camera, 'gaffer'))
        creative_camera = camera + '\ncreative_workflow: director-acting-dp/v1\n用 kanban_save_camera_section 保存每个镜头。'
        routed = self.plugin.mark_generation_policy(creative_camera, 'cinematographer')
        self.assertNotIn('kanban_save_camera_section', routed)
        self.assertIn('逐 CUT 使用 kanban_save_draft', routed)
        self.assertIn('镜头按情绪推进。', routed)
        self.assertEqual(routed, self.plugin.mark_generation_policy(routed, 'cinematographer'))

    def test_complete_script_root_keeps_tools_for_file_choice_execution_middleware(self):
        database,_ = self.repair_fixture()
        body='stage: root_orchestration\nplan_gate: director-plan/v1\ntask_kind: video_prompt\n当前页面全文：新剧本'
        with closing(sqlite3.connect(database)) as c,c:
            c.execute("UPDATE tasks SET body=?,created_by='user' WHERE id='t_reader'",(body,))
        metadata = database.parent / 'board.json'
        value = json.loads(metadata.read_text(encoding='utf-8'))
        value['default_workdir'] = str(self.root.parent/'workspace')
        metadata.write_text(json.dumps(value), encoding='utf-8')
        for name,args in [('search_files',{}),('read_file',{'path':'../old-project/AGENTS.md'})]:
            self.assertIsNone(self.plugin.bind_board(name,args))
        for name,args in [('terminal',{}),('execute_code',{}),('read_file',{'path':str(self.root/'plugins/tool.py')})]:
            self.assertEqual(self.plugin.bind_board(name,args)['action'], 'block')
        self.assertIsNone(self.plugin.bind_board('read_file',{'path':'AGENTS.md'}))
        self.assertIsNone(self.plugin.bind_board('read_file',{'path':str(self.root.parent/'workspace/AGENTS.md')}))
        self.assertIsNone(self.plugin.bind_board('skill_view',{}))
        self.assertEqual(self.plugin.bind_board('kanban_show',{'task_id':'t_reader'})['action'],'modify')
        with closing(sqlite3.connect(database)) as c,c:
            c.execute("UPDATE tasks SET body='Please read the script file',created_by='user' WHERE id='t_reader'")
        self.assertIsNone(self.plugin.bind_board('read_file',{'path':'script.md'}))

    def test_malformed_result_reports_position_and_preserves_private_candidate(self):
        database = self.delivery_fixture(None)
        raw = '{"schema":"cinematography-handoff/v2","cuts":['
        response = self.plugin.bind_board('kanban_complete', {'task_id':'t_reader','result':raw})
        self.assertEqual(response['action'],'block')
        self.assertIn('JSON 第1行',response['message'])
        self.assertIn('不是项目绑定故障',response['message'])
        saved = json.loads((database.parent/'drafts/t_reader.json').read_text(encoding='utf-8'))
        self.assertEqual(saved['result'],raw)
        with closing(sqlite3.connect(database)) as c:
            self.assertIsNone(c.execute("SELECT result FROM tasks WHERE id='t_root'").fetchone()[0])

    def test_canvas_asset_worker_uses_structured_tools_instead_of_filesystem_research(self):
        database,_ = self.repair_fixture()
        with closing(sqlite3.connect(database)) as c,c:
            c.execute("UPDATE tasks SET body='stage: department_work\nresult: production-design-canvas/v1',created_by='film-director',assignee='production-designer' WHERE id='t_reader'")
        for name in ('terminal','read_file','search_files','write_file','patch','execute_code'):
            self.assertEqual(self.plugin.bind_board(name,{})['action'],'block')
        self.assertIsNone(self.plugin.bind_board('skill_view',{}))
        self.assertEqual(self.plugin.bind_board('kanban_show',{'task_id':'t_reader'})['action'],'modify')

    def test_department_projection_does_not_need_temporary_validation_scripts(self):
        database,_ = self.repair_fixture()
        for role in ('cinematographer','gaffer'):
            with closing(sqlite3.connect(database)) as c,c:
                c.execute("UPDATE tasks SET body=?,created_by='film-director',assignee=? WHERE id='t_reader'",('department_projection: '+role+'/v1',role))
            for name in ('terminal','read_file','write_file','execute_code'):
                self.assertEqual(self.plugin.bind_board(name,{})['action'],'block')
            self.assertIsNone(self.plugin.bind_board('skill_view',{}))
        with closing(sqlite3.connect(database)) as c,c:
            c.execute("UPDATE tasks SET body='ordinary task' WHERE id='t_reader'")
        self.assertIsNone(self.plugin.bind_board('read_file',{}))

    def test_completion_receipt_ends_only_the_successful_current_worker(self):
        os.environ.update(HERMES_KANBAN_TASK='t_worker', HERMES_KANBAN_BOARD='oxlyc-' + 'a'*20)
        receipt = {'ok':True, 'task_id':'t_worker', 'run_id':7}
        shown = json.loads(self.plugin.compact_worker_task('kanban_complete', {}, json.dumps(receipt)))
        self.assertEqual(shown['next_action'], 'end_turn')
        self.assertEqual(shown['run_id'], 7)
        self.assertNotIn('next_action', receipt)
        for other in ({'ok':False,'task_id':'t_worker'}, {'ok':True,'task_id':'t_other'}):
            self.assertIsNone(self.plugin.compact_worker_task('kanban_complete', {}, json.dumps(other)))
        os.environ.pop('HERMES_KANBAN_TASK')
        self.assertIsNone(self.plugin.compact_worker_task('kanban_complete', {}, json.dumps(receipt)))

    def test_new_video_final_gets_sws_contract_but_historical_patch_does_not(self):
        body = 'stage: final_synthesis\ntask_kind: video_prompt'
        changed = self.plugin.mark_generation_policy(body)
        self.assertIn('expected_schema: final-video-prompts/v3', changed)
        self.assertNotIn('generation_policy: performance-first/v1', changed)
        self.assertEqual(self.plugin.mark_generation_policy(changed), changed)
        legacy = body + '\nexpected_schema: final-video-prompts/v2'
        self.assertIn('generation_policy: performance-first/v1', self.plugin.mark_generation_policy(legacy))
        historical = 'stage: final_synthesis\ncrew-repair-scope/v1 {}'
        self.assertEqual(self.plugin.mark_generation_policy(historical), historical)
        self.assertEqual(self.plugin.mark_generation_policy('stage: department_work'), 'stage: department_work')
    def test_rejected_draft_is_lossless_private_and_never_a_formal_result(self):
        database = self.delivery_fixture(None)
        os.environ['HERMES_KANBAN_TASK'] = 't_root'
        spec = importlib.util.spec_from_file_location('test_draft_writer', Path(__file__).with_name('crew_gate.py'))
        gate = importlib.util.module_from_spec(spec); spec.loader.exec_module(gate)
        draft = {'text':'已有方案' * 5000}
        self.assertTrue(gate.save_submission_draft(self.root, os.environ['HERMES_KANBAN_BOARD'], 't_root', draft, {'role':'gaffer'}))
        self.assertFalse(json.loads(self.plugin.read_delivery({'task_id':'t_root'}))['ok'])
        catalog = json.loads(self.plugin.read_delivery({'task_id':'t_root','draft':True}))
        self.assertTrue(catalog['provisional'])
        pages, offset = [], 0
        while True:
            page = json.loads(self.plugin.read_delivery({'task_id':'t_root','draft':True,'section':'/','version':catalog['version'],'offset':offset}))
            pages.append(page['content']); offset = page['next_offset']
            if offset is None: break
        self.assertEqual(json.loads(''.join(pages)), {'result':draft,'metadata':{'role':'gaffer'}})
        os.environ['HERMES_KANBAN_TASK'] = 't_reader'
        self.assertFalse(json.loads(self.plugin.read_delivery({'task_id':'t_root','draft':True}))['ok'])
        with closing(sqlite3.connect(database)) as conn:
            self.assertIsNone(conn.execute("SELECT result FROM tasks WHERE id='t_root'").fetchone()[0])

    def test_terminal_model_failure_blocks_only_its_current_run_without_copying_raw_error(self):
        database, _ = self.repair_fixture()
        with closing(sqlite3.connect(database)) as conn, conn:
            conn.execute('ALTER TABLE tasks ADD COLUMN current_run_id INTEGER')
            conn.execute("UPDATE tasks SET current_run_id=7 WHERE id='t_reader'")
        os.environ['HERMES_KANBAN_RUN_ID'] = '7'
        handler = self.plugin._TaskUsageHandler(database.parent / 'logs/t_reader.usage.jsonl')
        native = sys.modules['hermes_cli'].kanban_db
        native.block_task = Mock(return_value=True)
        handler.record_failure('API call failed (attempt 1/3) error_type=PermissionDeniedError')
        native.block_task.assert_not_called()
        handler.record_failure('Non-retryable client error: HTTP 403 model denied secret-should-not-be-copied')
        native.block_task.assert_called_once()
        self.assertEqual(native.block_task.call_args.kwargs['expected_run_id'], 7)
        self.assertEqual(native.block_task.call_args.kwargs['kind'], 'capability')
        self.assertNotIn('secret-should', native.block_task.call_args.kwargs['reason'])
        handler.record_failure('Non-retryable client error: HTTP 403')
        native.block_task.assert_called_once()
        os.environ['HERMES_KANBAN_RUN_ID'] = '8'
        stale = self.plugin._TaskUsageHandler(database.parent / 'logs/t_reader.usage.jsonl')
        stale.record_failure('Non-retryable client error: HTTP 403')
        native.block_task.assert_called_once()

    def test_insufficient_balance_is_a_capability_stop_not_a_retryable_creative_failure(self):
        database, _ = self.repair_fixture()
        with closing(sqlite3.connect(database)) as conn, conn:
            conn.execute('ALTER TABLE tasks ADD COLUMN current_run_id INTEGER')
            conn.execute("UPDATE tasks SET current_run_id=7 WHERE id='t_reader'")
        os.environ['HERMES_KANBAN_RUN_ID'] = '7'
        handler = self.plugin._TaskUsageHandler(database.parent / 'logs/t_reader.usage.jsonl')
        native = sys.modules['hermes_cli'].kanban_db
        native.block_task = Mock(return_value=True)
        handler.record_failure('Error: HTTP 402: Insufficient Balance')
        self.assertEqual(native.block_task.call_args.kwargs['kind'], 'capability')
        self.assertIn('余额不足', native.block_task.call_args.kwargs['reason'])
        self.assertIn('停止重试', native.block_task.call_args.kwargs['reason'])

    def test_worker_show_routes_large_results_to_reader_and_preserves_feedback(self):
        os.environ.update(HERMES_KANBAN_TASK='t_worker', HERMES_KANBAN_BOARD='oxlyc-' + 'a'*20)
        payload = {'task': {'id':'t_source','status':'done','body':'当前要求','result':'正文'*50000},
                   'runs':[{'id':1,'status':'done','summary':'正文'*50000,'metadata':{'brief':'正文'*50000}}],
                   'comments':[{'body':'用户刚刚补充的意见'}], 'events':[{'result':'正文'*50000}], 'worker_context':'正文'*50000}
        raw = json.dumps(payload)
        shown = json.loads(self.plugin.compact_worker_task('kanban_show', {}, raw))
        self.assertEqual(shown['comments'], payload['comments'])
        self.assertEqual(shown['task']['status'], 'done')
        self.assertEqual(shown['formal_result']['arguments'], {'task_id':'t_source'})
        self.assertLess(len(json.dumps(shown)), 2000)
        self.assertEqual(payload['task']['result'], '正文'*50000)
        os.environ.pop('HERMES_KANBAN_TASK')
        self.assertIsNone(self.plugin.compact_worker_task('kanban_show', {}, raw))

    def test_director_revision_cannot_search_or_script_around_the_delivery_reader(self):
        db, _ = self.repair_fixture()
        with closing(sqlite3.connect(db)) as conn, conn:
            conn.execute("UPDATE tasks SET body='stage: director_revision', created_by='cinematographer' WHERE id='t_reader'")
        for name in ('terminal','search_files','write_file','execute_code','browser_exec'):
            self.assertEqual(self.plugin.bind_board(name, {})['action'], 'block')
        self.assertIsNone(self.plugin.bind_board('skill_view', {}))
        self.assertEqual(self.plugin.bind_board('skill_manage', {})['action'], 'block')

    def repair_fixture(self):
        raw = json.dumps({'schema': 'test', 'cuts': [{'duration': 4, 'prompt': '原文不变'}, {'duration': 6}], 'untouched': {'name': '人物甲'}}, ensure_ascii=False)
        db = self.delivery_fixture(raw)
        metadata = '{"worker_session_id":"old-worker","parent_task_ids":["t_old"],"brief_id":"root"}'
        scope = dict(schema='crew-repair-scope/v1', source_task_id='t_root',
            source_result_hash=hashlib.sha256(raw.encode()).hexdigest(),
            source_metadata_hash=hashlib.sha256(metadata.encode()).hexdigest(),
            paths=['/result/cuts/0/duration'])
        with closing(sqlite3.connect(db)) as conn, conn:
            for col in ['body', 'status', 'assignee', 'created_by']:
                conn.execute('alter table tasks add column ' + col + ' text')
            conn.execute("update tasks set status='done', assignee='film-director'")
            conn.execute('create table task_runs(id integer, task_id text, metadata text)')
            conn.execute('insert into task_runs values(1,?,?)', ('t_root', metadata))
            body = 'crew-repair-scope/v1 ' + json.dumps(scope) + '\ncrew-repair-parents/v1 {"t_old":"t_new"}'
            conn.execute('insert into tasks(id,project_id,body,status,assignee,created_by) values(?,?,?,?,?,?)',
                ('t_reader','project',body,'running','film-director','oxlyc-production-coordinator'))
        return db, raw

    def test_patch_merges_only_allowed_field_and_keeps_database_immutable(self):
        db, raw = self.repair_fixture()
        before = db.read_bytes()
        response = self.plugin.bind_board('kanban_complete', dict(task_id='t_reader', result={
            'schema':'crew-repair-patch/v1', 'changes':[{'path':'/result/cuts/0/duration','value':5}]}))
        self.assertEqual(response['action'], 'modify')
        expected = json.loads(raw)
        expected['cuts'][0]['duration'] = 5
        self.assertEqual(json.loads(response['args']['result']), expected)
        self.assertEqual(response['args']['metadata'], {'parent_task_ids':['t_new'],'brief_id':'root'})
        self.assertEqual(db.read_bytes(), before)

    def test_scoped_repair_can_resume_its_draft_without_losing_or_widening_edits(self):
        database,_ = self.repair_fixture()
        os.environ['HERMES_KANBAN_TASK']='t_reader'
        first=self.plugin._repair_submission(self.root,os.environ['HERMES_KANBAN_BOARD'],'project',
            {'task_id':'t_reader','result':{'schema':'crew-repair-patch/v1','changes':[{'path':'/result/cuts/0/duration','value':5}]}})
        candidate={'result':json.loads(first['result']),'metadata':first['metadata']}
        version=self.plugin.revisions.save_draft(database.parent,'t_reader',candidate)
        before=database.read_bytes()
        args={'task_id':'t_reader','result':{'schema':'crew-draft-patch/v1','draft_version':version,
            'changes':[{'path':'/result/cuts/0/duration','value':6}]}}
        response=self.plugin.bind_board('kanban_complete',args)
        self.assertEqual(response['action'],'modify',response)
        self.assertEqual(json.loads(response['args']['result'])['cuts'][0]['duration'],6)
        self.assertEqual(response['args']['metadata'],first['metadata'])
        args['result']['changes']=[{'path':'/result/cuts/1/duration','value':9}]
        self.assertEqual(self.plugin.bind_board('kanban_complete',args)['action'],'block')
        candidate['result']['untouched']['name']='unauthorized'
        args['result']['draft_version']=self.plugin.revisions.save_draft(database.parent,'t_reader',candidate)
        args['result']['changes']=[]
        self.assertEqual(self.plugin.bind_board('kanban_complete',args)['action'],'block')
        self.assertEqual(database.read_bytes(),before)

    def test_patch_rejects_full_delivery_out_of_scope_and_other_metadata(self):
        self.repair_fixture()
        for changes in [
            [{'path':'/result/cuts/1/duration','value':5}],
            [{'path':'/result/cuts','value':[]}],
            [{'path':'/metadata/worker_session_id','value':'forged'}],
            [{'path':'/result/cuts/0/duration','value':5}]*2,
        ]:
            response = self.plugin.bind_board('kanban_complete', dict(task_id='t_reader', result={'schema':'crew-repair-patch/v1','changes':changes}))
            self.assertEqual(response['action'],'block')
        self.assertEqual(self.plugin.bind_board('kanban_complete',dict(task_id='t_reader',result={'schema':'test','cuts':[]}))['action'],'block')
        self.assertEqual(self.plugin.bind_board('kanban_complete',dict(task_id='t_reader',result={'schema':'crew-repair-patch/v1','changes':[]},metadata={'brief_id':'changed'}))['action'],'block')

    def test_patch_rejects_stale_baseline_and_cross_project(self):
        db, _ = self.repair_fixture()
        args = dict(task_id='t_reader',result={'schema':'crew-repair-patch/v1','changes':[]})
        with closing(sqlite3.connect(db)) as conn, conn:
            conn.execute("update tasks set project_id='foreign' where id='t_root'")
        self.assertEqual(self.plugin.bind_board('kanban_complete',args)['action'],'block')
        with closing(sqlite3.connect(db)) as conn, conn:
            conn.execute("update tasks set project_id='project',result='{}' where id='t_root'")
        self.assertEqual(self.plugin.bind_board('kanban_complete',args)['action'],'block')

    def delivery_fixture(self, value):
        project = 'project'
        board = 'oxlyc-' + hashlib.sha256(project.encode()).hexdigest()[:20]
        self.create_board(board, project_id=project, default_workdir=str(self.root / 'workspace'))
        os.environ.update(HERMES_KANBAN_TASK='t_reader', HERMES_KANBAN_BOARD=board)
        db = self.root / 'kanban' / 'boards' / board / 'kanban.db'
        with closing(sqlite3.connect(db)) as conn, conn:
            conn.execute('create table tasks(id text, result text, project_id text)')
            conn.execute('insert into tasks values(?,?,?)', ('t_root', value, project))
        return db

    def test_large_legacy_result_pages_are_lossless(self):
        value = {'schema': 'director-plan/v1', 'brief': {'acting_direction': {'text': '中文\\n"台词"\n' * 24000},
                 'cut_plan': [{'id': i} for i in range(18)], 'empty': {}}}
        db = self.delivery_fixture(repr(value))
        before = db.read_bytes()
        catalog = json.loads(self.plugin.read_delivery({'task_id': 't_root'}))
        self.assertTrue(catalog['ok'])
        section = '/brief/acting_direction'
        chunks = []
        offset = 0
        while True:
            response = self.plugin.read_delivery(dict(task_id='t_root', version=catalog['version'], section=section, offset=offset))
            self.assertLess(len(response), 20000)
            page = json.loads(response)
            self.assertTrue(page['ok'])
            chunks.append(page['content'])
            offset = page['next_offset']
            if offset is None:
                break
        self.assertEqual(json.loads(''.join(chunks)), value['brief']['acting_direction'])
        self.assertEqual(before, db.read_bytes())
        chunks = []
        offset = 0
        while True:
            page = json.loads(self.plugin.read_delivery(dict(task_id='t_root', section='/', version=catalog['version'], offset=offset)))
            self.assertTrue(page['ok'])
            chunks.append(page['content'])
            offset = page['next_offset']
            if offset is None:
                break
        self.assertEqual(json.loads(''.join(chunks)), value)

    def test_changed_version_and_cross_project_are_rejected(self):
        db = self.delivery_fixture('{"brief":{"cut_plan":[]}}')
        catalog = json.loads(self.plugin.read_delivery({'task_id': 't_root'}))
        with closing(sqlite3.connect(db)) as conn, conn:
            conn.execute('update tasks set result=?', ('{"brief":{"cut_plan":[1]}}',))
        page = json.loads(self.plugin.read_delivery(dict(task_id='t_root', section='/brief/cut_plan', version=catalog['version'])))
        self.assertFalse(page['ok'])
        self.assertIn('版本已变化', page['error'])
        self.assertFalse(json.loads(self.plugin.read_delivery(dict(task_id='t_root', board='other')))['ok'])
        with closing(sqlite3.connect(db)) as conn, conn:
            conn.execute('update tasks set project_id=?', ('other-project',))
        self.assertFalse(json.loads(self.plugin.read_delivery(dict(task_id='t_root')))['ok'])

    def test_catalog_pagination_and_required_version(self):
        value = {'brief': {str(i): i for i in range(61)}}
        self.delivery_fixture(json.dumps(value))
        sections = []
        offset = 0
        version = None
        while True:
            page = json.loads(self.plugin.read_delivery(dict(task_id='t_root', offset=offset, version=version)))
            self.assertTrue(page['ok'])
            sections.extend(item['section'] for item in page['sections'])
            version = page['version']
            offset = page['next_offset']
            if offset is None:
                break
        self.assertEqual(len(set(sections)), 62)
        self.assertIn('/brief', sections)
        self.assertFalse(json.loads(self.plugin.read_delivery(dict(task_id='t_root', section=sections[0])))['ok'])
        self.assertFalse(json.loads(self.plugin.read_delivery(dict(task_id='../../elsewhere')))['ok'])

    def test_structured_submit_is_normalized_but_prose_unchanged(self):
        self.delivery_fixture('{}')
        os.environ['HERMES_KANBAN_TASK'] = 't_root'
        for raw in ["{'schema': 'test', 'brief': {'x': '中文'}}", {'schema': 'test', 'brief': {'x': '中文'}}]:
            outcome = self.plugin.bind_board('kanban_complete', {'result': raw})
            self.assertEqual(json.loads(outcome['args']['result']), {'schema': 'test', 'brief': {'x': '中文'}})
        self.assertNotIn('result', self.plugin.bind_board('kanban_complete', {'result': 'ordinary result'})['args'])
        self.assertEqual(self.plugin.bind_board('kanban_complete', {'result': '{broken'})['action'], 'block')

    def test_malformed_results_never_execute_or_silently_become_empty(self):
        for raw in ["{'x': __import__('os').getcwd()}", "{'x': (1,2)}", '{"x":NaN}', 'not json', '[]']:
            with self.assertRaises((ValueError, SyntaxError, TypeError)):
                self.plugin._parse_delivery(raw)

    def test_usage_is_bound_to_worker_and_registration_is_idempotent(self):
        board = 'oxlyc-' + hashlib.sha256(b'project').hexdigest()[:20]
        self.create_board(board, project_id='project')
        os.environ.update(HERMES_KANBAN_TASK='t_test', HERMES_KANBAN_BOARD=board)
        logger = logging.getLogger('agent.conversation_loop')
        previous = logger.level
        logger.setLevel(logging.INFO)
        def cleanup():
            logger.setLevel(previous)
            for handler in list(logger.handlers):
                if getattr(handler, 'oxlyc_task_usage', False):
                    logger.removeHandler(handler)
        self.addCleanup(cleanup)
        self.plugin.install_task_usage()
        self.plugin.install_task_usage()
        logger.info('API call #1: model=x provider=y in=%d out=%d total=%d latency=1s', 120, 30, 150)
        logger.info('API call #2: model=x in=? out=? total=? usage=unavailable')
        target = self.root / 'kanban' / 'boards' / board / 'logs' / 't_test.usage.jsonl'
        rows = [json.loads(line) for line in target.read_text().splitlines()]
        self.assertEqual(rows, [dict(api_call=1, input_tokens=120, output_tokens=30, total_tokens=150)])

    def test_usage_does_not_attach_without_dispatcher_binding(self):
        self.plugin.install_task_usage()
        self.assertFalse(any(getattr(h, 'oxlyc_task_usage', False) for h in logging.getLogger('agent.conversation_loop').handlers))

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        constants = types.ModuleType("hermes_constants")
        constants.get_hermes_home = lambda: self.root / "profiles" / "film-director"
        cli = types.ModuleType("hermes_cli")
        cli.kanban_db = types.SimpleNamespace(create_board=self.create_board)
        self.modules = patch.dict(sys.modules, {"hermes_constants": constants, "hermes_cli": cli})
        self.modules.start()
        self.addCleanup(self.modules.stop)
        self.env = patch.dict(os.environ, {}, clear=True)
        self.env.start()
        self.addCleanup(self.env.stop)
        spec = importlib.util.spec_from_file_location("board_plugin", Path(__file__).with_name("__init__.py"))
        self.plugin = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.plugin)

    def create_board(self, board, **metadata):
        directory = self.root / "kanban" / "boards" / board
        directory.mkdir(parents=True, exist_ok=True)
        (directory / "board.json").write_text(json.dumps(metadata), encoding="utf-8")

    def binding(self, session, project):
        board = "oxlyc-" + hashlib.sha256(project.encode()).hexdigest()[:20]
        target = self.root / "oxlyc" / "project-bindings" / (hashlib.sha256(session.encode()).hexdigest() + ".json")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(dict(sessionId=session, projectId=project, boardId=board,
            projectName=project, directory=str(self.root / project))), encoding="utf-8")
        return board

    def test_two_projects_ignore_global_board(self):
        os.environ["HERMES_KANBAN_BOARD"] = "old-board"
        for session, project in [("a", "中文项目"), ("b", "project-b"), ("a", "中文项目")]:
            board = self.binding(session, project)
            result = self.plugin.bind_board("kanban_create", {}, session_id=session)
            self.assertEqual(result["args"]["board"], board)
            self.assertEqual(result["args"]["workspace_path"], str(self.root / project))
        self.assertEqual(os.environ["HERMES_KANBAN_BOARD"], "old-board")
        self.assertFalse((self.root / "kanban" / "current").exists())

    def test_missing_and_cross_project_calls_are_blocked(self):
        self.assertEqual(self.plugin.bind_board("kanban_create", {}, session_id="missing")["action"], "block")
        self.binding("a", "project-a")
        self.assertEqual(self.plugin.bind_board("kanban_show", {"board": "old-board"}, session_id="a")["action"], "block")
        self.assertEqual(self.plugin.bind_board("kanban_create", {"workspace_path": str(self.root / "other")}, session_id="a")["action"], "block")
        self.assertIsNone(self.plugin.bind_board("wiki_index", {}, session_id="a"))

    def test_app_input_snapshot_survives_model_title_changes_and_rejects_cross_project(self):
        board = self.binding('a', 'project-a')
        identity = hashlib.sha256(b'a:hermes-test').hexdigest()
        text = '女人望着窗外，说：“他不来了。”她放下杯子。'
        snapshot = dict(schema='crew-input/v1', projectId='project-a', directory=str(self.root/'project-a'),
            sessionId='a', requestId='hermes-test', text=text, textHash=hashlib.sha256(text.encode()).hexdigest())
        file = self.root / 'kanban/boards' / board / 'inputs' / (identity + '.json')
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(json.dumps(snapshot), encoding='utf-8')
        args = dict(body='task_kind: video_prompt\nstage: root_orchestration\nrequest_id: hermes-test\n任意标题', idempotency_key='hermes-test:root')
        result = self.plugin.bind_board('kanban_create', args, session_id='a')
        self.assertEqual(result['action'], 'modify')
        body = result['args']['body']
        self.assertIn(text, body)
        self.assertTrue(self.plugin.file_choice.inputs.has_complete_input(self.root, 'project-a', str(self.root/'project-a'), body))
        result2 = self.plugin.bind_board('kanban_create', {**args, 'body':body}, session_id='a')
        self.assertEqual(result2['args']['body'].count(text), 1)
        self.assertEqual(result2['args']['body'].count('oxlyc_input_snapshot:'), 1)
        with self.assertRaises(ValueError):
            self.plugin.file_choice.inputs.has_complete_input(self.root, 'project-b', str(self.root/'project-b'), body)
        with self.assertRaises(ValueError):
            self.plugin.file_choice.inputs.has_complete_input(self.root, 'project-a', str(self.root/'project-a'), body.replace(text, '不完整正文'))

    def test_workers_inherit_verified_board(self):
        board = self.binding("a", "project-a")
        self.plugin.bind_board("kanban_create", {}, session_id="a")
        os.environ.update(HERMES_KANBAN_TASK="t_worker", HERMES_KANBAN_BOARD=board)
        self.assertEqual(self.plugin.bind_board("kanban_show", {}, session_id="worker")["args"]["board"], board)

    def test_long_input_pages_are_lossless_bound_to_running_root_and_do_not_rewrite_task(self):
        database, _ = self.repair_fixture()
        board = os.environ['HERMES_KANBAN_BOARD']
        workdir = str(self.root / 'workspace')
        metadata = database.parent / 'board.json'
        metadata.write_text(json.dumps({'project_id': 'project', 'default_workdir': workdir}), encoding='utf-8')
        text = '窗前的女人说：“他不来了。”\n' * 1500
        identity = hashlib.sha256(b'long-input').hexdigest()
        snapshot = dict(schema='crew-input/v1', projectId='project', directory=workdir, text=text,
            textHash=hashlib.sha256(text.encode()).hexdigest(), scope='script', label='完整剧本')
        target = database.parent / 'inputs' / (identity + '.json')
        target.parent.mkdir()
        target.write_text(json.dumps(snapshot), encoding='utf-8')
        body = 'task_kind: video_prompt\nstage: root_orchestration\n用户要求：保留台词\n' + text + '\noxlyc_input_snapshot: ' + identity
        with closing(sqlite3.connect(database)) as conn, conn:
            conn.execute('ALTER TABLE tasks ADD COLUMN current_run_id INTEGER')
            conn.execute('CREATE TABLE task_links(parent_id TEXT, child_id TEXT)')
            conn.execute("UPDATE tasks SET body=?,current_run_id=7 WHERE id='t_reader'", (body,))
        os.environ['HERMES_KANBAN_RUN_ID'] = '7'
        payload = {'task': {'id': 't_reader', 'body': body}, 'comments': [{'body': '用户补充意见'}]}
        shown = json.loads(self.plugin.compact_worker_task('kanban_show', {}, json.dumps(payload)))
        self.assertEqual(shown['comments'], payload['comments'])
        self.assertIn('用户要求：保留台词', shown['task']['body'])
        self.assertNotIn(text, shown['task']['body'])
        self.assertEqual(shown['body_version'], self.plugin.revisions.digest(body))
        page = shown['source_input']
        parts = [page['text']]
        while page['next_offset'] is not None:
            page = json.loads(self.plugin.read_input({'offset': page['next_offset'], 'version': page['version']}))
            self.assertTrue(page['ok'])
            parts.append(page['text'])
        self.assertEqual(''.join(parts), text)
        for args in ({'offset': 8000}, {'offset': 8000, 'version': 'other'}, {'offset': 1}, {'offset': True}):
            self.assertFalse(json.loads(self.plugin.read_input(args))['ok'])
        ctx = self.plugin.workflow.worker_context(self.root)
        self.assertEqual(self.plugin.workflow.idle_request_limit(self.root, ctx, {'body': body}), 13)  # First kanban_show receipt; unobserved calls earn no credit.
        requests = []
        tools = [{'function': {'name': n}} for n in ('kanban_show', 'kanban_create', 'kanban_complete', 'kanban_save_draft', 'kanban_read_result', 'kanban_read_input')]
        self.plugin.workflow.execute_model(self.root, {'messages': [], 'tools': tools},
            lambda req: requests.append(req) or {'choices': [{'finish_reason': 'tool_calls'}]})
        self.assertIs(requests[0]['tools'], tools)
        with closing(sqlite3.connect(database)) as conn, conn:
            self.assertEqual(conn.execute("SELECT body FROM tasks WHERE id='t_reader'").fetchone()[0], body)
            conn.execute("UPDATE tasks SET status='blocked' WHERE id='t_reader'")
        self.assertFalse(json.loads(self.plugin.read_input({}))['ok'])
        os.environ.pop('HERMES_KANBAN_TASK')
        self.assertFalse(json.loads(self.plugin.read_input({}))['ok'])

    def test_malformed_binding_blocks_and_hook_registers(self):
        self.binding("a", "project-a")
        target = next((self.root / "oxlyc" / "project-bindings").iterdir())
        target.write_text("bad", encoding="utf-8")
        self.assertEqual(self.plugin.bind_board("kanban_create", {}, session_id="a")["action"], "block")
        registered = []
        middleware = []
        self.plugin.register(types.SimpleNamespace(register_hook=lambda *args: registered.append(args), register_tool=lambda **kwargs: None, register_middleware=lambda *args: middleware.append(args)))
        self.assertEqual(registered[0][0], "pre_tool_call")
        self.assertNotIn('post_api_request', [item[0] for item in registered])
        self.assertEqual([item[0] for item in middleware], ['tool_execution', 'llm_request', 'llm_execution'])

    def test_waiting_deps_compact_child_statuses(self):
        os.environ.update(HERMES_KANBAN_TASK='t_worker', HERMES_KANBAN_BOARD='oxlyc-' + 'a'*20)
        payload = {'task': {'id': 't_worker', 'status': 'todo', 'body': 'waiting'},
                   'worker_context': {'children': [
                       {'id': 't_cine', 'status': 'running', 'assignee': 'cinematographer', 'title': 'cine', 'result': 'x'*5000},
                       {'id': 't_light', 'status': 'done', 'assignee': 'gaffer', 'title': 'light'},
                   ]}}
        shown = json.loads(self.plugin.compact_worker_task('kanban_show', {}, json.dumps(payload)))
        self.assertNotIn('worker_context', shown)
        self.assertEqual(shown['dependency_status']['pending_count'], 1)
        self.assertEqual(shown['dependency_status']['next_action'], 'wait_for_dependencies')
        self.assertNotIn('result', shown['dependency_status']['children'][0])
        os.environ.pop('HERMES_KANBAN_TASK', None)


if __name__ == "__main__":
    unittest.main()
