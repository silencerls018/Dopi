"""Actual deterministic save + bundled TS gate; isolated DB, no model/API calls."""
from contextlib import closing
import copy
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace
import test_workflow

workflow = test_workflow.workflow
final = workflow.final_units
assembly = final.program_assembly
HERE = Path(__file__).parent
import os
NODE_EXECUTABLE = shutil.which('node')
NODE_ENV = {key: os.environ[key] for key in ('SystemRoot','WINDIR') if key in os.environ}

class DpTimingTest(unittest.TestCase):
    def setUp(self):
        AssemblyTest.setUp(self)
        fixture = json.loads((HERE / 'test_dp_timing_fixture.json').read_text(encoding='utf-8'))
        self.brief, self.acting, self.dp = (fixture[k] for k in ('brief', 'acting', 'dp'))
        with closing(sqlite3.connect(self.database)) as conn, conn:
            for tid, value in [('t_root', {'schema': 'director-plan/v1', 'brief': self.brief}), ('t_actor', self.acting), ('t_dp', self.dp)]:
                conn.execute('UPDATE tasks SET result=?,body=body||? WHERE id=?',
                             (json.dumps(value, ensure_ascii=False), '\ntiming_owner: dp-final-timing/v1\ntiming_policy: integer-seconds/v1', tid))

    def test_unfixed_root_and_final_dp_timing_preserve_sources(self):
        before = copy.deepcopy((self.brief, self.acting, self.dp))
        rendered = assembly.render(self.brief, self.acting, self.dp, ['cut_01'], final.seconds)
        final.validate_sws_prompt_layout(rendered)
        self.assertIn('我不会走。', rendered)
        self.assertIn('前景：门框内缘', rendered)
        self.assertIn('右手松开门把', rendered)
        for token in ('毫米', 'F4', '光学规格', 'start_seconds', 'evt_line', 't_root'):
            self.assertNotIn(token, rendered)
        self.assertEqual(before, (self.brief, self.acting, self.dp))
        saved = final.save(workflow, self.root, dict(draft_version='', variant='30s', shot_ids=['cut_01'], assemble_from_handoffs=True))
        draft = json.loads(workflow.revisions.draft_path(self.directory, 't_worker').read_text(encoding='utf-8'))
        self.assertEqual(draft['result']['shots'][0]['duration_seconds'], 7)
        self.assertEqual(draft['result']['variants']['30s'][0]['duration_seconds'], 7)
        self.assertTrue(final.draft_ready_for_empty_complete(draft))
        self.assertEqual(saved['complete_result']['changes'], [])
        with closing(sqlite3.connect(self.database)) as conn:
            conn.row_factory = sqlite3.Row
            tasks = [dict(row) for row in conn.execute('SELECT * FROM tasks')]
            for task in tasks:
                task['parents'] = [r[0] for r in conn.execute('SELECT parent_id FROM task_links WHERE child_id=?', (task['id'],))]
                value = json.loads(task['result']) if task['result'] else {}
                meta = value
                if task['id'] == 't_root':
                    meta = dict(root_task_id='t_root', brief_id='t_root', brief_hash='brief-v1:t_root', task_kind='video_prompt',
                                department_task_map={'gaffer': 't_actor', 'cinematographer': 't_dp'}, final_task_id='t_worker')
                task['runs'] = [dict(profile=task['assignee'], status='done', outcome='completed', metadata={**meta, 'worker_session_id': 'isolated-test'})]
        payload = dict(taskId='t_worker', tasks=tasks, result=draft['result'], metadata={**draft['metadata'], 'assembly_engine': 'oxlyc-program-assembly/v1'}, workerSessionId='program:t_worker')
        response = subprocess.run([NODE_EXECUTABLE, str(HERE / 'crew-gate.cjs')], input=json.dumps(payload, ensure_ascii=False),
                                  text=True, encoding='utf-8', capture_output=True, env=dict(os.environ, OXLYC_CREW_ACCEPTANCE_ENABLED='1'))
        checked = json.loads(response.stdout)
        self.assertTrue(checked['ok'], checked)

    def test_overlap_is_not_summed_and_missing_camera_is_not_fabricated(self):
        dp = copy.deepcopy(self.dp)
        dp['total_duration'] = dp['cuts'][0]['duration'] = 5
        timed = assembly.dp_timing.resolve(self.brief, self.acting, dp)
        self.assertEqual(timed['total_duration'], 5)
        del dp['cuts'][0]['camera']
        before = copy.deepcopy(dp)
        with self.assertRaisesRegex(ValueError, 'framing'):
            assembly.render(self.brief, self.acting, dp, ['cut_01'], final.seconds)
        self.assertEqual(dp, before)

    def test_rejects_authored_seconds_dialogue_rewrite_and_bad_grouping(self):
        brief = copy.deepcopy(self.brief)
        brief['cut_plan'][0]['duration'] = 5
        with self.assertRaisesRegex(ValueError, '导演不定'):
            assembly.validate_plan(brief, final.seconds)
        acting = copy.deepcopy(self.acting)
        acting['cuts'][0]['events'][1]['dialogue'] = '我走。'
        with self.assertRaisesRegex(ValueError, '原文'):
            assembly.render(self.brief, acting, self.dp, ['cut_01'], final.seconds)
        with self.assertRaisesRegex(ValueError, '摄影交付'):
            assembly.render(self.brief, self.acting, self.dp, ['wrong'], final.seconds)
        dp = copy.deepcopy(self.dp)
        dp['cuts'][0]['performance_sync'][0]['start_seconds'] = 0.5
        with self.assertRaisesRegex(ValueError, '整数'):
            assembly.render(self.brief, self.acting, dp, ['cut_01'], final.seconds)

    def test_bad_actor_version_or_incomplete_visibility_blocks(self):
        for key, value in [('performance_source_task_id', 'old-actor'), ('brief_hash', 'old-root')]:
            dp = copy.deepcopy(self.dp)
            dp[key] = value
            with self.assertRaises(ValueError):
                assembly.render(self.brief, self.acting, dp, ['cut_01'], final.seconds)
        dp = copy.deepcopy(self.dp)
        dp['cuts'][0]['performance_sync'][1]['coverage_status'] = 'partial'
        with self.assertRaisesRegex(ValueError, '可见性'):
            assembly.render(self.brief, self.acting, dp, ['cut_01'], final.seconds)

