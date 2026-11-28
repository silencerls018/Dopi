"""Isolated product tolerance: no production writes, model calls or script rewrites."""
from contextlib import closing
import importlib.util
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('soft_delivery_gate', Path(__file__).with_name('crew_gate.py'))
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)


class SoftDeliveryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.board = 'oxlyc-test'
        self.directory = self.root / 'kanban' / 'boards' / self.board
        self.directory.mkdir(parents=True)
        self.database = self.directory / 'kanban.db'
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute('CREATE TABLE tasks(id TEXT,assignee TEXT,project_id TEXT,body TEXT)')
            conn.execute('CREATE TABLE task_links(parent_id TEXT,child_id TEXT)')
            body = 'stage: root_orchestration\ntask_kind: video_prompt\ncreative_workflow: director-acting-dp/v1'
            conn.execute('INSERT INTO tasks VALUES(?,?,?,?)', ('t_root', 'film-director', 'project-a', body))
            for task, role in [('t_actor','gaffer'), ('t_dp','cinematographer'), ('t_art','production-designer')]:
                conn.execute('INSERT INTO tasks VALUES(?,?,?,?)', (task, role, 'project-a', 'stage: department_handoff'))
                conn.execute('INSERT INTO task_links VALUES(?,?)', ('t_root',task))
            conn.execute("INSERT INTO task_links VALUES('t_actor','t_dp')")
        env = patch.dict(os.environ, HERMES_KANBAN_TASK='t_root', HERMES_KANBAN_RUN_ID='1')
        env.start(); self.addCleanup(env.stop)

    def test_redundant_root_and_parallel_art_edges_are_normalized_from_verified_current_tasks(self):
        for parents in [['t_root','t_actor','t_dp','t_art'], ['t_actor','t_dp','t_art'], ['t_actor','t_dp']]:
            args = dict(assignee='oxlyc-program-assembly', parents=parents,
                        body='stage: final_synthesis\ntask_kind: video_prompt')
            checked = gate.check_creation(self.root, self.board, 'project-a', args)
            self.assertEqual(checked['parents'], ['t_actor','t_dp'])
            self.assertEqual(args['parents'], parents)
        with closing(sqlite3.connect(self.database)) as conn:
            self.assertEqual(conn.execute('SELECT count(*) FROM task_links').fetchone()[0], 4)

    def test_missing_or_old_department_sources_are_still_rejected(self):
        for parents in [['t_root','t_art'], ['t_actor','t_missing'], ['t_dp']]:
            with self.assertRaises(ValueError):
                gate.check_creation(self.root, self.board, 'project-a', dict(assignee='oxlyc-program-assembly',
                    parents=parents, body='stage: final_synthesis'))
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("DELETE FROM task_links WHERE parent_id='t_root' AND child_id='t_art'")
        with self.assertRaises(ValueError):
            gate.check_creation(self.root, self.board, 'project-a', dict(assignee='oxlyc-program-assembly',
                parents=['t_actor','t_dp','t_art'], body='stage: final_synthesis'))

    def test_submission_repair_gets_fresh_idle_allowance_without_disabling_repeat_failure_protection(self):
        current = dict(id='t_root', current_run_id=1, started_at=100, status='running', body='stage: root_orchestration')
        file = self.directory / 'submission-attempts/t_root-1.model-progress.json'
        gate.revisions.atomic_json(file, {'idle_requests': 23, 'content_versions': ['saved'], 'tool_ratio': {'creation_tools': 4}})
        issues = [dict(code='creative_contract',path='brief.field',message='缺少必要创作内容')]
        with patch.object(gate, 'park_delivery_run', return_value=True) as parked:
            self.assertFalse(gate.limit_delivery_repair(self.root, self.board, current, issues))
            state = json.loads(file.read_text())
            self.assertEqual(state['idle_requests'], 0)
            self.assertEqual(state['content_versions'], ['saved'])
            self.assertEqual(state['tool_ratio']['creation_tools'], 4)
            parked.assert_not_called()
            self.assertTrue(gate.limit_delivery_repair(self.root, self.board, current, issues))
            parked.assert_called_once()


if __name__ == '__main__':
    unittest.main()
