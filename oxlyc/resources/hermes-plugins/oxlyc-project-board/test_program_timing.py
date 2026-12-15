"""Real Hermes DB and local program runner; no language-model calls."""
from contextlib import closing, redirect_stdout
import copy
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from hermes_cli import kanban_db as kb

HERE = Path(__file__).parent
spec = importlib.util.spec_from_file_location('timing_program_runner', HERE / 'crew_program_runner.py')
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


class ProgramTimingTest(unittest.TestCase):
    def test_native_dependencies_and_dp_final_schedule(self):
        fixture = json.loads((HERE / 'test_dp_timing_fixture.json').read_text(encoding='utf-8'))
        self.run_fixture(fixture)

    def test_native_dependencies_with_role_owned_template(self):
        from test_crew_template import fixture
        self.run_fixture(fixture(), new_template=True)

    def test_native_three_shots_one_21_second_unit(self):
        from test_current_template import sequence_fixture
        result = self.run_fixture(sequence_fixture(), new_template=True)
        units = result['variants']['30s']
        self.assertEqual(len(units), 1)
        self.assertEqual(units[0]['duration_seconds'], 21)
        self.assertEqual(units[0]['audible_speakers'], ['男子', '来人'])
        self.assertEqual(units[0]['shot_ids'], ['cut_01', 'cut_02', 'cut_03'])

    def test_native_visual_shots_and_continuous_narration_pass_both_gates(self):
        from test_visual_rhythm import visual_fixture
        result = self.run_fixture(visual_fixture(), new_template=True)
        unit = result['variants']['30s'][0]
        self.assertEqual(unit['shot_ids'], ['cut_01'])
        self.assertEqual(unit['duration_seconds'], 7)
        self.assertIn('镜头03 / Shot 03', unit['prompt'])
        self.assertEqual(unit['prompt'].count('我不会走。'), 1)

    def run_fixture(self, fixture, new_template=False):
        with tempfile.TemporaryDirectory(prefix='oxlyc-dp-program-') as temporary:
            home = Path(temporary)
            project = 'isolated-dp-program-test'
            slug = 'oxlyc-' + hashlib.sha256(project.encode()).hexdigest()[:20]
            board = home / 'kanban' / 'boards' / slug
            board.mkdir(parents=True)
            (board / 'board.json').write_text(json.dumps({'project_id': project}), encoding='utf-8')
            gate = home / 'gate'
            gate.mkdir()
            shutil.copy2(HERE / 'crew-gate.cjs', gate / 'crew-gate.cjs')
            (gate / 'crew-gate-runtime.json').write_text(json.dumps({'nodeExecutable': shutil.which('node')}), encoding='utf-8')
            with (patch.dict(os.environ, {'HERMES_HOME': str(home)}),
                  patch.object(runner.final, '__file__', str(gate / 'crew_final.py')),
                  patch.object(runner.gate, '__file__', str(gate / 'crew_gate.py'))):
                def run_once():
                    output = io.StringIO()
                    with redirect_stdout(output):
                        runner.run(board)
                    return json.loads(output.getvalue())['completed']
                database = kb.init_db(board / 'kanban.db')
                with closing(sqlite3.connect(database)) as conn:
                    conn.row_factory = sqlite3.Row
                    marker = '\ncreative_workflow: director-acting-dp/v1\ntiming_owner: dp-final-timing/v1\ntask_kind: video_prompt'
                    if new_template:
                        marker += '\nprompt_template_schema: video-prompt-template/v2'
                    root = kb.create_task(conn, title='Director', assignee='film-director', project_id=project, body='stage: root_orchestration' + marker)
                    actor = kb.create_task(conn, title='Acting', assignee='gaffer', project_id=project, body='stage: department_handoff' + marker, parents=[root])
                    dp = kb.create_task(conn, title='Camera', assignee='cinematographer', project_id=project, body='stage: department_handoff' + marker, parents=[root, actor])
                    final = kb.create_task(conn, title='Program', assignee='oxlyc-program-assembly', project_id=project, body='stage: final_synthesis\nexecution_mode: program_assembly/v1\nresult_contract: final-video-prompts/v3' + marker, parents=[actor, dp])
                    # Completing roots and roles uses actual claim/run records.
                    for tid, key in [(root, 'brief'), (actor, 'acting')]:
                        value = copy.deepcopy(fixture[key])
                        value['brief_id'] = root
                        value['brief_hash'] = 'brief-v1:' + root
                        if key == 'brief':
                            value = {'schema': 'director-plan/v1', 'brief': value}
                        else:
                            value['task_id'] = actor
                            value['root_task_id'] = root
                        self.assertIsNotNone(kb.claim_task(conn, tid, claimer='isolated-test'))
                        self.assertTrue(kb.complete_task(conn, tid, result=json.dumps(value, ensure_ascii=False), metadata=({'root_task_id': root, 'brief_id': root, 'brief_hash': 'brief-v1:' + root, 'task_kind': 'video_prompt', 'department_task_map': {'gaffer': actor, 'cinematographer': dp}, 'final_task_id': final, 'worker_session_id': 'isolated-test'} if key == 'brief' else {**value, 'worker_session_id': 'isolated-test'}), fire_lifecycle_hook=False))
                    self.assertEqual(run_once(), [])
                    self.assertNotEqual(kb.get_task(conn, final).status, 'done')
                    value = copy.deepcopy(fixture['dp'])
                    value.update(task_id=dp, root_task_id=root, brief_id=root, brief_hash='brief-v1:' + root, performance_source_task_id=actor)
                    self.assertIsNotNone(kb.claim_task(conn, dp, claimer='isolated-test'))
                    self.assertTrue(kb.complete_task(conn, dp, result=json.dumps(value, ensure_ascii=False), metadata={**value, 'worker_session_id': 'isolated-test'}, fire_lifecycle_hook=False))
                    self.assertEqual(run_once(), [final])
                    task = kb.get_task(conn, final)
                    self.assertEqual(task.status, 'done')
                    result = json.loads(task.result)
                    self.assertEqual(result['shots'][0]['duration_seconds'], 7)
                    expected_speakers = list(dict.fromkeys(event['speaker'] for cut in fixture['acting']['cuts'] for event in cut['events'] if event.get('dialogue')))
                    self.assertEqual(result['variants']['30s'][0]['audible_speakers'], expected_speakers)
                    self.assertIn('我不会走。', result['variants']['30s'][0]['prompt'])
                    if new_template:
                        from crew_template import validate_output, HANDHELD, NO_MUSIC, FIRST_FRAME
                        prompt = result['variants']['30s'][0]['prompt']
                        validate_output(prompt, ['我不会走。'])
                        self.assertNotIn(HANDHELD, prompt)
                        self.assertIn('镜头运动：', prompt)
                        self.assertIn(NO_MUSIC, prompt)
                        self.assertIn(FIRST_FRAME, prompt)
                        self.assertIn('空气清透，门外微风吹入屋内。', prompt)
                    self.assertEqual(run_once(), [])
                    return result