class AssemblyTest:
    def setUp(self):
        test_workflow.WorkflowTest.setUp(self)
        runtime_env = patch.dict(os.environ, NODE_ENV)
        runtime_env.start(); self.addCleanup(runtime_env.stop)
        fixture = json.loads((HERE / 'test_dp_timing_fixture.json').read_text(encoding='utf-8'))
        self.brief, self.acting, self.dp = (fixture[k] for k in ('brief','acting','dp'))
        self.body = 'stage: final_synthesis\nexecution_mode: program_assembly/v1\nresult_contract: final-video-prompts/v3\ntask_kind: video_prompt\ncreative_workflow: director-acting-dp/v1\ntiming_owner: dp-final-timing/v1\nprompt_template_schema: video-prompt-template/v2'
        with closing(sqlite3.connect(self.database)) as c, c:
            c.execute("UPDATE tasks SET assignee='oxlyc-program-assembly',body=?", (self.body,))
            for tid, role, body, result in [('t_root','film-director','stage: root_orchestration',{'schema':'director-plan/v1','brief':self.brief}),('t_actor','gaffer','stage: department_handoff',self.acting),('t_dp','cinematographer','stage: department_handoff',self.dp)]:
                c.execute('INSERT INTO tasks VALUES(?,?,?,?,?,?,?)',(tid,'done',1,'project-a',json.dumps(result,ensure_ascii=False),role,body+'\ntask_kind: video_prompt\ndelivery_policy: delivery-first/v1\ncreative_workflow: director-acting-dp/v1'))
            c.executemany('INSERT INTO task_links VALUES(?,?)',[('t_root','t_actor'),('t_root','t_dp'),('t_actor','t_dp'),('t_actor','t_worker'),('t_dp','t_worker')])
        gate_home = self.root / 'gate'
        gate_home.mkdir()
        shutil.copy2(HERE/'crew-gate.cjs',gate_home/'crew-gate.cjs')
        node = NODE_EXECUTABLE
        self.assertTrue(node, 'Node runtime required for real shared-gate integration')
        (gate_home/'crew-gate-runtime.json').write_text(json.dumps({'nodeExecutable':node}),encoding='utf-8')
        patcher=patch.object(final,'__file__',str(gate_home/'crew_final.py'))
        patcher.start(); self.addCleanup(patcher.stop)


class CurrentSaveTest(unittest.TestCase):
    def setUp(self):
        AssemblyTest.setUp(self)

    def test_raw_prompt_override_does_not_change_draft(self):
        path = workflow.revisions.draft_path(self.directory, 't_worker')
        with self.assertRaisesRegex(ValueError, '不接受'):
            final.save(workflow, self.root, dict(draft_version='', variant='30s', shot_ids=['cut_01'], assemble_from_handoffs=True, prompt='改写'))
        self.assertFalse(path.exists())

    def test_15s_variant_is_rejected(self):
        with self.assertRaisesRegex(ValueError, '30s'):
            final.save(workflow, self.root, dict(draft_version='', variant='15s', shot_ids=['cut_01'], assemble_from_handoffs=True))

    def test_old_workflow_cannot_activate_legacy_rendering(self):
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET body='stage: final_synthesis' WHERE id='t_worker'")
        with self.assertRaises(ValueError):
            final.save(workflow, self.root, dict(draft_version='', variant='30s', shot_ids=['cut_01'], assemble_from_handoffs=True))

if __name__ == '__main__':
    unittest.main()
