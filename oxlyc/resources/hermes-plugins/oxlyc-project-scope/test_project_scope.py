"""Exercise project routing against installed native Hermes databases, without models."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess

import tempfile
import time
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location('oxlyc_project_scope_test', Path(__file__).with_name('__init__.py'))
plugin = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(plugin)


class ProjectScopeTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        def clean_fixture():
            # A native reader may finish removing its SQLite sidecar while
            # Windows is removing this test's own temporary profile.
            for attempt in range(6):
                try:
                    temporary.cleanup()
                    return
                except OSError as error:
                    if getattr(error, 'winerror', None) not in (32, 145) or attempt == 5:
                        raise
                    time.sleep(0.05 * (attempt + 1))
        self.addCleanup(clean_fixture)
        tmp_path = Path(temporary.name)
        environment = patch.dict(os.environ)
        environment.start()
        self.addCleanup(environment.stop)
        root = tmp_path / 'hermes'
        home = root / 'profiles/film-director'
        home.mkdir(parents=True)
        os.environ['HERMES_HOME'] = str(home)
        os.environ['HERMES_KANBAN_HOME'] = str(root)
        for key in ('HERMES_KANBAN_TASK', 'HERMES_KANBAN_BOARD', 'HERMES_KANBAN_DB'):
            os.environ.pop(key, None)
        def bind(project, session):
            directory = tmp_path / project
            directory.mkdir(exist_ok=True)
            row = {'projectId': project, 'sessionId': session, 'directory': str(directory),
                   'boardId': 'oxlyc-' + hashlib.sha256(project.encode()).hexdigest()[:20]}
            target = root / 'oxlyc/project-bindings' / (hashlib.sha256(session.encode()).hexdigest() + '.json')
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(json.dumps(row), encoding='utf-8')
            return row
        self.workspace = root, home, bind

    def test_crew_roles_keep_native_platform_defaults_and_explicit_user_opt_outs(self):
        from hermes_cli.config import yaml
        from hermes_cli.tools_config import _get_platform_tools
        profiles = Path(__file__).resolve().parents[2] / 'film-crew-profiles-v2/profiles'
        # Hermes' interactive session policy resolves the CLI toolsets. Check
        # the installed release's own baseline so newly added tools count too.
        native = _get_platform_tools({}, 'cli')
        for role in ('film-director', 'gaffer', 'cinematographer', 'production-designer'):
            with self.subTest(role=role):
                config = yaml.safe_load((profiles / role / 'config.yaml').read_text(encoding='utf-8'))
                self.assertLessEqual(native, _get_platform_tools(config, 'cli'))
                config.setdefault('agent', {})['disabled_toolsets'] = 'code_execution'
                self.assertNotIn('code_execution', _get_platform_tools(config, 'cli'))


    def test_native_boards_keep_default_and_other_project_tasks_separate(self):
        from hermes_cli import kanban_db as kb, kanban_db_connect as kbc
        root, _, bind = self.workspace
        a, b = bind('project-a', 'session-a'), bind('project-b', 'session-b')
        (root / 'kanban').mkdir(exist_ok=True)
        (root / 'kanban/current').write_text('default\n')
        with kbc.connect_closing(board='default') as db:
            kb.create_task(db, title='old global task', assignee='gaffer', initial_status='blocked')
        for row in (a, b):
            result = plugin.route_project_tool('kanban_create', {'title': row['projectId'], 'assignee': 'gaffer'}, row['sessionId'])
            assert result == {'action': 'modify', 'args': {'board': row['boardId']}}
            with kbc.connect_closing(board=result['args']['board']) as db:
                kb.create_task(db, title=row['projectId'], assignee='gaffer', initial_status='blocked', board=row['boardId'])
        for row in (a, b):
            board = plugin.route_project_tool('kanban_list', {}, row['sessionId'])['args']['board']
            with kbc.connect_closing(board=board) as db:
                assert [t.title for t in kb.list_tasks(db)] == [row['projectId']]
        assert (root / 'kanban/current').read_text() == 'default\n'
        with kbc.connect_closing(board='default') as db:
            assert [t.title for t in kb.list_tasks(db)] == ['old global task']


    def test_foreign_board_and_canvas_are_refused_before_execution(self):
        _, _, bind = self.workspace
        a, b = bind('a', 's-a'), bind('b', 's-b')
        assert plugin.route_project_tool('kanban_list', {'board': b['boardId']}, 's-a')['action'] == 'block'
        assert plugin.route_project_tool('mcp_oxlyc_create_video_node', {'projectId': 'b'}, 's-a')['action'] == 'block'
        assert plugin.route_project_tool('mcp_oxlyc_create_video_node', {'prompt': 'keep prose'}, 's-a') == {'action': 'modify', 'args': {'projectId': 'a'}}
        assert plugin.route_project_tool('read_file', {'path': 'user-selected-file'}, 's-a') is None


    def test_compressed_native_session_uses_trusted_workspace_binding(self):
        from hermes_state import SessionDB
        root, home, bind = self.workspace
        a = bind('a', 'original')
        directory = root / 'oxlyc/project-workspaces'
        directory.mkdir(parents=True)
        key = hashlib.sha256(plugin._normalized(a['directory']).encode()).hexdigest()
        (directory / (key + '.json')).write_text(json.dumps(a), encoding='utf-8')
        db = SessionDB(db_path=home / 'state.db')
        try:
            db.create_session('compressed', source='desktop', cwd=a['directory'])
        finally:
            db.close()
        assert plugin.route_project_tool('kanban_list', {}, 'compressed')['args']['board'] == a['boardId']


    def test_workers_keep_native_board_and_unrelated_hermes_is_untouched(self):
        from hermes_cli import kanban_db as kb
        _, _, bind = self.workspace
        a = bind('a', 's-a')
        kb.create_board(a['boardId'], project_id='a', default_workdir=a['directory'])
        os.environ['HERMES_KANBAN_TASK'] = 't_native'
        os.environ['HERMES_KANBAN_BOARD'] = a['boardId']
        assert plugin.route_project_tool('kanban_show', {'task_id': 't_native'}, 'worker')['args']['board'] == a['boardId']
        os.environ.pop('HERMES_KANBAN_TASK')
        assert plugin.route_project_tool('kanban_list', {}, 'unrelated-native') is None
        assert plugin.route_project_tool('skill_manage', {'action': 'update'}, 's-a') is None


    def test_only_routing_hooks_registered_and_no_global_bot_dm_escape(self):
        from types import SimpleNamespace
        _, _, bind = self.workspace
        bind('a', 's-a')
        registered = []
        plugin.register(SimpleNamespace(register_hook=lambda *args: registered.append(args)))
        assert [item[0] for item in registered] == ['pre_llm_call', 'pre_tool_call', 'post_tool_call', 'transform_llm_output']
        assert plugin.route_project_tool('message_agent', {'target': 'gaffer', 'message': 'script'}, 's-a')['action'] == 'block'
        assert plugin.route_project_tool('message_agent', {}, 'unrelated') is None

    def test_invalid_binding_does_not_fall_back_to_global_board(self):
        root, _, bind = self.workspace
        bind('a', 's-a')
        file = root / 'oxlyc/project-bindings' / (hashlib.sha256(b's-a').hexdigest() + '.json')
        file.write_text('[]', encoding='utf-8')
        assert plugin.route_project_tool('kanban_list', {}, 's-a')['action'] == 'block'

    def test_project_native_home_uses_unmodified_native_dm_and_scopes_background_canvas(self):
        root, _, bind = self.workspace
        a = bind('a', 's-a')
        (root / 'oxlyc-project.json').write_text(json.dumps(a), encoding='utf-8')
        assert plugin.route_project_tool('message_agent', {'target': 'gaffer', 'message': 'script'}, 'native-bot-chat') is None
        assert plugin.route_project_tool('mcp_oxlyc_create_video_node', {'prompt': 'unchanged'}, 'native-dm-turn') == {'action': 'modify', 'args': {'projectId': 'a'}}
        assert plugin.route_project_tool('mcp_oxlyc_read_canvas', {'projectId': 'b'}, 'native-dm-turn')['action'] == 'block'

    def work_fixture(self):
        root, _, bind = self.workspace
        binding = bind('project-a', 'bot-session')
        (root / 'oxlyc-project.json').write_text(json.dumps(binding), encoding='utf-8')
        def reference(scene, project='project-a'):
            row = {'schema': 'crew-work/v1', 'scope': {'projectId': project, 'sceneId': scene, 'runId': 'run-' + scene},
                   'source': {'path': '剧本.txt'}, 'createdAt': '2026-10-18T00:00:00.000Z'}
            body = json.dumps(row, ensure_ascii=False, indent=2).encode('utf-8')
            ref = hashlib.sha256(body).hexdigest()
            file = Path(binding['directory']) / '.oxlyc/crew-work/refs' / (ref + '.json')
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(body)
            return ref
        return binding, reference

    def work_call(self, action, turn='turn-a', session='bot-session', **args):
        return plugin.route_project_tool('mcp_oxlyc_crew_work', {'action': action, **args}, session, turn_id=turn)

    def updated_work(self, binding, reference, sources):
        row = plugin._work_record(binding, reference)
        row['sources'] = sources
        body = json.dumps(row, ensure_ascii=False, indent=2).encode('utf-8')
        ref = hashlib.sha256(body).hexdigest()
        plugin._work_path(binding, 'refs', ref + '.json').write_bytes(body)
        return ref

    def delivery_ack(self, reference, process='proc-a', turn='turn-a', session='bot-session'):
        plugin.observe_crew_work_delivery('message_agent', {'message': '[oxlyc-work:' + reference + ']'},
            json.dumps({'status': 'queued', 'process_id': process}), session, turn)

    def delivery_reply(self, text, process='proc-a', turn='turn-a', session='bot-session', action='wait', status='exited'):
        result = {'status': status, 'exit_code': 0, 'session_id': process,
                  'output_preview' if action == 'poll' else 'output': text}
        plugin.observe_crew_work_delivery('process_manage', {'action': action, 'session_id': process},
                                         json.dumps(result), session, turn)

    def test_final_reference_uses_latest_binding_normalizes_only_metadata_and_preserves_silence(self):
        binding, reference = self.work_fixture()
        first, second = reference('scene-a'), reference('scene-b')
        plugin._write_work_binding(binding, 'director', 'bot-session', 'turn-a', workRef=second)
        marker = '[oxlyc-work:' + second + ']'
        for text in ['完成。', '完成。 [oxlyc-work:' + first + ']',
                     '完成。 [oxlyc-work:bad] [oxlyc-work:' + first + '] [oxlyc-work:unterminated']:
            result = plugin.append_crew_work_reference(text, 'bot-session', 'turn-a')
            self.assertEqual(result.count('[oxlyc-work:'), 1)
            self.assertTrue(result.endswith(marker))
            self.assertTrue(result.startswith('完成。'))
        self.assertIsNone(plugin.append_crew_work_reference('完成。\n\n' + marker, 'bot-session', 'turn-a'))
        self.assertIn(first, plugin.append_crew_work_reference('普通哈希：' + first, 'bot-session', 'turn-a'))
        for text in ('', '  ', 'NO_REPLY', '[SILENT]'):
            self.assertIsNone(plugin.append_crew_work_reference(text, 'bot-session', 'turn-a'))
        self.assertIsNone(plugin.append_crew_work_reference('新轮没有引用', 'bot-session', 'other-turn'))

    def test_only_tracked_terminal_reply_advances_same_turn_and_poll_preview_is_bounded(self):
        binding, reference = self.work_fixture()
        original = reference('scene-a')
        updated = self.updated_work(binding, original, {'acting': {'revision': 1, 'payload': {'events': []}}})
        plugin._write_work_binding(binding, 'director', 'bot-session', 'turn-a', workRef=original)
        self.delivery_ack(original)
        reply = json.dumps({'status': 'settled', 'reply': '完成。 [oxlyc-work:' + updated + ']'}, ensure_ascii=False)
        self.delivery_reply(reply, process='untracked')
        self.delivery_reply(reply, turn='unrelated-turn')
        self.delivery_reply(reply, status='timeout')
        self.assertEqual(self.work_call('submit')['args']['workRef'], original)
        self.delivery_reply('x' * 1000 + reply, action='poll')
        self.assertEqual(self.work_call('submit')['args']['workRef'], original)
        self.assertIn('截断', plugin.bind_crew_work_turn('bot-session', 'turn-a', '')['context'])
        self.delivery_reply(reply, action='poll')
        self.assertEqual(self.work_call('submit')['args']['workRef'], updated)
        self.assertIsNone(plugin.bind_crew_work_turn('bot-session', 'turn-a', '[oxlyc-work:' + original + ']'))

    def test_late_foreign_ambiguous_and_incomparable_replies_preserve_current_work(self):
        binding, reference = self.work_fixture()
        original = reference('scene-a')
        acting = {'acting': {'revision': 1, 'payload': {'events': []}}}
        updated = self.updated_work(binding, original, acting)
        branch = self.updated_work(binding, original, {'art': {'revision': 1, 'payload': {'assets': []}}})
        changed_equal_revision = self.updated_work(binding, original, {'acting': {'revision': 1, 'payload': {'events': ['different']}}})
        foreign, other_scene = reference('scene-foreign', 'project-b'), reference('scene-b')
        plugin._write_work_binding(binding, 'director', 'bot-session', 'turn-a', workRef=updated)
        self.delivery_ack(original)
        for marker in (original, branch, foreign, other_scene, changed_equal_revision):
            with self.subTest(reference=marker):
                self.delivery_reply('完成 [oxlyc-work:' + marker + ']')
                self.assertEqual(self.work_call('submit')['args']['workRef'], updated)
                self.assertIn('未自动采用', plugin.bind_crew_work_turn('bot-session', 'turn-a', '')['context'])
        self.delivery_reply('[oxlyc-work:' + updated + '] [oxlyc-work:' + original + ']')
        self.assertEqual(self.work_call('submit')['args']['workRef'], updated)
        self.assertIn('不唯一', plugin.bind_crew_work_turn('bot-session', 'turn-a', '')['context'])
        self.delivery_reply(json.dumps({'status': 'failed', 'reply': '[oxlyc-work:' + updated + ']'}))
        self.assertEqual(self.work_call('submit')['args']['workRef'], updated)

    def test_tracked_delivery_survives_only_same_turn_canonical_compression(self):
        from hermes_state import SessionDB
        _, home, _ = self.workspace
        binding, reference = self.work_fixture()
        original = reference('scene-a')
        updated = self.updated_work(binding, original, {'acting': {'revision': 1, 'payload': {'events': []}}})
        plugin._write_work_binding(binding, 'director', 'bot-session', 'turn-a', workRef=original)
        self.delivery_ack(original)
        db = SessionDB(db_path=home / 'state.db')
        try:
            db.create_session('bot-session', source='desktop', cwd=binding['directory'])
            db.create_session('unrelated', source='desktop', cwd=binding['directory'])
            self.delivery_reply('[oxlyc-work:' + updated + ']', session='unrelated')
            self.assertEqual(self.work_call('submit')['args']['workRef'], original)
            db.end_session('bot-session', 'compression')
            db.create_session('compressed', source='desktop', parent_session_id='bot-session', cwd=binding['directory'])
            self.delivery_reply('[oxlyc-work:' + updated + ']', session='compressed')
            self.assertEqual(self.work_call('submit', session='compressed')['args']['workRef'], updated)
        finally:
            db.close()

    def directory_link(self, link, target):
        link.parent.mkdir(parents=True, exist_ok=True)
        if os.name == 'nt':
            # Junctions exercise the real Windows boundary without requiring
            # administrator symlink privileges. Both paths are disposable.
            environment = {**os.environ, 'CREW_TEST_LINK': str(link), 'CREW_TEST_TARGET': str(target)}
            subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command',
                            'New-Item -ItemType Junction -Path $env:CREW_TEST_LINK -Target $env:CREW_TEST_TARGET | Out-Null'],
                           env=environment, check=True, capture_output=True)
            self.assertTrue(link.is_junction())
            self.addCleanup(link.rmdir)
        else:
            link.symlink_to(target, target_is_directory=True)
            self.addCleanup(link.unlink)
        self.assertEqual(link.resolve(), target.resolve())

    def test_external_directory_links_block_reference_reads_and_binding_writes(self):
        binding, reference = self.work_fixture()
        ref = reference('scene-a')
        work = Path(binding['directory']) / '.oxlyc/crew-work'
        outside = Path(binding['directory']).parent / 'outside'
        outside.mkdir()
        refs = work / 'refs'
        refs.rename(outside / 'refs')
        self.directory_link(refs, outside / 'refs')
        # The contents and project hash are otherwise valid: only the actual
        # filesystem boundary must reject this read.
        self.assertEqual(self.work_call('read', workRef=ref)['action'], 'block')
        with self.assertRaisesRegex(ValueError, '当前项目内'):
            plugin._checked_work_ref(binding, ref)
        outside_bindings = outside / 'bindings'
        outside_bindings.mkdir()
        self.directory_link(work / 'bindings', outside_bindings)
        result = plugin.bind_crew_work_turn('bot-session', 'turn-a', '[oxlyc-work:' + ref + ']')
        self.assertIn('当前项目内', result['context'])
        with self.assertRaisesRegex(ValueError, '当前项目内'):
            plugin._write_work_binding(binding, 'director', 'bot-session', 'turn-a', workRef=ref)
        self.assertEqual(list(outside_bindings.iterdir()), [])

    def test_internal_directory_links_keep_normal_reference_and_binding_access(self):
        binding, reference = self.work_fixture()
        ref = reference('scene-a')
        project = Path(binding['directory'])
        work = project / '.oxlyc/crew-work'
        local_refs = project / 'local-refs'
        (work / 'refs').rename(local_refs)
        self.directory_link(work / 'refs', local_refs)
        local_bindings = project / 'local-bindings'
        local_bindings.mkdir()
        self.directory_link(work / 'bindings', local_bindings)
        self.assertIsNone(plugin.bind_crew_work_turn('bot-session', 'turn-a', '[oxlyc-work:' + ref + ']'))
        self.assertEqual(self.work_call('submit')['args']['workRef'], ref)
        self.assertEqual(len(list(local_bindings.glob('*.json'))), 1)

    def test_parallel_scenes_and_late_turn_keep_exact_original_work(self):
        _, reference = self.work_fixture()
        first, second = reference('scene-a'), reference('scene-b')
        for turn, ref in [('turn-a', first), ('turn-b', second)]:
            plugin.bind_crew_work_turn('bot-session', turn, '[oxlyc-work:' + ref + ']')
        assert self.work_call('submit', 'turn-b')['args']['workRef'] == second
        assert self.work_call('submit', 'turn-a')['args']['workRef'] == first
        message = plugin.route_project_tool('message_agent', {'target': 'gaffer', 'message': '表演安排'},
                                            'bot-session', turn_id='turn-a')
        assert message['args']['message'] == '表演安排\n\n[oxlyc-work:' + first + ']'

    def test_new_turn_does_not_inherit_previous_work_or_history(self):
        _, reference = self.work_fixture()
        ref = reference('scene-a')
        plugin.bind_crew_work_turn('bot-session', 'turn-a', '[oxlyc-work:' + ref + ']')
        plugin.bind_crew_work_turn('bot-session', 'turn-new', '继续看看',
                                  conversation_history=[{'role': 'user', 'content': '[oxlyc-work:' + ref + ']'}])
        assert 'workRef' not in self.work_call('read', 'turn-new')['args']
        assert 'workRef' not in self.work_call('start', 'turn-new')['args']
        assert self.work_call('submit', 'turn-new')['action'] == 'block'

    def test_explicit_other_work_is_respected_and_program_binding_refresh_is_read(self):
        binding, reference = self.work_fixture()
        first, second = reference('scene-a'), reference('scene-b')
        plugin.bind_crew_work_turn('bot-session', 'turn-a', '[oxlyc-work:' + first + ']')
        assert self.work_call('read', workRef=second)['args']['workRef'] == second
        explicit = {'target': 'gaffer', 'message': '处理另一场 [oxlyc-work:' + second + ']'}
        assert plugin.route_project_tool('message_agent', explicit, 'bot-session', turn_id='turn-a') is None
        plugin._write_work_binding(binding, 'director', 'bot-session', 'turn-a', workRef=second)
        forwarded = plugin.route_project_tool('message_agent', {'target': 'gaffer', 'message': '继续'},
                                              'bot-session', turn_id='turn-a')
        assert second in forwarded['args']['message']
        assert first not in forwarded['args']['message']

    def test_multiple_markers_require_explicit_selection(self):
        binding, reference = self.work_fixture()
        first, second = reference('scene-a'), reference('scene-b')
        original = '[oxlyc-work:' + first + '] [oxlyc-work:' + second + ']'
        result = plugin.bind_crew_work_turn('bot-session', 'turn-a', original)
        assert '不唯一' in result['context']
        assert self.work_call('submit')['action'] == 'block'
        assert self.work_call('submit', workRef=second)['args']['workRef'] == second
        # An explicit successful app read resolves the ambiguity for this turn.
        plugin._write_work_binding(binding, 'director', 'bot-session', 'turn-a', workRef=second)
        assert plugin.bind_crew_work_turn('bot-session', 'turn-a', original) is None
        assert self.work_call('submit')['args']['workRef'] == second

    def test_foreign_project_reference_and_tampered_content_fail_closed(self):
        binding, reference = self.work_fixture()
        foreign = reference('scene-foreign', project='project-b')
        result = plugin.bind_crew_work_turn('bot-session', 'turn-a', '[oxlyc-work:' + foreign + ']')
        assert '项目不符' in result['context']
        assert self.work_call('submit', workRef=foreign)['action'] == 'block'
        assert plugin.route_project_tool('message_agent', {'target': 'gaffer', 'message': '[oxlyc-work:' + foreign + ']'},
                                         'bot-session', turn_id='turn-a')['action'] == 'block'
        valid = reference('scene-a')
        file = Path(binding['directory']) / '.oxlyc/crew-work/refs' / (valid + '.json')
        file.write_bytes(file.read_bytes() + b' ')
        assert self.work_call('submit', workRef=valid)['action'] == 'block'

    def test_native_role_session_turn_are_required_and_cannot_be_spoofed(self):
        _, reference = self.work_fixture()
        ref = reference('scene-a')
        for args in [{'role': 'art'}, {'sessionId': 'foreign'}, {'turnId': 'other'}, {'projectId': 'other'}]:
            assert self.work_call('read', **args)['action'] == 'block'
        assert self.work_call('read', turn='')['action'] == 'block'
        assert self.work_call('submit', turn='', workRef=ref)['action'] == 'block'
        assert self.work_call('read', session='')['action'] == 'block'

    def test_each_native_profile_has_its_own_role_and_turn_binding(self):
        root, _, _ = self.workspace
        _, reference = self.work_fixture()
        ref = reference('scene-a')
        plugin.bind_crew_work_turn('bot-session', 'turn-a', '[oxlyc-work:' + ref + ']')
        for profile, role in [('gaffer', 'acting'), ('production-designer', 'art'), ('cinematographer', 'cinematography')]:
            home = root / 'profiles' / profile
            home.mkdir()
            os.environ['HERMES_HOME'] = str(home)
            assert self.work_call('submit')['action'] == 'block'
            plugin.bind_crew_work_turn('bot-session', 'turn-a', [{'type': 'text', 'text': '[oxlyc-work:' + ref + ']'}])
            assert self.work_call('submit')['args']['role'] == role

    def test_malformed_marker_does_not_hide_behind_one_valid_marker(self):
        _, reference = self.work_fixture()
        ref = reference('scene-a')
        text = '[oxlyc-work:' + ref + '] [oxlyc-work:invalid]'
        assert plugin.bind_crew_work_turn('bot-session', 'turn-a', text)['context']
        assert self.work_call('submit')['action'] == 'block'
        assert plugin.route_project_tool('message_agent', {'target': 'gaffer', 'message': text},
                                         'bot-session', turn_id='turn-a')['action'] == 'block'

    def test_same_turn_binding_follows_real_native_compression_chain(self):
        from hermes_state import SessionDB
        _, home, _ = self.workspace
        binding, reference = self.work_fixture()
        first, second = reference('scene-a'), reference('scene-b')
        plugin.bind_crew_work_turn('bot-session', 'turn-a', '[oxlyc-work:' + first + ']')
        db = SessionDB(db_path=home / 'state.db')
        try:
            db.create_session('bot-session', source='desktop', cwd=binding['directory'])
            db.end_session('bot-session', 'compression')
            db.create_session('compressed-1', source='desktop', parent_session_id='bot-session', cwd=binding['directory'])
            assert db.get_session('compressed-1')['parent_session_id'] == 'bot-session'
            assert self.work_call('submit', session='compressed-1')['args']['workRef'] == first
            plugin._write_work_binding(binding, 'director', 'compressed-1', 'turn-a', workRef=second)
            db.end_session('compressed-1', 'compression')
            db.create_session('compressed-2', source='desktop', parent_session_id='compressed-1', cwd=binding['directory'])
            assert self.work_call('submit', session='compressed-2')['args']['workRef'] == second
            assert self.work_call('submit', session='compressed-2', turn='other-turn')['action'] == 'block'
            assert db.get_session('bot-session')['end_reason'] == 'compression'
            assert db.get_session('compressed-2')['end_reason'] is None
        finally:
            db.close()

    def test_non_compression_descendants_and_unrelated_sessions_cannot_inherit(self):
        from hermes_state import SessionDB
        _, home, _ = self.workspace
        binding, reference = self.work_fixture()
        ref = reference('scene-a')
        plugin.bind_crew_work_turn('bot-session', 'turn-a', '[oxlyc-work:' + ref + ']')
        db = SessionDB(db_path=home / 'state.db')
        try:
            db.create_session('bot-session', source='desktop', cwd=binding['directory'])
            db.create_session('child', source='desktop', parent_session_id='bot-session', cwd=binding['directory'])
            db.create_session('unrelated', source='desktop', cwd=binding['directory'])
            assert self.work_call('submit', session='child')['action'] == 'block'
            assert self.work_call('submit', session='unrelated')['action'] == 'block'
        finally:
            db.close()

if __name__ == '__main__':
    unittest.main()
