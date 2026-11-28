"""Native Hermes create/complete/claim + OXLYC saves; no model or live board.

Run with the managed Hermes interpreter. All state is in a temporary directory.
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


class NativeFinalSourceTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='oxlyc-原生兼容 空格-')
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        env = patch.dict(os.environ, {'HERMES_HOME': str(self.root), 'HERMES_PROFILE': 'film-director'})
        env.start(); self.addCleanup(env.stop)
        for name in ('HERMES_KANBAN_TASK', 'HERMES_KANBAN_RUN_ID', 'HERMES_KANBAN_BOARD', 'HERMES_SESSION_ID'):
            os.environ.pop(name, None)
        from hermes_cli import kanban_db
        from hermes_cli.kanban_db_connect import connect
        self.kb = kanban_db
        self.project = 'oxlyc-project-not-in-hermes-registry'
        self.board = 'oxlyc-' + hashlib.sha256(self.project.encode()).hexdigest()[:20]
        workdir = self.root / '中文项目'; workdir.mkdir()
        self.kb.create_board(self.board, project_id=self.project, default_workdir=str(workdir))
        self.directory = self.root / 'kanban' / 'boards' / self.board
        self.conn = connect(self.directory / 'kanban.db'); self.addCleanup(self.conn.close)
        source = Path(__file__).resolve().parents[2] / 'resources/hermes-plugins/oxlyc-project-board/__init__.py'
        spec = importlib.util.spec_from_file_location('native_final_plugin', source)
        self.plugin = importlib.util.module_from_spec(spec); spec.loader.exec_module(self.plugin)
        self.workdir = workdir

    def create(self, role, parents=(), body='task_kind: video_prompt'):
        return self.kb.create_task(self.conn, title='native ' + role, assignee=role,
            parents=parents, body=body, board=self.board,
            workspace_kind='dir', workspace_path=str(self.workdir))

    def finish(self, task_id, value):
        claimed = self.kb.claim_task(self.conn, task_id)
        self.assertIsNotNone(claimed)
        self.assertTrue(self.kb.complete_task(self.conn, task_id, result=json.dumps(value, ensure_ascii=False),
            expected_run_id=claimed.current_run_id, fire_lifecycle_hook=False))

    def fixture(self, broken=False):
        root = self.create('film-director', body='stage: root_orchestration\ntask_kind: video_prompt')
        camera, light = [self.create(role, [root]) for role in ('cinematographer', 'gaffer')]
        task = self.create('film-director', [camera, light], 'stage: final_synthesis\ntask_kind: video_prompt')
        identity = dict(root_task_id=root, brief_id=root, brief_hash='brief-v1:' + root)
        self.finish(root, {'schema': 'director-plan/v1', 'brief': {**identity, 'task_kind': 'video_prompt',
            'delivery_policy': 'delivery-first/v1', 'cut_plan': [{'cut_id': 'CUT_1', 'duration': 8, 'audible_speaker': '甲'}]}})
        for task_id, role, schema in [(camera, 'cinematographer', 'cinematography-handoff/v2'), (light, 'gaffer', 'lighting-handoff/v2')]:
            self.finish(task_id, {**identity, 'schema': schema, 'role': role, 'task_id': task_id,
                'status': 'complete', **({'brief_hash': 'foreign-version'} if broken and role == 'gaffer' else {})})
        claimed = self.kb.claim_task(self.conn, task)
        self.assertIsNotNone(claimed)
        os.environ.update(HERMES_KANBAN_BOARD=self.board, HERMES_KANBAN_TASK=task,
                          HERMES_KANBAN_RUN_ID=str(claimed.current_run_id))
        self.ids, self.task = [root, camera, light, task], task
        self.assertEqual([self.kb.get_task(self.conn, t).project_id for t in self.ids], [None] * 4)
        self.args = {'draft_version': '', 'variant': '15s', 'shot_ids': ['CUT_1'], 'prompt': '完整中文正文；他说：“别走。”'}

    def assert_parked(self):
        self.assertEqual(self.kb.get_task(self.conn, self.task).status, 'blocked')
        self.assertEqual([self.kb.get_task(self.conn, t).status for t in self.ids[:-1]], ['done'] * 3)
        report = json.loads((self.directory / 'delivery-diagnostics' / (self.task + '.json')).read_text(encoding='utf-8'))
        self.assertTrue(report['stopped'])
        self.assertEqual(report['issues'][0]['code'], 'prompt_source_unavailable')
        self.assertEqual(report['issues'][0]['category'], 'system')

    def test_native_nullable_project_link_saves_both_variants_and_keeps_authoring_errors_local(self):
        self.fixture()
        bad = json.loads(self.plugin.save_prompt_unit({**self.args, 'shot_ids': ['unknown']}))
        self.assertFalse(bad['ok']); self.assertNotIn('stopped', bad)
        self.assertEqual(self.kb.get_task(self.conn, self.task).status, 'running')
        first = json.loads(self.plugin.save_prompt_unit(self.args)); self.assertTrue(first['ok'], first)
        second = json.loads(self.plugin.save_prompt_unit({**self.args, 'draft_version': first['version'], 'variant': '30s'}))
        self.assertTrue(second['ok'], second)
        draft = self.plugin.workflow.revisions.patch_draft(self.directory, self.task, second['complete_result'])
        for variant in ('15s', '30s'):
            self.assertEqual(draft['result']['variants'][variant][0]['prompt'], self.args['prompt'])
        self.assertEqual([self.kb.get_task(self.conn, t).project_id for t in self.ids], [None] * 4)
        self.assertEqual(self.kb.get_task(self.conn, self.task).status, 'running')

    def test_source_failure_at_save_uses_native_park_and_next_provider_is_never_called(self):
        self.fixture(broken=True)
        result = json.loads(self.plugin.save_prompt_unit(self.args))
        self.assertEqual((result['ok'], result['stopped'], result['retryable']), (False, True, False))
        self.assertEqual(result['code'], 'prompt_source_unavailable')
        self.assert_parked()
        with self.assertRaises(SystemExit):
            self.plugin.workflow.execute_model(self.root, {}, lambda _: self.fail('parked worker must not call model'))

    def test_source_failure_before_first_model_request_uses_same_native_park(self):
        self.fixture(broken=True)
        tools = ['kanban_show', 'kanban_complete', 'kanban_read_result', 'kanban_save_draft', 'kanban_save_prompt_unit']
        request = {'messages': [], 'tools': [{'function': {'name': name}} for name in tools]}
        with self.assertRaises(SystemExit):
            self.plugin.workflow.execute_model(self.root, request, lambda _: self.fail('bad source must not call model'))
        self.assert_parked()


if __name__ == '__main__':
    unittest.main()
