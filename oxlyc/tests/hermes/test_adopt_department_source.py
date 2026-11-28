"""Same-root handoff replacement keeps final synthesis on one verified source."""
import json
import unittest

from test_final_source_compatibility import NativeFinalSourceTest


class AdoptDepartmentSourceTest(unittest.TestCase):
    setUp = NativeFinalSourceTest.setUp
    create = NativeFinalSourceTest.create
    finish = NativeFinalSourceTest.finish

    def fixture(self):
        root = self.create('film-director', body='stage: root_orchestration\ntask_kind: video_prompt')
        camera = self.create('cinematographer', [root], 'stage: department_handoff\ntask_kind: video_prompt')
        light = self.create('gaffer', [root], 'stage: department_handoff\ntask_kind: video_prompt')
        final = self.create('film-director', [camera, light],
            'stage: final_synthesis\ntask_kind: video_prompt\nroot_task_id: ' + root +
            '\ndepartment_task_map:\n- cinematographer: ' + camera +
            '\n- gaffer: ' + light + '\n读取 camera_plan/v2 与 lighting_plan/v2')
        identity = dict(root_task_id=root, brief_id=root, brief_hash='brief-v1:' + root,
            task_kind='video_prompt', format_mode='controlled_multi_shot_sequence', total_duration=8)
        cuts = [{'cut_id': 'CUT-01', 'duration': 8}]
        self.finish(root, {'schema': 'director-plan/v1', 'brief': {**identity,
            'cut_plan': [{'cut_id': 'CUT-01', 'duration': 8, 'audible_speaker': ''}]}})
        self.finish(camera, {**identity, 'schema': 'cinematography-handoff/v2', 'role': 'cinematographer',
            'task_id': camera, 'status': 'needs_director_decision', 'cuts': cuts})
        self.finish(light, {**identity, 'schema': 'lighting-handoff/v2', 'role': 'gaffer',
            'task_id': light, 'status': 'complete'})
        claimed = self.kb.claim_task(self.conn, final)
        self.assertIsNotNone(claimed)
        self.assertTrue(self.kb.block_task(self.conn, final, reason='最终提示词来源检查失败：摄影结果待导演裁决',
            kind='capability', expected_run_id=claimed.current_run_id))
        obsolete = self.create('cinematographer', [camera],
            'stage: department_handoff\ntask_kind: video_prompt\nsource_department_task_id: ' + camera)
        self.assertTrue(self.kb.block_task(self.conn, obsolete, reason='作废的修复卡'))
        self.kb.link_tasks(self.conn, obsolete, final)
        replacement = self.create('cinematographer', [root],
            'stage: department_handoff\ntask_kind: video_prompt\nsource_department_task_id: ' + camera)
        self.finish(replacement, {**identity, 'schema': 'cinematography-handoff/v2', 'role': 'cinematographer',
            'task_id': replacement, 'status': 'complete', 'cuts': cuts})
        self.kb.link_tasks(self.conn, replacement, final)
        return camera, light, final, obsolete, replacement

    def test_replacement_removes_stale_sources_and_unblocks_final(self):
        camera, light, final, obsolete, replacement = self.fixture()
        value = self.plugin.revisions.adopt_department_source(self.root, self.board, self.project,
            {'final_task_id': final, 'source_task_id': camera, 'replacement_task_id': replacement})
        self.assertEqual(value['authoritative_source_task_id'], replacement)
        self.assertEqual(set(value['removed_parent_task_ids']), {camera, obsolete})
        self.assertEqual(set(self.kb.parent_ids(self.conn, final)), {light, replacement})
        self.assertEqual(self.kb.get_task(self.conn, final).status, 'ready')
        body = self.kb.get_task(self.conn, final).body
        self.assertIn('- cinematographer: ' + replacement, body)
        self.assertNotIn(camera, body)
        self.assertIn('cinematography-handoff/v2', body)
        package, metadata = self.plugin.workflow.final_units._source_package(
            self.conn, {'task_id': final, 'project': self.project},
            dict(self.conn.execute('SELECT * FROM tasks WHERE id=?', (final,)).fetchone()))
        self.assertEqual(package['shots'][0]['shot_id'], 'CUT-01')
        self.assertEqual(metadata['parent_task_ids'], sorted([light, replacement]))

    def test_incomplete_replacement_keeps_links_unchanged(self):
        camera, light, final, obsolete, replacement = self.fixture()
        before = self.kb.parent_ids(self.conn, final)
        result = json.loads(self.kb.get_task(self.conn, replacement).result)
        result['status'] = 'needs_director_decision'
        self.conn.execute('UPDATE tasks SET result=? WHERE id=?', (json.dumps(result), replacement))
        self.conn.commit()
        with self.assertRaisesRegex(ValueError, '身份、状态或时长'):
            self.plugin.revisions.adopt_department_source(self.root, self.board, self.project,
                {'final_task_id': final, 'source_task_id': camera, 'replacement_task_id': replacement})
        self.assertEqual(self.kb.parent_ids(self.conn, final), before)


if __name__ == '__main__':
    unittest.main()
