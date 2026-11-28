"""Real local wait/resume with fake tools; no model calls or user projects."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import threading
import types
import unittest
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location('choice_under_test', Path(__file__).with_name('crew_file_choice.py'))
choice = importlib.util.module_from_spec(spec)
spec.loader.exec_module(choice)


class FileChoiceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve() / 'hermes-home'
        self.project = 'project-a'
        board = 'oxlyc-' + hashlib.sha256(self.project.encode()).hexdigest()[:20]
        self.board = self.root / 'kanban' / 'boards' / board
        self.board.mkdir(parents=True)
        self.workspace = self.root.parent / '中文 项目'
        self.workspace.mkdir()
        (self.board / 'board.json').write_text(json.dumps(dict(project_id=self.project, default_workdir=str(self.workspace))), encoding='utf-8')
        self.database = self.board / 'kanban.db'
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute('CREATE TABLE tasks (id TEXT,body TEXT,assignee TEXT,status TEXT,current_run_id INTEGER)')
            conn.execute('INSERT INTO tasks VALUES (?,?,?,?,?)', ('t_root', 'plan_gate: director-plan/v1\ntask_kind: video_prompt\n当前页面全文：故事', 'film-director', 'running', 7))
        self.addCleanup(patch.stopall)
        patch.dict(os.environ, HERMES_KANBAN_TASK='t_root', HERMES_KANBAN_RUN_ID='7', HERMES_KANBAN_BOARD=board).start()
        self.touched = threading.Event()
        patch.dict('sys.modules', {'tools.interrupt': types.SimpleNamespace(is_interrupted=lambda: False),
            'hermes_constants': types.SimpleNamespace(__file__=str(self.root.parent / 'hermes-source' / 'hermes_constants.py')),
            'tools.environments.base': types.SimpleNamespace(touch_activity_if_due=lambda *a: self.touched.set())}).start()

    def answer(self, value):
        requests = list((self.board / 'file-decisions').glob('*.request.json'))
        self.assertEqual(len(requests), 1)
        file = requests[0].with_name(requests[0].name.replace('.request.json', '.answer.json'))
        file.write_text(json.dumps(value), encoding='utf-8')

    def test_search_waits_without_executing_and_selected_path_remains_readable(self):
        underlying = Mock(return_value='file content')
        with ThreadPoolExecutor() as pool:
            future = pool.submit(choice.execute, self.root, 'search_files', {'path':'old-project'}, underlying)
            self.assertTrue(self.touched.wait(3))
            self.assertFalse(future.done())
            underlying.assert_not_called()
            self.answer(dict(choice='have', location=str(self.workspace / 'provided.md'), isDirectory=False))
            self.assertEqual(json.loads(future.result(3))['file_decision'], 'have')
        underlying.assert_not_called()
        self.assertEqual(choice.execute(self.root, 'read_file', {'path':'provided.md'}, underlying), 'file content')
        underlying.assert_called_once_with({'path':'provided.md'})
        self.assertFalse(choice.allowed_read(choice.context(self.root), 'read_file', {'path':'different.md'}))

    def test_skip_or_missing_does_not_repeat_question_or_execute_new_search(self):
        for answer in ('missing', 'skip'):
            with self.subTest(answer=answer), patch.object(choice, '_answers', return_value=[{'choice':answer}]):
                underlying = Mock()
                result = choice.execute(self.root, 'search_files', {'path':'refs'}, underlying)
                self.assertEqual(json.loads(result)['file_decision'], answer)
                underlying.assert_not_called()

    def test_approved_directory_does_not_authorize_siblings_or_traversal(self):
        ctx = choice.context(self.root)
        with patch.object(choice, '_answers', return_value=[dict(choice='have', location=str(self.workspace/'refs'), isDirectory=True)]):
            self.assertTrue(choice.allowed_read(ctx, 'search_files', {'path':'refs/subdir'}))
            self.assertFalse(choice.allowed_read(ctx, 'read_file', {'path':'refs/../other.md'}))
            self.assertFalse(choice.allowed_read(ctx, 'read_file', {'path':'refs-sibling/other.md'}))

    def test_charter_and_normal_file_input_tasks_keep_their_tools(self):
        underlying = Mock(return_value='ok')
        self.assertEqual(choice.execute(self.root, 'read_file', {'path':'AGENTS.md'}, underlying), 'ok')
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET body='Please read the script file'")
        self.assertEqual(choice.execute(self.root, 'search_files', {}, underlying), 'ok')
        self.assertEqual(underlying.call_count, 2)

    def test_skill_reference_gives_real_skill_entry_without_prompting_for_a_user_file(self):
        underlying = Mock()
        with patch.object(choice, 'wait_for_choice') as asked:
            result = json.loads(choice.execute(self.root, 'read_file', {'path': 'references/root-plan.md'}, underlying))
        self.assertEqual(result['code'], 'skill_reference_route')
        self.assertEqual(result['next_call'], {'name': 'skill_view', 'arguments': {'name': 'film-directing', 'file_path': 'references/root-plan.md'}})
        underlying.assert_not_called()
        asked.assert_not_called()

    def test_pending_question_also_holds_next_model_request_after_tool_timeout(self):
        ctx = choice.context(self.root)
        with patch.dict('sys.modules', {'tools.interrupt': types.SimpleNamespace(is_interrupted=lambda: True)}):
            result = json.loads(choice.execute(self.root, 'search_files', {'path':'old'}, Mock()))
            self.assertFalse(result['ok'])
        provider = Mock()
        def next_request():
            request = {'tools': [{'function': {'name': 'search_files'}}], 'messages': []}
            original = json.dumps(request)
            choice.hold_model_request(self.root, request)
            self.assertEqual(json.dumps(request), original)  # capabilities unchanged
            provider()
        with ThreadPoolExecutor() as pool:
            future = pool.submit(next_request)
            self.assertTrue(self.touched.wait(3))
            provider.assert_not_called()
            self.answer(dict(choice='skip'))
            future.result(3)
        provider.assert_called_once()
        self.assertEqual(ctx['runId'], 7)

    def test_stopped_or_other_project_run_cannot_continue_lookup(self):
        underlying = Mock()
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute('UPDATE tasks SET current_run_id=8')
        self.assertFalse(json.loads(choice.execute(self.root, 'read_file', {'path':'old'}, underlying))['ok'])
        underlying.assert_not_called()
        metadata = self.board / 'board.json'
        metadata.write_text(json.dumps(dict(project_id='other', default_workdir=str(self.workspace))), encoding='utf-8')
        self.assertFalse(json.loads(choice.execute(self.root, 'read_file', {'path':'old'}, underlying))['ok'])


    def test_normal_video_root_reads_project_but_never_searches_application_or_hermes(self):
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET body='stage: root_orchestration\ntask_kind: video_prompt'")
        provider = Mock(return_value='script')
        self.assertEqual(choice.execute(self.root, 'read_file', {'path':'剧本.md'}, provider), 'script')
        self.assertEqual(choice.execute(self.root, 'search_files', {'path':'.', 'pattern':'场次'}, provider), 'script')
        application = self.root.parent / 'arbitrary-install' / 'electron'
        real_read = choice._read
        def settings(file):
            return {'creativeExcludedRoots':[str(application)]} if file.name == 'crew-gate-runtime.json' else real_read(file)
        with patch.object(choice, '_read', side_effect=settings), patch.object(choice, 'wait_for_choice') as waiting:
            for name, args in [('read_file', {'path':str(application/'kanban/crewSubmissionGate.ts')}),
                               ('search_files', {'path':str(application.parent)}),
                               ('read_file', {'path':str(self.root/'kanban/boards/x/kanban.db')}),
                               ('read_file', {'path':str(self.root.parent/'hermes-source/run_agent.py')}),
                               ('search_files', {'path':'../'}),
                               ('read_file', {'path':'node_modules/tool/index.js'}),
                               ('terminal', {'command':'inspect source'}), ('write_file', {'path':'draft.py'}),
                               ('execute_code', {}), ('patch', {})]:
                with self.subTest(name=name, args=args):
                    result = json.loads(choice.execute(self.root, name, args, provider))
                    self.assertFalse(result['ok'])
            waiting.assert_not_called()
        self.assertEqual(provider.call_count, 2)
        with patch.dict(os.environ, HERMES_KANBAN_TASK=''):
            self.assertEqual(choice.execute(self.root, 'terminal', {}, provider), 'script')

    def test_file_based_root_uses_existing_choice_for_external_reference(self):
        with closing(sqlite3.connect(self.database)) as conn, conn:
            conn.execute("UPDATE tasks SET body='plan_gate: director-plan/v1\ntask_kind: video_prompt'")
        external = self.root.parent / '外部参考.md'
        provider = Mock(return_value='reference')
        with patch.object(choice, 'wait_for_choice', return_value={'choice':'have','location':str(external)}) as waiting:
            result = json.loads(choice.execute(self.root, 'read_file', {'path':str(external)}, provider))
            self.assertEqual(result['file_decision'], 'have')
            waiting.assert_called_once()
            provider.assert_not_called()
        with patch.object(choice, '_answers', return_value=[{'choice':'have','location':str(external)}]):
            self.assertEqual(choice.execute(self.root, 'read_file', {'path':str(external)}, provider), 'reference')


if __name__ == '__main__':
    unittest.main()
