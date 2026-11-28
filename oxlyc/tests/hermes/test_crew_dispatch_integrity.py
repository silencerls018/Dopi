import importlib.util
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

plugin = Path(__file__).resolve().parents[2] / 'resources/hermes-plugins/oxlyc-project-board'
spec = importlib.util.spec_from_file_location('dispatch_gate_test', plugin / 'crew_gate.py')
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)


class DispatchIntegrityTest(unittest.TestCase):
    def test_real_roles_and_final_edges_while_acceptance_disabled(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {'HERMES_KANBAN_TASK': 'root', 'OXLYC_CREW_ACCEPTANCE_ENABLED': '0'}):
            root = Path(tmp)
            directory = root / 'kanban/boards/b'
            directory.mkdir(parents=True)
            with sqlite3.connect(directory / 'kanban.db') as db:
                db.execute('CREATE TABLE tasks (id TEXT, assignee TEXT, body TEXT, project_id TEXT)')
                db.execute('CREATE TABLE task_links (parent_id TEXT, child_id TEXT)')
                db.execute('INSERT INTO tasks VALUES (?,?,?,?)', ('root', 'film-director', 'stage: root_orchestration\ntask_kind: video_prompt', 'p'))
                for role in ['cinematographer', 'gaffer', 'production-designer']:
                    db.execute('INSERT INTO tasks VALUES (?,?,?,?)', (role, role, '', 'p'))
                    db.execute('INSERT INTO task_links VALUES (?,?)', ('root', role))
            db.close()
            with self.assertRaisesRegex(ValueError, '不能用导演草稿卡'):
                gate.check_creation(root, 'b', 'p', {'assignee': 'film-director', 'parents': ['root'], 'body': '15秒草稿'})
            self.assertEqual(gate.check_creation(root, 'b', 'p', {'assignee': 'gaffer', 'parents': ['root']}), {'idempotency_key': 'root:gaffer'})
            final = {'assignee': 'film-director', 'parents': ['cinematographer', 'gaffer'], 'body': 'stage: final_synthesis'}
            self.assertEqual(gate.check_creation(root, 'b', 'p', final)['idempotency_key'], 'root:final-synthesis')
            with self.assertRaisesRegex(ValueError, '美术独立交付'):
                gate.check_creation(root, 'b', 'p', {**final, 'parents': final['parents'] + ['production-designer']})


if __name__ == '__main__':
    unittest.main()
