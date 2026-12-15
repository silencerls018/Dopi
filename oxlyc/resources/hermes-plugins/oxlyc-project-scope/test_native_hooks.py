"""Native Hermes loader/turn/tool/DM integration, isolated and with no model calls."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch


class NativeHookIntegrationTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name) / 'hermes'
        self.project = Path(temporary.name) / 'project'
        self.project.mkdir()
        environment = patch.dict(os.environ)
        environment.start()
        self.addCleanup(environment.stop)
        for name in ('HERMES_SAFE_MODE', 'HERMES_PROFILE', 'HERMES_KANBAN_TASK', 'HERMES_KANBAN_BOARD'):
            os.environ.pop(name, None)
        self.profiles = {}
        for role in ('film-director', 'gaffer', 'cinematographer'):
            home = self.root / 'profiles' / role
            plugin_dir = home / 'plugins/oxlyc-project-scope'
            plugin_dir.mkdir(parents=True)
            for name in ('__init__.py', 'plugin.yaml'):
                shutil.copyfile(Path(__file__).with_name(name), plugin_dir / name)
            (home / 'config.yaml').write_text('plugins:\n  enabled:\n    - oxlyc-project-scope\n', encoding='utf-8')
            (home / 'profile.yaml').write_text('ui_meta:\n  hermes-bots:\n    title: ' + role + '\n', encoding='utf-8')
            self.profiles[role] = home
        project_id = 'isolated-project'
        binding = {'projectId': project_id, 'directory': str(self.project),
                   'boardId': 'oxlyc-' + hashlib.sha256(project_id.encode()).hexdigest()[:20]}
        (self.root / 'oxlyc-project.json').write_text(json.dumps(binding), encoding='utf-8')
        body = json.dumps({'schema': 'crew-work/v1', 'scope': {'projectId': project_id, 'sceneId': 'scene', 'runId': 'run'},
                           'source': {'path': 'scene.txt'}, 'sources': {}, 'createdAt': '2026-10-18'}, indent=2).encode()
        self.reference = hashlib.sha256(body).hexdigest()
        refs = self.project / '.oxlyc/crew-work/refs'
        refs.mkdir(parents=True)
        (refs / (self.reference + '.json')).write_bytes(body)
        from hermes_cli import plugins
        self.addCleanup(plugins._reset_plugin_managers_for_tests)

    def load_profile(self, profile):
        from hermes_cli import plugins
        from hermes_cli.plugins_manifest import parse_manifest_file
        home = self.profiles[profile]
        os.environ['HERMES_HOME'] = str(home)
        directory = home / 'plugins/oxlyc-project-scope'
        manager = plugins.get_plugin_manager()
        manifest = parse_manifest_file(directory / 'plugin.yaml', directory, 'user', '')
        self.assertIsNotNone(manifest)
        manager._load_plugin(manifest)  # The official importer invokes register(ctx).
        manager._discovered = True  # Restrict this isolated test to the one local plugin.
        self.assertIsNone(manager._plugins['oxlyc-project-scope'].error)
        return manager

    def begin_native_turn(self, profile, session, message):
        from agent.agent_runtime_helpers import note_turn_persisted
        from agent.turn_context import _bind_turn_identity, _collect_pre_llm_call_context
        from hermes_state import SessionDB
        db = SessionDB(db_path=self.profiles[profile] / 'state.db')
        db.create_session(session, source='desktop', cwd=str(self.project))
        self.addCleanup(db.close)
        agent = SimpleNamespace(session_id=session, model='no-model-called', platform='desktop',
                                _session_db=db, _session_title_hint='Bot Chat', _process_owner_task_ids=set())
        task_id, turn_id = _bind_turn_identity(agent, None, None, None, None, None)
        self.addCleanup(note_turn_persisted, agent)
        context = _collect_pre_llm_call_context(agent, effective_task_id=task_id, turn_id=turn_id,
                                               original_user_message=message, messages=[], conversation_history=[])
        self.assertEqual(context, '')
        return agent, task_id, turn_id

    def save_work(self, sources):
        """Create the immutable app-owned record without invoking any model."""
        refs = self.project / '.oxlyc/crew-work/refs'
        work = json.loads((refs / (self.reference + '.json')).read_text(encoding='utf-8'))
        work['sources'] = sources
        body = json.dumps(work, ensure_ascii=False, indent=2).encode('utf-8')
        reference = hashlib.sha256(body).hexdigest()
        (refs / (reference + '.json')).write_bytes(body)
        return reference

    def bind_saved_work(self, agent, turn_id, role, reference):
        """The server writes this binding after accepting a creative submit."""
        row = {'projectId': 'isolated-project', 'role': role, 'sessionId': agent.session_id,
               'turnId': turn_id, 'workRef': reference}
        key = hashlib.sha256(json.dumps([role, agent.session_id, turn_id], separators=(',', ':')).encode()).hexdigest()
        directory = self.project / '.oxlyc/crew-work/bindings'
        directory.mkdir(parents=True, exist_ok=True)
        (directory / (key + '.json')).write_text(json.dumps(row), encoding='utf-8')

    def native_dispatch(self, agent, task_id, target, process_id):
        from agent.tool_executor import _ToolCallRef, _pre_tool_block, _resolve_sequential_dispatch
        call = _ToolCallRef('message_agent', {'target': target, 'message': '请继续本岗创作。'},
                            task_id, 'send-' + process_id, [])
        dispatch = _resolve_sequential_dispatch(agent, call, [])
        blocked, args = _pre_tool_block(agent, call)
        self.assertIsNone(blocked)
        call.args = args
        ack = json.dumps({'status': 'queued', 'process_id': process_id, 'reply_delivery': 'poll'})
        # The transport launch alone is stubbed: actual roster/identity/envelope
        # dispatch and the official terminal post-tool hook still run.
        with patch('tools.bot_mode_dm._start_delivery', return_value=ack) as launch:
            result = dispatch.execute(args)
        self.assertEqual(json.loads(result)['process_id'], process_id)
        call.emit_post(agent, result)
        self.assertEqual(launch.call_count, 1)
        return launch.call_args.args[1]

    def assert_bound_reference(self, agent, task_id, reference):
        from agent.tool_executor import _ToolCallRef, _pre_tool_block
        call = _ToolCallRef('mcp_oxlyc_crew_work', {'action': 'read'}, task_id, 'inspect-binding', [])
        blocked, args = _pre_tool_block(agent, call)
        self.assertIsNone(blocked)
        self.assertEqual(args.get('workRef'), reference)

    def completed_acting_reply(self, envelope, director_source):
        from agent.turn_finalizer import apply_llm_output_transform
        self.load_profile('gaffer')
        actor, task_id, turn_id = self.begin_native_turn('gaffer', 'acting-completion', envelope)
        sources = {'director': director_source, 'acting': {'revision': 1, 'payload': {
            'events': [{'id': 'event-1', 'parentShotId': 'shot-1', 'text': '甲让出门口，乙仍握住门把。'}]}}}
        reference = self.save_work(sources)
        self.bind_saved_work(actor, turn_id, 'acting', reference)
        response, transformed, original = apply_llm_output_transform(
            actor, '表演已保存。', turn_id=turn_id)
        self.assertTrue(transformed)
        self.assertEqual(original, '表演已保存。')
        self.assertEqual(response, '表演已保存。\n\n[oxlyc-work:' + reference + ']')
        # Native finalization calls this seam again; the footer must remain unique.
        repeated, _, _ = apply_llm_output_transform(actor, response, turn_id=turn_id)
        self.assertEqual(repeated, response)
        return reference, response

    def test_native_final_completion_binds_return_turn_and_next_camera_dispatch(self):
        from agent.agent_runtime_helpers import note_turn_persisted
        from agent.turn_context import _bind_turn_identity, _collect_pre_llm_call_context
        try:
            from agent.completion_notices.rendering import format_process_notification
        except ModuleNotFoundError as error:
            if error.name not in ('agent.completion_notices', 'agent.completion_notices.rendering'):
                raise
            from tools.process_registry_notifications import format_process_notification
        director_source = {'revision': 1, 'payload': {'parentShotIds': ['shot-1']}}
        director_ref = self.save_work({'director': director_source})
        self.load_profile('film-director')
        director, task_id, original_turn = self.begin_native_turn(
            'film-director', 'director-completion', '处理本场。\n[oxlyc-work:' + director_ref + ']')
        envelope = self.native_dispatch(director, task_id, 'gaffer', 'dm-background')
        acting_ref, final = self.completed_acting_reply(envelope, director_source)

        # Desktop's native completion starts a new turn from this actual format;
        # no model-authored second message or special reply workflow is required.
        completion = format_process_notification({
            'type': 'completion', 'session_id': 'dm-background', 'exit_code': 0,
            'command': 'native bot delivery',
            'output': json.dumps({'status': 'settled', 'reply': final}, ensure_ascii=False),
        })
        self.assertIsInstance(completion, str)
        self.assertIn('[oxlyc-work:' + acting_ref + ']', completion)
        os.environ['HERMES_HOME'] = str(self.profiles['film-director'])
        note_turn_persisted(director)  # Native async notification starts after the prior turn settles.
        next_task, next_turn = _bind_turn_identity(director, None, None, None, None, None)
        self.assertNotEqual(next_turn, original_turn)
        context = _collect_pre_llm_call_context(
            director, effective_task_id=next_task, turn_id=next_turn,
            original_user_message=completion, messages=[], conversation_history=[])
        self.assertEqual(context, '')
        self.assert_bound_reference(director, next_task, acting_ref)
        camera_envelope = self.native_dispatch(director, next_task, 'cinematographer', 'dm-camera')
        self.assertIn('[oxlyc-work:' + acting_ref + ']', camera_envelope)
        self.assertNotIn('[oxlyc-work:' + director_ref + ']', camera_envelope)
        self.load_profile('cinematographer')
        camera, camera_task, _ = self.begin_native_turn('cinematographer', 'camera-completion', camera_envelope)
        self.assert_bound_reference(camera, camera_task, acting_ref)

    def exercise_native_process_completion(self, action):
        from agent.tool_executor import _ToolCallRef
        from agent.turn_context import _collect_pre_llm_call_context
        director_source = {'revision': 1, 'payload': {'parentShotIds': ['shot-1']}}
        director_ref = self.save_work({'director': director_source})
        self.load_profile('film-director')
        original = '处理本场。\n[oxlyc-work:' + director_ref + ']'
        director, task_id, turn_id = self.begin_native_turn('film-director', 'director-' + action, original)
        envelope = self.native_dispatch(director, task_id, 'gaffer', 'dm-polled')
        acting_ref, final = self.completed_acting_reply(envelope, director_source)
        os.environ['HERMES_HOME'] = str(self.profiles['film-director'])
        self.assert_bound_reference(director, task_id, director_ref)
        # process is publicly aliased to process_manage before native dispatch.
        wait = _ToolCallRef('process_manage', {'action': action, 'session_id': 'dm-polled'},
                            task_id, action + '-reply', [])
        result = json.dumps({'status': 'exited', 'session_id': 'dm-polled', 'exit_code': 0,
                             'output_preview' if action == 'poll' else 'output':
                             json.dumps({'status': 'settled', 'reply': final}, ensure_ascii=False)})
        wait.emit_post(director, result)
        self.assert_bound_reference(director, task_id, acting_ref)
        # The next model iteration still has the ORIGINAL incoming director ref.
        # Its pre-LLM hook must preserve the causal process-receipt adoption.
        context = _collect_pre_llm_call_context(
            director, effective_task_id=task_id, turn_id=turn_id,
            original_user_message=original, messages=[{'role': 'tool', 'content': result}],
            conversation_history=[])
        self.assertEqual(context, '')
        self.assert_bound_reference(director, task_id, acting_ref)
        camera_envelope = self.native_dispatch(director, task_id, 'cinematographer', 'dm-camera-after-wait')
        self.assertIn('[oxlyc-work:' + acting_ref + ']', camera_envelope)
        self.assertNotIn('[oxlyc-work:' + director_ref + ']', camera_envelope)

    def test_native_process_wait_adopts_returned_work_in_the_same_director_turn(self):
        self.exercise_native_process_completion('wait')

    def test_native_process_poll_adopts_complete_short_receipt_in_the_same_turn(self):
        self.exercise_native_process_completion('poll')

    def test_native_tools_reach_hermes_policy_unchanged(self):
        from agent.tool_executor import _ToolCallRef, _pre_tool_block
        self.load_profile('film-director')
        agent, task_id, _ = self.begin_native_turn('film-director', 'creative-session', '')
        for name, args in (('terminal', {'command': 'pwd'}), ('execute_code', {'code': 'print(1)'}),
                           ('process_manage', {'action': 'wait'}), ('delegate_task', {'goal': 'test'})):
            with self.subTest(tool=name):
                blocked, forwarded = _pre_tool_block(agent, _ToolCallRef(name, dict(args), task_id, 'native-' + name, []))
                self.assertIsNone(blocked)
                self.assertEqual(forwarded, args)

    def test_native_turn_iteration_and_actual_bot_envelope_preserve_reference(self):
        from agent.tool_executor import _ToolCallRef, _pre_tool_block, _resolve_sequential_dispatch
        from agent.turn_context import _collect_pre_llm_call_context
        self.load_profile('film-director')
        original_message = '请制作这场。\n[oxlyc-work:' + self.reference + ']'
        agent, task_id, turn_id = self.begin_native_turn('film-director', 'director-session',
                                                        original_message)
        # Simulate the app's successful submit: new immutable reference and the
        # exact shared binding file format. The following native hook receives
        # the OLD incoming message and must not undo this server-owned update.
        refs = self.project / '.oxlyc/crew-work/refs'
        updated = json.loads((refs / (self.reference + '.json')).read_text())
        updated['sources'] = {'director': {'revision': 1, 'payload': {'parentShotIds': ['shot-1']}}}
        body = json.dumps(updated, indent=2).encode()
        active_ref = hashlib.sha256(body).hexdigest()
        (refs / (active_ref + '.json')).write_bytes(body)
        binding = {'projectId': 'isolated-project', 'role': 'director', 'sessionId': agent.session_id,
                   'turnId': turn_id, 'workRef': active_ref}
        key = hashlib.sha256(json.dumps(['director', agent.session_id, turn_id], separators=(',', ':')).encode()).hexdigest()
        (self.project / '.oxlyc/crew-work/bindings' / (key + '.json')).write_text(json.dumps(binding), encoding='utf-8')
        self.assertEqual(_collect_pre_llm_call_context(agent, effective_task_id=task_id, turn_id=turn_id,
                         original_user_message=original_message, messages=[], conversation_history=[]), '')
        for request in ('api-attempt-1', 'api-attempt-2'):
            agent._current_api_request_id = request
            call = _ToolCallRef('mcp_oxlyc_crew_work', {'action': 'submit', 'payload': {'notes': 'draft'}}, task_id, request, [])
            blocked, args = _pre_tool_block(agent, call)
            self.assertIsNone(blocked)
            self.assertEqual(args['turnId'], turn_id)
            self.assertEqual(args['sessionId'], 'director-session')
            self.assertEqual(args['workRef'], active_ref)
            self.assertEqual(args['payload'], {'notes': 'draft'})
        # Hermes can rotate the persisted session during this same turn. Build
        # its actual DB continuation and keep the native turn ID unchanged.
        agent._session_db.end_session('director-session', 'compression')
        agent._session_db.create_session('director-compressed', source='desktop',
                                         parent_session_id='director-session', cwd=str(self.project))
        agent.session_id = 'director-compressed'
        self.assertEqual(_collect_pre_llm_call_context(agent, effective_task_id=task_id, turn_id=turn_id,
                         original_user_message=original_message, messages=[], conversation_history=[]), '')
        call = _ToolCallRef('mcp_oxlyc_crew_work', {'action': 'submit'}, task_id, 'after-compaction', [])
        blocked, args = _pre_tool_block(agent, call)
        self.assertIsNone(blocked)
        self.assertEqual(args['sessionId'], 'director-compressed')
        self.assertEqual(args['turnId'], turn_id)
        self.assertEqual(args['workRef'], active_ref)
        call = _ToolCallRef('message_agent', {'target': 'gaffer', 'message': '请处理表演。'}, task_id, 'send-1', [])
        dispatch = _resolve_sequential_dispatch(agent, call, [])
        blocked, args = _pre_tool_block(agent, call)
        self.assertIsNone(blocked)
        # Only the transport launch is stubbed. Official Bot Chat gate, roster,
        # target resolution, sender envelope and inline tool dispatch run for real.
        with patch('tools.bot_mode_dm._start_delivery', return_value='{"status":"queued"}') as launch:
            self.assertEqual(json.loads(dispatch.execute(args))['status'], 'queued')
        self.assertEqual(launch.call_count, 1)
        envelope = launch.call_args.args[1]
        self.assertTrue(envelope.startswith('Message from '))
        self.assertIn('(@film-director):', envelope)
        self.assertIn('[oxlyc-work:' + active_ref + ']', envelope)
        self.assertNotIn('[oxlyc-work:' + self.reference + ']', envelope)
        self.load_profile('gaffer')
        recipient, recipient_task, recipient_turn = self.begin_native_turn('gaffer', 'acting-session', envelope)
        call = _ToolCallRef('mcp_oxlyc_crew_work', {'action': 'submit'}, recipient_task, 'receive-1', [])
        blocked, args = _pre_tool_block(recipient, call)
        self.assertIsNone(blocked)
        self.assertEqual(args['role'], 'acting')
        self.assertEqual(args['turnId'], recipient_turn)
        self.assertNotEqual(recipient_turn, turn_id)
        self.assertEqual(args['workRef'], active_ref)


if __name__ == '__main__':
    unittest.main()
