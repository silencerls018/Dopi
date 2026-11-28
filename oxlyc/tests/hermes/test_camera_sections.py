"""Native Hermes board binding + incremental camera handoff; no paid requests."""
import json
import os
import unittest

from test_final_source_compatibility import NativeFinalSourceTest


class NativeCameraSectionsTest(unittest.TestCase):
    setUp = NativeFinalSourceTest.setUp
    create = NativeFinalSourceTest.create
    finish = NativeFinalSourceTest.finish

    def test_camera_can_resume_native_nullable_task_without_touching_root_or_marking_done(self):
        root = self.create('film-director', body='stage: root_orchestration\ntask_kind: video_prompt')
        camera = self.create('cinematographer', [root], 'stage: department_handoff\ntask_kind: video_prompt')
        self.finish(root, dict(schema='director-plan/v1', brief=dict(brief_id=root, brief_hash='brief-v1:' + root,
            task_kind='video_prompt', format_mode='single_take', total_duration=8,
            cut_plan=[dict(cut_id='C01', duration=8, director_shot_id='DS1', must_see_requirement_ids=[])])))
        claim = self.kb.claim_task(self.conn, camera)
        os.environ.update(HERMES_KANBAN_BOARD=self.board, HERMES_KANBAN_TASK=camera, HERMES_KANBAN_RUN_ID=str(claim.current_run_id))
        module = self.plugin.workflow.camera_sections
        args = dict(draft_version='', section='overview', **{k: '摄影专业原文：' + k for k in module.COMMON})
        saved = json.loads(self.plugin.save_camera_section(args))
        self.assertTrue(saved['ok'], saved)
        saved = json.loads(self.plugin.save_camera_section({**args, 'draft_version': saved['version'], 'section': 'cut',
            'cut_id': 'C01', 'movement_rationale': '静止机位/static shot 服务倾听。', 'first_frame_subjects': [], 'visibility_coverage': []}))
        self.assertTrue(saved['ok'], saved)
        draft = self.plugin.workflow.revisions.patch_draft(self.directory, camera, saved['complete_result'])
        self.assertEqual(draft['result']['cuts'][0]['duration'], 8)
        self.assertEqual(draft['result']['schema'], 'cinematography-handoff/v2')
        self.assertEqual(self.kb.get_task(self.conn, camera).status, 'running')
        self.assertIsNone(self.kb.get_task(self.conn, camera).project_id)
        self.assertEqual(self.kb.get_task(self.conn, root).status, 'done')
        # The generic receipt feeds the existing complete gate; this test does
        # not counterfeit its acceptance or launch the downstream director.

    def test_unstructured_coverage_ids_are_ignored_without_duplicate_error(self):
        root = self.create('film-director', body='stage: root_orchestration\ntask_kind: video_prompt')
        camera = self.create('cinematographer', [root], 'stage: department_handoff\ntask_kind: video_prompt')
        self.finish(root, dict(schema='director-plan/v1', brief=dict(brief_id=root, brief_hash='brief-v1:' + root,
            task_kind='video_prompt', format_mode='single_take', total_duration=8,
            cut_plan=[dict(cut_id='C01', duration=8, director_shot_id='DS1', must_see_requirement_ids=[])])))
        claim = self.kb.claim_task(self.conn, camera)
        os.environ.update(HERMES_KANBAN_BOARD=self.board, HERMES_KANBAN_TASK=camera, HERMES_KANBAN_RUN_ID=str(claim.current_run_id))
        module = self.plugin.workflow.camera_sections
        overview = dict(draft_version='', section='overview', **{k: '摄影专业原文：' + k for k in module.COMMON})
        saved = json.loads(self.plugin.save_camera_section(overview))
        coverage = [dict(dict.fromkeys(module.COVERAGE, '同一自填编号'), coverage_status='covered') for _ in range(2)]
        saved = json.loads(self.plugin.save_camera_section({**overview, 'draft_version': saved['version'], 'section': 'cut',
            'cut_id': 'C01', 'movement_rationale': '固定机位承接表演。', 'first_frame_subjects': [],
            'visibility_coverage': coverage}))
        self.assertTrue(saved['ok'], saved)
        draft = self.plugin.workflow.revisions.patch_draft(self.directory, camera, saved['complete_result'])
        self.assertEqual(draft['result']['cuts'][0]['visibility_coverage'], [])


if __name__ == '__main__':
    unittest.main()
