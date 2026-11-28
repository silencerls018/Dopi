"""Typed photographer saves, no model calls and no live board changes."""
from contextlib import closing
import copy
import json
import sqlite3
import unittest
from unittest.mock import patch

import test_workflow

workflow = test_workflow.workflow
camera = workflow.camera_sections


class CameraTest(unittest.TestCase):
    def setUp(self):
        test_workflow.WorkflowTest.setUp(self)
        self.brief = dict(brief_id='t_root', brief_hash='brief-v1:t_root', task_kind='video_prompt',
            format_mode='multi_cut', total_duration=12, cut_plan=[
                dict(cut_id='C01', duration=8, director_shot_id='DS1', must_see_requirement_ids=['r1']),
                dict(cut_id='C02', duration=4, director_shot_id='DS2', must_see_requirement_ids=['r2'])])
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET project_id=NULL,body='stage: department_handoff\ntask_kind: video_prompt'")
            conn.execute('INSERT INTO tasks VALUES(?,?,?,?,?,?,?)', ('t_root', 'done', 1, None,
                json.dumps(dict(schema='director-plan/v1', brief=self.brief)), 'film-director', 'stage: root_orchestration'))
            conn.execute("INSERT INTO task_links VALUES('t_root','t_worker')")
        self.args = dict(draft_version='', section='overview', **{k: '原文“别走”。缓推/slow push-in，' + k for k in camera.COMMON})

    def save(self, **changes):
        return camera.save(workflow, self.root, {**self.args, **changes})

    def cut(self, number=1, **changes):
        return dict(section='cut', cut_id='C0' + str(number), movement_rationale='服务强装冷静的表演，不炫技。',
            first_frame_subjects=['林夏画左中景，面向画右的门。'],
            visibility_coverage=[{**{k: '明确创作说明' for k in camera.COVERAGE},
                                  'requirement_id': 'r' + str(number), 'coverage_status': 'covered'}], **changes)

    def draft(self):
        return json.loads(workflow.revisions.draft_path(self.directory, 't_worker').read_text(encoding='utf-8'))

    def test_native_null_owner_flat_save_and_complete_receipt_preserve_prose_and_timing(self):
        saved = self.save()
        for number in (1, 2):
            saved = self.save(draft_version=saved['version'], **self.cut(number))
        draft = self.draft()
        self.assertEqual(draft['result']['schema'], 'cinematography-handoff/v2')
        self.assertEqual([c['duration'] for c in draft['result']['cuts']], [8, 4])
        self.assertEqual([c['emotion_source_shot_id'] for c in draft['result']['cuts']], ['DS1', 'DS2'])
        self.assertEqual(draft['result']['cuts'][0]['camera']['movement'], self.args['movement'])
        self.assertEqual(workflow.revisions.patch_draft(self.directory, 't_worker', saved['complete_result']), draft)
        with closing(sqlite3.connect(self.database)) as conn:
            self.assertEqual(conn.execute("SELECT status,result,project_id FROM tasks WHERE id='t_worker'").fetchone(), ('running', None, None))

    def test_identical_retry_stale_conflict_and_local_edit_preserve_other_cut(self):
        first = self.save()
        self.assertTrue(self.save()['already_saved'])
        saved = self.save(draft_version=first['version'], **self.cut())
        saved = self.save(draft_version=saved['version'], **self.cut(2))
        before = copy.deepcopy(self.draft()['result']['cuts'][1])
        self.save(draft_version=saved['version'], **self.cut(), framing='只改这一镜构图')
        self.assertEqual(self.draft()['result']['cuts'][1], before)
        with self.assertRaisesRegex(ValueError, '版本已变化'):
            self.save(draft_version=saved['version'], **self.cut(), framing='旧版本覆盖')

    def test_unknown_skipped_duplicate_coverage_and_timing_inputs_rejected_without_losing_progress(self):
        first = self.save()
        for changes in (self.cut(2), {**self.cut(), 'cut_id': 'foreign'}, {**self.cut(), 'visibility_coverage': []},
                        {**self.cut(), 'visibility_coverage': self.cut()['visibility_coverage'] * 2}, {'duration': 2}):
            before = self.draft()
            with self.assertRaises(ValueError):
                self.save(draft_version=first['version'], **changes)
            self.assertEqual(self.draft(), before)

    def test_partial_is_not_promoted_to_covered_and_metadata_matches(self):
        first = self.save()
        cut = self.cut(); cut['visibility_coverage'][0]['coverage_status'] = 'partial'
        self.save(draft_version=first['version'], **cut, director_decisions_needed=['D1：台词节奏不能压缩，需要导演确认覆盖方式。'])
        self.assertEqual(self.draft()['result']['status'], 'needs_director_decision')
        self.assertEqual(self.draft()['metadata']['status'], 'needs_director_decision')
        self.assertEqual(self.draft()['result']['cuts'][0]['visibility_coverage'][0]['coverage_status'], 'partial')
        self.assertEqual(len(self.draft()['result']['director_decisions_needed']), 1)
        version = workflow.revisions.digest(self.draft())
        self.save(draft_version=version, **self.cut(), director_decisions_needed=[])
        self.assertEqual(self.draft()['result']['director_decisions_needed'], [])
        self.assertEqual(self.draft()['result']['status'], 'complete')

    def test_foreign_source_stops_before_provider_and_invalid_authoring_does_not(self):
        request = {'messages': [], 'tools': [{'function': {'name': n}} for n in
            ('kanban_show', 'kanban_complete', 'kanban_read_result', 'kanban_save_camera_section')]}
        calls = []
        workflow.execute_model(self.root, request, lambda r: calls.append(r) or {'choices': []})
        self.assertEqual(len(calls), 1)
        self.assertIn('section=cut', calls[0]['messages'][0]['content'])
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET project_id='foreign' WHERE id='t_root'")
        with patch.object(workflow, 'park_worker') as parked, self.assertRaises(SystemExit):
            workflow.execute_model(self.root, request, lambda _: self.fail('must not pay for bad source'))
        self.assertEqual(parked.call_args.kwargs['code'], 'camera_source_unavailable')

    def test_tool_routing_checkpoint_and_complete_inner_envelope_only(self):
        checkpoint = workflow.checkpoint
        task = dict(assignee='cinematographer', body='stage: department_handoff\ntask_kind: video_prompt')
        self.assertTrue(checkpoint.typed_camera(task))
        self.assertTrue(checkpoint.typed_camera({**task, 'body': 'stage: department_work\ntask_kind: video_prompt'}))
        self.assertFalse(checkpoint.typed_camera({**task, 'body': task['body'] + '\ncrew-repair-scope/v1 {}'}))
        self.assertEqual(checkpoint.next_step(task, {})['stage'], 'camera_sections')
        creative = {**task, 'body': task['body'] + '\ncreative_workflow: director-acting-dp/v1'}
        self.assertFalse(checkpoint.typed_camera(creative))
        step = checkpoint.next_step(creative, {'result': {'cuts': [{'cut_id': 'cut_01'}]}})
        self.assertEqual(step['saved_cuts'], 1)
        self.assertIn('kanban_save_draft', step['instruction'])
        self.assertIn('kanban_save_camera_section 不适用', step['instruction'])
        raw = json.dumps({'calls': [{'name': 'kanban_save_camera_section', 'arguments': self.args}]}, ensure_ascii=False)
        self.assertIsNotNone(workflow.tool_response.repair_save_envelope(raw[:-1] + '}]}'))
        self.assertIsNone(workflow.tool_response.repair_save_envelope(raw[:len(raw)//2]))
        response = {'choices': [{'finish_reason': 'length', 'message': {'tool_calls': [{'function': {'name': 'tool_call', 'arguments': '{broken'}}]}}]}
        _, info = workflow.tool_response.normalize(response)
        self.assertEqual(info['parse_errors'][0]['argument_chars'], 7)
        self.assertNotIn('broken', json.dumps(info))



    def test_empty_must_see_allows_authored_coverage(self):
        brief = copy.deepcopy(self.brief)
        for cut in brief["cut_plan"]:
            cut["must_see_requirement_ids"] = []
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute(
                "UPDATE tasks SET result=? WHERE id=?",
                (json.dumps(dict(schema="director-plan/v1", brief=brief)), "t_root"),
            )
        first = self.save()
        cut = self.cut()
        self.save(draft_version=first["version"], **cut)
        # invented coverage ids are stripped when brief has no structured must_see
        self.assertEqual(self.draft()["result"]["cuts"][0]["visibility_coverage"], [])
        version = workflow.revisions.digest(self.draft())
        self.save(draft_version=version, **{**self.cut(), "visibility_coverage": []})
        self.assertEqual(self.draft()["result"]["cuts"][0]["visibility_coverage"], [])

    def test_prefers_root_orchestration_when_revision_also_parent(self):
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute(
                "INSERT INTO tasks VALUES(?,?,?,?,?,?,?)",
                (
                    "t_rev",
                    "blocked",
                    None,
                    None,
                    "{}",
                    "film-director",
                    "stage: director_revision",
                ),
            )
            conn.execute("INSERT INTO task_links VALUES(?,?)", ("t_rev", "t_worker"))
        first = self.save()
        self.save(draft_version=first["version"], **self.cut())
        self.assertEqual(self.draft()["result"]["cuts"][0]["cut_id"], "C01")

if __name__ == '__main__':
    unittest.main()
