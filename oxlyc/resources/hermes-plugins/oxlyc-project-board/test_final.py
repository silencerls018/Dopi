"""Flat final saves on isolated Unicode projects; no model or live task."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import copy
import importlib.util
import json
from pathlib import Path
import sqlite3
import shutil
import os
NODE_EXECUTABLE = shutil.which('node')
NODE_ENV = {key: os.environ[key] for key in ('SystemRoot','WINDIR') if key in os.environ}
import unittest
from unittest.mock import patch

import test_workflow

workflow = test_workflow.workflow
spec = importlib.util.spec_from_file_location('final_test', Path(__file__).with_name('crew_final.py'))
final = importlib.util.module_from_spec(spec)
spec.loader.exec_module(final)


class FinalTest(unittest.TestCase):
    setUpBase = test_workflow.WorkflowTest.setUp

    def setUp(self):
        self.setUpBase()
        runtime_env = patch.dict(os.environ, NODE_ENV)
        runtime_env.start(); self.addCleanup(runtime_env.stop)
        gate_home = self.root / 'test-gate'
        gate_home.mkdir()
        shutil.copy2(Path(__file__).with_name('crew-gate.cjs'), gate_home / 'crew-gate.cjs')
        (gate_home / 'crew-gate-runtime.json').write_text(json.dumps({'nodeExecutable': NODE_EXECUTABLE}), encoding='utf-8')
        gate_patch = patch.object(final, '__file__', str(gate_home / 'crew_final.py'))
        gate_patch.start(); self.addCleanup(gate_patch.stop)
        self.brief = {'brief_id': 't_root', 'brief_hash': 'brief-v1:t_root', 'task_kind': 'video_prompt',
                      'script_title': '雨夜', 'first_actor': '林夏', 'delivery_policy': 'delivery-first/v1',
                      'cut_plan': [{'cut_id': 'CUT_' + str(i), 'duration': d, 'audible_speaker': a}
                                   for i, d, a in [(1, 8, '林夏'), (2, '4秒', ''), (3, 5, '林夏'), (4, 4, '小周'), (5, 6, '')]]}
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET assignee='film-director',body='stage: final_synthesis\ntask_kind: video_prompt'")
            conn.execute('INSERT INTO tasks VALUES(?,?,?,?,?,?,?)', ('t_root', 'done', 1, 'project-a', self.plan(), 'film-director', 'stage: root_orchestration'))
            for task, role, schema in [('t_camera', 'cinematographer', 'cinematography-handoff/v2'), ('t_light', 'gaffer', 'lighting-handoff/v2')]:
                result = {'schema': schema, 'role': role, 'task_id': task, 'status': 'complete',
                          'root_task_id': 't_root', 'brief_id': 't_root', 'brief_hash': 'brief-v1:t_root'}
                conn.execute('INSERT INTO tasks VALUES(?,?,?,?,?,?,?)', (task, 'done', 1, 'project-a', json.dumps(result), role, 'task_kind: video_prompt'))
                conn.execute('INSERT INTO task_links VALUES(?,?)', ('t_root', task))
                conn.execute('INSERT INTO task_links VALUES(?,?)', (task, 't_worker'))
        self.args = {'draft_version': '', 'variant': '15s', 'shot_ids': ['CUT_1', 'CUT_2'],
                     'prompt': '完整原文：他说“别走”。\n缓推/slow push-in；字符 " \\ { } 不变。',
                     'start_state': '机位平视；人物画面左侧；道具双手握伞；光线来自右窗；表演压住呼吸，眼睛看门；声音为雨声。',
                     'end_state': '机位平视；人物画面左侧；道具双手握伞；光线来自右窗；表演停止说话，眼睛看门；声音为雨声。',
                     'end_reason': '在完整台词后的倾听停顿交接，不剪断表演。',
                     'grouping_reason': '按既定表演停顿分组，不填满十五秒上限。'}

    def plan(self):
        return json.dumps({'schema': 'director-plan/v1', 'brief': self.brief}, ensure_ascii=False)

    def save(self, **changes):
        return final.save(workflow, self.root, {**self.args, **changes})

    def draft(self):
        return json.loads(workflow.revisions.draft_path(self.directory, 't_worker').read_text(encoding='utf-8'))

    def test_extra_decomposition_parents_do_not_poison_formal_source_selection(self):
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute('INSERT INTO tasks VALUES(?,?,?,?,?,?,?)',
                         ('t_internal', 'done', 1, 'project-a', '{}', 'film-director', 'internal prerequisite'))
            conn.execute('INSERT INTO task_links VALUES(?,?)', ('t_internal', 't_worker'))
        saved = self.save()
        self.assertEqual(saved['saved_unit']['shot_ids'], ['CUT_1', 'CUT_2'])
        self.assertEqual(self.draft()['metadata']['parent_task_ids'], ['t_camera', 't_light'])

    def test_nullable_native_project_fields_use_verified_board_without_mutating_tasks(self):
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute('UPDATE tasks SET project_id=NULL')
        first = self.save()
        self.save(draft_version=first['version'], variant='30s')
        self.assertEqual(self.draft()['result']['variants']['15s'][0]['prompt'], self.args['prompt'])
        self.assertEqual(self.draft()['result']['variants']['30s'][0]['prompt'], self.args['prompt'])
        with closing(sqlite3.connect(self.database)) as conn:
            self.assertTrue(all(r[0] is None for r in conn.execute('SELECT project_id FROM tasks')))
        manifest = self.directory / 'board.json'
        manifest.write_text(json.dumps({'project_id': 'another-project'}), encoding='utf-8')
        before = self.draft()
        with self.assertRaisesRegex(ValueError, '归属不匹配'):
            self.save()
        self.assertEqual(self.draft(), before)

    def test_empty_diagnostic_draft_can_initialize_without_erasing_notes_or_accepting_foreign_identity(self):
        notes = {'probe': '已停用', 'gate_diagnosis': '上次来源检查失败'}
        saved = workflow.save_progress(self.root, {'draft_version': '', 'changes': [
            {'path': '/metadata/probe', 'value': notes['probe']},
            {'path': '/metadata/gate_diagnosis', 'value': notes['gate_diagnosis']}]})
        self.save(draft_version=saved['version'])
        self.assertEqual({k: self.draft()['metadata'][k] for k in notes}, notes)
        self.assertEqual(self.draft()['metadata']['root_task_id'], 't_root')
        with self.assertRaises(ValueError):
            final.assemble(workflow, self.args, {'result': {}, 'metadata': {'root_task_id': 'foreign'}},
                           workflow.worker_context(self.root), {'assignee': 'film-director',
                           'body': 'stage: final_synthesis\ntask_kind: video_prompt'},
                           self._connection_for_test())

    def _connection_for_test(self):
        conn = sqlite3.connect(self.database)
        conn.row_factory = sqlite3.Row
        self.addCleanup(conn.close)
        return conn

    def test_final_source_fault_stops_before_provider_but_unit_authoring_errors_remain_correctable(self):
        names = ['kanban_show', 'kanban_complete', 'kanban_save_draft', 'kanban_save_prompt_unit', 'kanban_read_result']
        request = {'messages': [], 'tools': [{'function': {'name': n}} for n in names]}
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET project_id=NULL")
        calls = []
        response = {'choices': [{'finish_reason': 'tool_calls'}]}
        self.assertIs(workflow.execute_model(self.root, request, lambda req: calls.append(req) or response), response)
        self.assertEqual(len(calls), 1)
        for task_id, field, bad in [('t_camera', 'status', 'blocked'),
                ('t_root', 'project_id', 'foreign'), ('t_light', 'result', '{broken')]:
            with self.subTest(task=task_id, field=field):
                with closing(sqlite3.connect(self.database)) as conn, conn:
                    previous = conn.execute('SELECT ' + field + ' FROM tasks WHERE id=?', (task_id,)).fetchone()[0]
                    conn.execute('UPDATE tasks SET ' + field + '=? WHERE id=?', (bad, task_id))
                with patch.object(workflow, 'park_worker') as parked, self.assertRaises(SystemExit):
                    workflow.execute_model(self.root, request, lambda req: calls.append(req))
                self.assertEqual(len(calls), 1)
                self.assertEqual(parked.call_args.kwargs['code'], 'prompt_source_unavailable')
                self.assertIn(task_id, parked.call_args.args[3])
                with closing(sqlite3.connect(self.database)) as conn, conn:
                    conn.execute('UPDATE tasks SET ' + field + '=? WHERE id=?', (previous, task_id))
        with self.assertRaises(ValueError) as error:
            self.save(shot_ids=['CUT_1', 'CUT_2', 'CUT_3'])
        self.assertNotIsInstance(error.exception, final.SourceUnavailable)
        self.assertFalse(workflow.revisions.draft_path(self.directory, 't_worker').exists())

    def test_source_preflight_never_falls_open_if_parking_storage_fails(self):
        names = ['kanban_show', 'kanban_complete', 'kanban_save_draft', 'kanban_save_prompt_unit', 'kanban_read_result']
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET project_id='foreign' WHERE id='t_camera'")
        with patch.object(workflow, 'park_worker', side_effect=sqlite3.OperationalError('readonly')), self.assertRaises(SystemExit):
            workflow.execute_model(self.root, {'messages': [], 'tools': [{'function': {'name': n}} for n in names]},
                                   lambda _: self.fail('pause write failure must not invoke the provider'))

    def test_complete_units_auto_initialize_exact_prose_and_both_combinations(self):
        saved = self.save()
        unit1 = saved['saved_unit']['unit_id']
        for variant, ids in [('15s', ['CUT_3', 'CUT_4', 'CUT_5']), ('30s', ['CUT_1', 'CUT_2', 'CUT_3', 'CUT_4', 'CUT_5'])]:
            saved = self.save(draft_version=saved['version'], variant=variant, shot_ids=ids)
        draft = self.draft()
        self.assertEqual(draft['metadata']['parent_task_ids'], ['t_camera', 't_light'])
        self.assertEqual(draft['result']['script_title'], '雨夜')
        self.assertEqual(draft['result']['variants']['15s'][0]['unit_id'], unit1)
        self.assertEqual([u['duration_seconds'] for u in draft['result']['variants']['15s']], [12, 15])
        self.assertEqual(draft['result']['variants']['30s'][0]['duration_seconds'], 27)
        self.assertEqual(draft['result']['variants']['30s'][0]['audible_speakers'], ['林夏', '小周'])
        self.assertEqual(draft['result']['variants']['15s'][1]['start_frame']['shot_id'], 'CUT_2')
        for units in draft['result']['variants'].values():
            for unit in units:
                self.assertEqual(unit['prompt'], self.args['prompt'])
                self.assertEqual(unit['end_frame']['state'], self.args['end_state'])
        self.assertEqual(workflow.revisions.patch_draft(self.directory, 't_worker', saved['complete_result']), draft)
        self.assertTrue(saved['provisional'])
        with closing(sqlite3.connect(self.database)) as conn:
            self.assertEqual(conn.execute("SELECT status,result FROM tasks WHERE id='t_worker'").fetchone(), ('running', None))

    def test_identical_stale_retry_is_noop_changed_stale_is_rejected(self):
        first = self.save()
        file = workflow.revisions.draft_path(self.directory, 't_worker')
        before = file.stat().st_mtime_ns, file.read_bytes()
        retried = self.save()
        self.assertTrue(retried['already_saved'])
        self.assertEqual(retried['version'], first['version'])
        self.assertEqual((file.stat().st_mtime_ns, file.read_bytes()), before)
        with self.assertRaisesRegex(ValueError, '版本已变化'):
            self.save(prompt='不能覆盖新内容')
        self.assertEqual(file.read_bytes(), before[1])

    def test_parallel_same_version_only_one_change_wins(self):
        first = self.save()
        def attempt(text):
            try:
                return self.save(draft_version=first['version'], prompt=text)['ok']
            except ValueError:
                return False
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(attempt, ['第一种修改', '另一种修改'])), [False, True])
        self.assertEqual(len(self.draft()['result']['variants']['15s']), 1)

    def test_resume_and_local_update_preserve_other_units(self):
        first = self.save()
        second = self.save(draft_version=first['version'], shot_ids=['CUT_3', 'CUT_4', 'CUT_5'])
        before = copy.deepcopy(self.draft()['result']['variants']['15s'][1])
        resumed = importlib.util.module_from_spec(spec); spec.loader.exec_module(resumed)
        resumed.save(workflow, self.root, {**self.args, 'draft_version': second['version'], 'prompt': '只修首条正文'})
        self.assertEqual(self.draft()['result']['variants']['15s'][1], before)

    def test_cross_variant_reuse_is_lossless_only_with_identical_boundaries(self):
        first = self.save()
        args = {**self.args, 'draft_version': first['version'], 'variant': '30s', 'reuse_prompt_from': first['saved_unit']['unit_id']}
        del args['prompt']
        saved = final.save(workflow, self.root, args)
        self.assertEqual(self.draft()['result']['variants']['30s'][0]['prompt'], self.args['prompt'])
        self.assertNotEqual(first['saved_unit']['unit_id'], saved['saved_unit']['unit_id'])
        self.assertTrue(final.save(workflow, self.root, args)['already_saved'])
        for changes in [{'start_state': '不同首帧'}, {'shot_ids': ['CUT_1']}, {'reuse_prompt_from': '不存在'}, {'prompt': '不许两个来源'}]:
            with self.assertRaises(ValueError):
                final.save(workflow, self.root, {**args, 'draft_version': saved['version'], **changes})

    def test_invalid_units_and_forged_metadata_do_not_touch_draft(self):
        first = self.save()
        before = self.draft()
        for changes in [{'shot_ids': ['unknown']}, {'shot_ids': ['CUT_2', 'CUT_1']}, {'shot_ids': ['CUT_1', 'CUT_1']},
                        {'shot_ids': ['CUT_1', 'CUT_2', 'CUT_3']}, {'shot_ids': ['CUT_4']}, {'variant': '60s'},
                        {'metadata': {}}, {'changes': []}, {'prompt': ''}, {'prompt': '大' * 25000}]:
            with self.subTest(changes=list(changes)), self.assertRaises(ValueError):
                self.save(draft_version=first['version'], **changes)
            self.assertEqual(self.draft(), before)

    def test_stopped_stale_run_foreign_project_role_and_restricted_revision_cannot_save(self):
        for field, bad, original in [('status', 'blocked', 'running'), ('current_run_id', 8, 7),
                                    ('project_id', 'other', 'project-a'), ('assignee', 'gaffer', 'film-director'),
                                    ('body', 'stage: final_synthesis\ntask_kind: video_prompt\ncrew-repair-scope/v1 {}', 'stage: final_synthesis\ntask_kind: video_prompt')]:
            with closing(sqlite3.connect(self.database)) as conn, conn:
                conn.execute('UPDATE tasks SET ' + field + "=? WHERE id='t_worker'", (bad,))
            with self.assertRaises(ValueError):
                self.save()
            with closing(sqlite3.connect(self.database)) as conn, conn:
                conn.execute('UPDATE tasks SET ' + field + "=? WHERE id='t_worker'", (original,))
        for extra in [{'task_id': 'other'}, {'board': 'old-board'}]:
            with self.assertRaises(ValueError):
                self.save(**extra)
        self.assertFalse(workflow.revisions.draft_path(self.directory, 't_worker').exists())

    def test_invalid_dependencies_or_changed_source_do_not_overwrite(self):
        first = self.save()
        before = self.draft()
        for task in ('t_camera', 't_light', 't_root'):
            with closing(sqlite3.connect(self.database)) as conn, conn:
                conn.execute("UPDATE tasks SET project_id='other' WHERE id=?", (task,))
            with self.assertRaises(ValueError):
                self.save(draft_version=first['version'])
            with closing(sqlite3.connect(self.database)) as conn, conn:
                conn.execute("UPDATE tasks SET project_id='project-a' WHERE id=?", (task,))
        self.brief['cut_plan'][0]['duration'] = 7
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET result=? WHERE id='t_root'", (self.plan(),))
        with self.assertRaises(ValueError):
            self.save(draft_version=first['version'])
        self.assertEqual(self.draft(), before)

    def test_missing_optional_identity_is_empty_not_invented_and_large_base_not_a_model_batch(self):
        del self.brief['script_title']; del self.brief['first_actor']
        self.brief['blocking_plan'] = {'notes': '仅内部坐标' * 6000}
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET result=? WHERE id='t_root'", (self.plan(),))
        self.save()
        self.assertEqual(self.draft()['result']['script_title'], '')
        self.assertEqual(self.draft()['result']['first_actor'], '')
        self.assertEqual(self.draft()['result']['blocking_plan'], self.brief['blocking_plan'])

    def test_delivery_first_does_not_reintroduce_planning_tables(self):
        args = {k: self.args[k] for k in ('draft_version', 'variant', 'shot_ids', 'prompt')}
        saved = final.save(workflow, self.root, args)
        self.assertTrue(saved['ok'])
        self.assertNotIn('generation_plan', self.draft()['result'])
        self.assertEqual(set(self.draft()['result']['variants']['15s'][0]), {'unit_id', 'shot_ids', 'duration_seconds', 'audible_speakers', 'prompt'})

    def test_marked_sws_final_saves_only_30s_and_preserves_legacy_cards(self):
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET body=body || ? WHERE id='t_worker'", ('\nexpected_schema: final-video-prompts/v3',))
        prompt = '\n\n'.join((
            '## 模块一：一镜到底形式/Single Take',
            '### 一镜到底硬性约束/Single Take Strict Constraints\n单一摄影机连续拍摄，禁止硬切。',
            '### 参考引用/References\n- 场景：@测试场景图，说明：固定墙与门的位置。',
            '### 剧情概述/Logline\n人物从门口走到墙边，停下观察。',
            '### 声音设计/Sound Design\n无背景音乐；脚步声随动作推进。',
            '### 空间关系/Spatial Blocking\n人物起初在屏幕左侧，墙在右侧。',
            '### 动作调度/Subject Choreography\n人物走近墙，停住并抬眼。',
            '### 镜头设计/Camera & Cinematography\n- 镜头时长/Duration：00:00 - 00:17（17 秒）\n- 光学规格/Lens & Depth：标准焦段，人物和门清楚。\n- 运镜方式/Camera Movement：摄影机连续缓推。\n- 表演卡点与情绪/Performance Sync Cue：人物停步时镜头减速。\n- 灯光与光影/Lighting & Shadow：门侧光保持方向稳定。',
        ))
        args = {'draft_version': '', 'variant': '30s', 'shot_ids': ['CUT_1', 'CUT_2', 'CUT_3'],
                'prompt': prompt}
        with self.assertRaisesRegex(ValueError, '只保存 30s'):
            self.save(variant='15s')
        with self.assertRaisesRegex(ValueError, '不使用旧版状态'):
            final.save(workflow, self.root, {**args, 'start_state': '旧字段'})
        with self.assertRaisesRegex(ValueError, '只允许一名可听说话人'):
            final.save(workflow, self.root, {**args,
                'shot_ids': ['CUT_1', 'CUT_2', 'CUT_3', 'CUT_4', 'CUT_5']})
        with self.assertRaisesRegex(ValueError, '额外的三级标题'):
            final.save(workflow, self.root, {**args, 'prompt': prompt + '\n\n### 本镜硬性约束\n保持连续。'})
        first = final.save(workflow, self.root, args)
        result = self.draft()['result']
        self.assertEqual(result['schema'], 'final-video-prompts/v3')
        self.assertEqual(set(result['variants']), {'30s'})
        self.assertEqual(set(result['variants']['30s'][0]),
                         {'unit_id', 'shot_ids', 'duration_seconds', 'audible_speaker', 'prompt'})
        self.assertNotIn('delivery_policy', result)
        self.assertNotIn('generation_plan', result)
        second = final.save(workflow, self.root, {**args, 'draft_version': first['version'],
            'shot_ids': ['CUT_4', 'CUT_5'], 'prompt': prompt.replace('00:17（17 秒）', '00:10（10 秒）')})
        payload = self.draft()['result']
        self.assertEqual(workflow.revisions.resolve_final_submission(
            self.directory, 't_worker', payload, {}, final_task=True)[0], payload)
        self.assertEqual(workflow.revisions.patch_draft(self.directory, 't_worker', second['complete_result'])['result'], payload)

    def test_strict_plan_still_requires_explicit_states(self):
        self.brief.pop('delivery_policy')
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET result=? WHERE id='t_root'", (self.plan(),))
        args = {k: self.args[k] for k in ('draft_version', 'variant', 'shot_ids', 'prompt')}
        with self.assertRaisesRegex(ValueError, '严格计划协议'):
            final.save(workflow, self.root, args)
        self.save()
        self.assertEqual(self.draft()['result']['generation_plan']['variants']['15s']['selection_reason'], self.args['grouping_reason'])

    def test_missing_typed_tool_stops_before_paid_request_without_faking_native_catalog(self):
        names = ['kanban_show', 'kanban_complete', 'kanban_save_draft', 'kanban_read_result']
        request = {'messages': [], 'tools': [{'function': {'name': n}} for n in names]}
        calls = []
        with patch.object(workflow, 'park_worker') as parked, self.assertRaises(SystemExit):
            workflow.execute_model(self.root, request, lambda req: calls.append(req))
        self.assertEqual(calls, [])
        self.assertEqual(parked.call_args.kwargs['code'], 'tool_unavailable')
        self.assertEqual([t['function']['name'] for t in request['tools']], names)

    def test_supplementary_fields_and_legacy_unit_ids_survive_typed_update(self):
        first = self.save()
        draft = self.draft()
        metadata = draft['metadata']
        metadata['handoff_schemas'].reverse()
        metadata['resolutions'] = {'decision-1': '已取得一致部门版本'}
        changed = workflow.save_progress(self.root, {'draft_version': first['version'], 'changes': [
            {'path': '/metadata/handoff_schemas', 'value': metadata['handoff_schemas']},
            {'path': '/metadata/resolutions', 'value': metadata['resolutions']},
            {'path': '/result/variants/15s/0/unit_id', 'value': 'existing-15s'},
            {'path': '/result/staging_assets', 'value': [{'assetId': 'existing'}]}]})
        saved = self.save(draft_version=changed['version'], prompt='只改这里')
        self.assertEqual(saved['saved_unit']['unit_id'], 'existing-15s')
        self.assertEqual(self.draft()['metadata'], metadata)
        self.assertEqual(self.draft()['result']['staging_assets'], [{'assetId': 'existing'}])

    def test_dependency_schema_identity_and_root_edges_are_not_guessed(self):
        with closing(sqlite3.connect(self.database)) as conn:
            original = conn.execute("SELECT result FROM tasks WHERE id='t_camera'").fetchone()[0]
        for value in ['[]', '{broken', json.dumps({**json.loads(original), 'brief_hash': 'old'})]:
            with closing(sqlite3.connect(self.database)) as conn, conn:
                conn.execute("UPDATE tasks SET result=? WHERE id='t_camera'", (value,))
            with self.assertRaises(ValueError):
                self.save()
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET result=? WHERE id='t_camera'", (original,))
            conn.execute("DELETE FROM task_links WHERE parent_id='t_root' AND child_id='t_camera'")
        with self.assertRaises(ValueError):
            self.save()

    def test_duration_formats_and_ambiguity(self):
        for value, expected in [(8, 8), ('８秒', 8), ('4–10s (6s)', 6), ('00:12.5', 12.5), ('10s(CUT_1 4s+CUT_2 6s)', 10)]:
            self.assertEqual(final.seconds(value), expected)
        for value in [True, 0, float('nan'), '4–10s (8s)', '00:70', '10s(CUT_1 4s+CUT_2 7s)', 'maybe 8']:
            with self.assertRaises(ValueError):
                final.seconds(value)

    def test_multi_shot_template_rejects_extra_heading_before_saving(self):
        prompt = '\n\n'.join((
            '## 模块二：多镜头形式/Multi-Shot Breakdown',
            '### 参考引用/References\n- 场景：@测试场景图，说明：门与墙位置固定。',
            '### 剧情概述/Logline\n人物走近门并停下。',
            '### 声音设计/Sound Design\n无背景音乐；保留脚步与风声。',
            '### 全场空间基准/Master Spatial Blocking\n门在屏幕右侧。',
            '### 镜头 01/Shot 01\n- 镜头时长/Duration：00:00 - 00:04（4 秒）\n- 光学规格/Lens & Depth：标准镜头。\n- 画面与运镜/Framing & Camera Motion：平视推近。\n- 主体物理动作/Choreography：人物迈步。\n- 表演卡点与情绪/Performance Sync Cue：脚触地时抬眼。\n- 灯光与光影/Lighting & Shadow：门侧光稳定。',
            '### 镜头 02/Shot 02\n- 镜头时长/Duration：00:04 - 00:08（4 秒）\n- 光学规格/Lens & Depth：中焦浅景深。\n- 画面与运镜/Framing & Camera Motion：切到近景。\n- 主体物理动作/Choreography：人物停下。\n- 表演卡点与情绪/Performance Sync Cue：停步后屏住呼吸。\n- 灯光与光影/Lighting & Shadow：门侧光继续。',
        ))
        final.validate_sws_prompt_layout(prompt)
        with self.assertRaisesRegex(ValueError, '主体物理动作'):
            final.validate_sws_prompt_layout(prompt.replace('- 主体物理动作/Choreography：人物停下。', '人物停下。'))
        with self.assertRaisesRegex(ValueError, '只写在参考引用栏目'):
            final.validate_sws_prompt_layout(prompt.replace('人物停下。', '@人物图 停下。'))
        with self.assertRaisesRegex(ValueError, '额外三级标题'):
            final.validate_sws_prompt_layout(prompt + '\n\n### 本组硬性约束\n保持空间连续。')

    def test_sws_sound_cannot_cancel_its_declared_speaker(self):
        prompt = '\n\n'.join((
            '## 模块一：一镜到底形式/Single Take',
            '### 一镜到底硬性约束/Single Take Strict Constraints\n保持连续。',
            '### 参考引用/References\n- 人物：@旁白音色，说明：固定音色。',
            '### 剧情概述/Logline\n守军看向城外。',
            '### 声音设计/Sound Design\n旁白念出军令；无解说旁白。',
            '### 空间关系/Spatial Blocking\n守军在城头。',
            '### 动作调度/Subject Choreography\n守军握紧盾牌。',
            '### 镜头设计/Camera & Cinematography\n- 镜头时长/Duration：4 秒。\n- 光学规格/Lens & Depth：标准焦段。\n- 运镜方式/Camera Movement：缓推。\n- 表演卡点与情绪/Performance Sync Cue：停在握盾动作。\n- 灯光与光影/Lighting & Shadow：火光来自城外。',
        ))
        with self.assertRaisesRegex(ValueError, '不能同时禁止旁白'):
            final.validate_sws_prompt_layout(prompt, '旁白（OV）')
        final.validate_sws_prompt_layout(prompt.replace('无解说旁白', '无额外解说'), '旁白（OV）')
        with self.assertRaisesRegex(ValueError, '不能同时禁止人声'):
            final.validate_sws_prompt_layout(prompt.replace('无解说旁白', '无任何人声'), '旁白（OV）')

    def test_sws_save_requires_timed_dialogue_in_sound_design(self):
        self.brief['dialogue_audio'] = [{'speaker': '林夏', 'text': '别走。', 'time_range': '0-2'}]
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET body=body || ? WHERE id='t_worker'", ('\nexpected_schema: final-video-prompts/v3',))
            conn.execute("UPDATE tasks SET result=? WHERE id='t_root'", (self.plan(),))
        prompt = '\n\n'.join((
            '## 模块一：一镜到底形式/Single Take',
            '### 一镜到底硬性约束/Single Take Strict Constraints\n保持连续。',
            '### 参考引用/References\n- 场景：@测试场景图，说明：锁定门和墙的具体位置与墙面材质。',
            '### 剧情概述/Logline\n林夏走向门。',
            '### 声音设计/Sound Design\n脚步与风声。',
            '### 空间关系/Spatial Blocking\n林夏在画面左侧。',
            '### 动作调度/Subject Choreography\n林夏迈步。',
            '### 镜头设计/Camera & Cinematography\n- 镜头时长/Duration：0-17秒。\n- 光学规格/Lens & Depth：标准焦段。\n- 运镜方式/Camera Movement：缓推。\n- 表演卡点与情绪/Performance Sync Cue：说话后停步。\n- 灯光与光影/Lighting & Shadow：门侧光稳定。',
        ))
        args = {'draft_version': '', 'variant': '30s', 'shot_ids': ['CUT_1', 'CUT_2', 'CUT_3'], 'prompt': prompt}
        with self.assertRaisesRegex(ValueError, '缺少根方案逐字对白'):
            final.save(workflow, self.root, args)
        with self.assertRaisesRegex(ValueError, '同一行标明根方案说话人'):
            final.save(workflow, self.root, {**args, 'prompt': prompt.replace('脚步与风声。', '小周说「别走。」；脚步与风声。')})
        final.save(workflow, self.root, {**args, 'prompt': prompt.replace('脚步与风声。', '林夏说「别走。」；脚步与风声。')})


if __name__ == '__main__':
    unittest.main()
