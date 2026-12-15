import importlib.util
import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from unittest.mock import patch
from pathlib import Path
from types import SimpleNamespace
from hermes_state import SessionDB

spec = importlib.util.spec_from_file_location('prepare_native_bots', Path(__file__).with_name('prepare_home.py'))
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)


def make_bot_session(project, profile, *, foreign_home=None, old_fingerprint=False):
    from gateway.session import _session_key_namespace
    from gateway.session_policy import LocalSessionPolicy
    from gateway.session_policy_credentials import PREFIX, config_reference
    from dataclasses import asdict

    home = project / helper.BOT_HOME
    if profile:
        home = home / 'profiles' / profile
    home.mkdir(parents=True, exist_ok=True)
    sid, tip = 'bot-chat', 'compressed-tip'
    route = f'{_session_key_namespace(profile)}:local:dm:{sid}'
    source_home = str(foreign_home or home)
    authority = SimpleNamespace(profile_id=source_home, persistence=SimpleNamespace(scope=SimpleNamespace(profile_dir=source_home)))
    config = {'mcp_servers': {'local_tools': {'url': 'http://127.0.0.1:4567/tools', 'headers': {'Authorization': None}}}}
    secret_path = ('mcp_servers', 'local_tools', 'headers', 'Authorization')
    policy = LocalSessionPolicy('gui', 'desktop', str(project), 'demo-model', (), json.dumps(config),
                                json.dumps({'source': 'gui', 'follow_profile_config': True, 'cwd': str(project)}),
                                json.dumps({'TERMINAL_CWD': str(project)}))
    policy_data = asdict(policy)
    ref = config_reference(authority, sid, policy, {secret_path: 'fixture-value'})
    if old_fingerprint:
        reference = json.loads(ref[len(PREFIX):])
        reference.pop('bound')
        ref = PREFIX + json.dumps(reference)
    policy_data['config_secret_ref'] = ref
    receipt = {'session_id': sid, 'profile_id': str(home), 'route': route, 'lineage': [sid, tip],
               'entry': {'session_id': tip, 'session_key': route}, 'policy': policy_data}
    with sqlite3.connect(home / 'state.db') as db:
        db.executescript('CREATE TABLE sessions(id TEXT, cwd TEXT, git_repo_root TEXT, chat_id TEXT, session_key TEXT);'
                         'CREATE TABLE state_meta(key TEXT PRIMARY KEY, value TEXT);'
                         'CREATE TABLE messages(session_id TEXT, content TEXT);')
        db.executemany('INSERT INTO sessions VALUES(?, ?, ?, ?, ?)',
                       [(sid, str(project), str(project), sid, route), (tip, str(project), str(project), sid, route)])
        db.execute('INSERT INTO state_meta VALUES(?, ?)', (helper.LOCAL_POLICY + sid, json.dumps(receipt)))
        db.execute('INSERT INTO messages VALUES(?, ?)', (tip, '请保留这一场的原稿'))
    db.close()
    return json.loads(json.dumps(receipt))


def bot_session_after_move(project, profile):
    home = project / helper.BOT_HOME
    if profile:
        home = home / 'profiles' / profile
    with sqlite3.connect(home / 'state.db') as db:
        raw, = db.execute('SELECT value FROM state_meta').fetchone()
        paths = db.execute('SELECT DISTINCT cwd,git_repo_root FROM sessions').fetchall()
        messages = db.execute('SELECT * FROM messages').fetchall()
    db.close()
    return home, json.loads(raw), paths, messages


class HistoryTests(unittest.TestCase):
    def test_unrelated_global_sessions_do_not_require_a_full_history_copy(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            database = root / 'state.db'
            with closing(sqlite3.connect(database)) as db, db:
                db.execute('CREATE TABLE sessions (cwd TEXT)')
                db.execute('INSERT INTO sessions VALUES (?)', (str(root / 'other'),))
            self.assertFalse(helper.has_project_history(database, root / 'selected'))
            self.assertTrue(helper.has_project_history(database, root / 'other'))

    def test_rename_keeps_bot_session_history_and_rebases_its_working_directory(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            database = root / "profiles" / "editor" / "state.db"
            database.parent.mkdir(parents=True)
            old, new = root / "before", root / "after"
            with sqlite3.connect(database) as db:
                db.execute("CREATE TABLE sessions(id TEXT, cwd TEXT, git_repo_root TEXT, title TEXT)")
                db.executemany("INSERT INTO sessions VALUES(?, ?, ?, ?)", [
                    ("ours", str(old), str(old), "标题"), ("other", str(root), str(root), "外部会话")])
            db.close()
            helper.relocate_project_sessions(root, str(old), new)
            with sqlite3.connect(database) as db:
                self.assertEqual(db.execute("SELECT * FROM sessions ORDER BY id").fetchall(), [
                    ("other", str(root), str(root), "外部会话"), ("ours", str(new), str(new), "标题")])
            db.close()

    @unittest.skipIf(helper.open_persistence is None, 'Before native gateway policies')
    def test_repeated_project_renames_keep_named_default_and_compressed_bot_chats(self):
        from gateway.session_policy import restore_policy
        from gateway.session_policy_credentials import PREFIX, recover_config_secrets

        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            project = root / '666'
            profiles = (None, 'film-director', 'cinematographer')
            initial = {profile: make_bot_session(project, profile, old_fingerprint=profile is None) for profile in profiles}
            for name in ('888666', '摄影 复核（新）', 'Case Test', 'case test', '666'):
                previous = project
                project = root / name
                previous.rename(project)
                bot_home = project / helper.BOT_HOME
                self.assertEqual(helper.relocate_project_sessions(bot_home, str(previous), project), len(profiles))
                self.assertEqual(helper.relocate_project_sessions(bot_home, str(previous), project), 0)
                for profile in profiles:
                    home, receipt, paths, messages = bot_session_after_move(project, profile)
                    original = initial[profile]
                    self.assertEqual({k: v for k, v in receipt.items() if k != 'policy'},
                                     {k: v for k, v in original.items() if k != 'policy'})
                    self.assertEqual(paths, [(str(project), str(project))])
                    self.assertEqual(messages, [('compressed-tip', '请保留这一场的原稿')])
                    policy = restore_policy(receipt['policy'])
                    self.assertEqual(policy.cwd, str(project))
                    self.assertEqual(policy.model, 'demo-model')
                    self.assertEqual(policy.request_json, original['policy']['request_json'])
                    reference = json.loads(policy.config_secret_ref[len(PREFIX):])
                    first_reference = json.loads(original['policy']['config_secret_ref'][len(PREFIX):])
                    self.assertEqual(reference['entries'], first_reference['entries'])
                    self.assertEqual(reference.get('bound'), first_reference.get('bound'))
                    authority = SimpleNamespace(profile_id=str(home),
                                                persistence=SimpleNamespace(scope=SimpleNamespace(profile_dir=home)))
                    current = json.loads(policy.config_json)
                    current['mcp_servers']['local_tools']['headers']['Authorization'] = 'fixture-value'
                    with patch('gateway.run._load_gateway_config', return_value=current):
                        recovered = recover_config_secrets(authority, policy, skip=())
                    self.assertEqual(list(recovered.values()), ['fixture-value'])

    @unittest.skipIf(helper.open_persistence is None, 'Before native gateway policies')
    def test_renames_again_after_only_one_profile_finishes_moving(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            before, interim, final = (root / name for name in ('first', 'interim', 'final'))
            profiles = ('film-director', 'cinematographer')
            for profile in profiles:
                make_bot_session(before, profile)
            before.rename(interim)
            self.assertEqual(helper.relocate_project_sessions(interim / helper.BOT_HOME, str(before), interim,
                                                             only_profile=profiles[0]), 1)
            interim.rename(final)
            self.assertEqual(helper.relocate_project_sessions(final / helper.BOT_HOME, [str(before), str(interim)], final), 2)
            for profile in profiles:
                _, receipt, paths, _ = bot_session_after_move(final, profile)
                self.assertEqual(receipt['policy']['cwd'], str(final))
                self.assertEqual(paths, [(str(final), str(final))])

    @unittest.skipIf(helper.open_persistence is None, 'Before native gateway policies')
    def test_repairs_previously_renamed_project_and_keeps_foreign_binding_refused(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            before, after = root / 'old', root / 'new'
            make_bot_session(before, 'film-director')
            foreign = make_bot_session(before, 'cinematographer',
                                       foreign_home=root / 'unrelated' / helper.BOT_HOME / 'profiles/cinematographer')
            before.rename(after)
            bot_home = after / helper.BOT_HOME
            for database in (bot_home / 'profiles').glob('*/state.db'):
                with sqlite3.connect(database) as db:
                    db.execute('UPDATE sessions SET cwd=?', (str(after),))
                db.close()
            with patch.object(helper, 'ensure_owned_launcher'):
                self.assertTrue(helper.prepare({'root': str(bot_home), 'directory': str(after), 'title': 'Bot Chat',
                                                'repairProjectSessions': True, 'profiles': []})['ok'])
            self.assertEqual(bot_session_after_move(after, 'film-director')[1]['policy']['cwd'], str(after))
            self.assertEqual(bot_session_after_move(after, 'cinematographer')[1], foreign)

    def test_canvas_thread_import_keeps_only_its_transcript_and_compression_tip(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            legacy, thread, fresh = (root / name for name in ("legacy", "thread", "fresh"))
            for directory in (legacy, thread, fresh):
                directory.mkdir()
            session = "oxlyc:canvas:one:thread-a"
            db = SessionDB(db_path=legacy / "state.db")
            try:
                db.create_session(session, source="api_server", cwd=str(legacy))
                db.append_message(session, "user", "opening request")
                db.end_session(session, "compression")
                db.create_session("compressed-a", source="api_server", parent_session_id=session)
                db.append_message("compressed-a", "assistant", "prior tool context")
                db.create_session("oxlyc:canvas:one:thread-b", source="api_server", cwd=str(legacy))
                db.append_message("oxlyc:canvas:one:thread-b", "user", "unrelated chat")
            finally:
                db.close()
            before = (legacy / "state.db").read_bytes()
            helper.prepare_canvas_thread(legacy, fresh, "thread-with-no-history")
            self.assertFalse((fresh / "state.db").exists())
            helper.prepare_canvas_thread(legacy, thread, session)
            helper.prepare_canvas_thread(legacy, thread, session)
            dst = SessionDB(db_path=thread / "state.db", read_only=True)
            try:
                self.assertEqual([m["content"] for m in dst.get_messages(session)], ["opening request"])
                self.assertEqual([m["content"] for m in dst.get_messages("compressed-a")], ["prior tool context"])
                self.assertEqual(dst.get_session("compressed-a")["parent_session_id"], session)
                self.assertIsNone(dst.get_session("oxlyc:canvas:one:thread-b"))
            finally:
                dst.close()
            self.assertEqual(before, (legacy / "state.db").read_bytes())

    def test_older_source_indexes_are_migrated_only_on_a_snapshot(self):
        with tempfile.TemporaryDirectory() as temp:
            database = Path(temp) / 'state.db'
            db = SessionDB(db_path=database)
            db.create_session('retained-chat', source='desktop', cwd=temp)
            db.append_message('retained-chat', 'user', 'retain this message')
            db.close()
            raw = sqlite3.connect(database)
            try:
                raw.execute('DROP INDEX IF EXISTS idx_messages_session')
                raw.commit()
            finally:
                raw.close()
            before = database.read_bytes()
            with helper.portable_history_source(database) as native:
                self.assertEqual(native.search_sessions(limit=20)[0]['id'], 'retained-chat')
                exported = native.export_session('retained-chat', include_inactive=True)
                self.assertEqual(exported['messages'][0]['content'], 'retain this message')
            self.assertEqual(before, database.read_bytes())

    def test_reset_never_reimports_global_history_even_for_new_roles(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source, directory, home = root / 'global', root / 'project', root / 'native'
            for folder in (source, directory, home / 'profiles/film-director', home / 'profiles/gaffer'):
                folder.mkdir(parents=True)
            db = SessionDB(db_path=source / 'state.db')
            try:
                db.create_session('old-project-chat', source='desktop', cwd=str(directory))
                db.set_session_title('old-project-chat', 'Bot Chat')
                db.append_message('old-project-chat', 'user', 'must never return after reset')
            finally:
                db.close()
            before = (source / 'state.db').read_bytes()
            (home / '.oxlyc-history-reset.json').write_text('{"projectId":"a"}')
            for name in ('film-director', 'gaffer'):
                outcome = helper.prepare_profile(home, directory, 'old-title', name, str(source))
                self.assertEqual(outcome['imported'], 0)
                dst = SessionDB(db_path=home / 'profiles' / name / 'state.db', read_only=True)
                try:
                    self.assertIsNone(dst.get_session('old-project-chat'))
                    self.assertEqual(dst.get_messages(outcome['canonical']), [])
                finally:
                    dst.close()
            self.assertEqual(before, (source / 'state.db').read_bytes())

    def test_launcher_preparation_never_changes_another_hermes_install(self):
        import hermes_cli._launchers as launchers
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'install-stamp.json').write_text(json.dumps({'source': 'hermes', 'updateMechanism': 'self'}))
            target = root / '.hermes/bin/hermes.exe'
            target.parent.mkdir(parents=True)
            target.write_bytes(b'original native launcher')
            with patch.object(launchers, '__file__', str(root / 'hermes_cli/_launchers.py')), patch.object(launchers, 'mint_launcher') as writer:
                helper.ensure_owned_launcher()
                writer.assert_not_called()
            self.assertEqual(target.read_bytes(), b'original native launcher')

    def test_native_history_migration_keeps_only_current_project_and_never_changes_source(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source, directory, other = root / 'global-profile', root / 'a', root / 'b'
            for path in (source, directory, other):
                path.mkdir()
            db = SessionDB(db_path=source / 'state.db')
            try:
                for sid, cwd, text in [('a-chat', directory, 'original A'), ('b-chat', other, 'secret B')]:
                    db.create_session(sid, source='desktop', cwd=str(cwd))
                    db.set_session_title(sid, 'old-project-title' if sid == 'a-chat' else 'other-title')
                    db.append_message(sid, 'user', text)
            finally:
                db.close()
            before = (source / 'state.db').read_bytes()
            home = root / 'native'
            (home / 'profiles/film-director').mkdir(parents=True)
            data = {'root': str(home), 'directory': str(directory), 'title': 'old-project-title',
                    'profiles': [{'name': 'film-director', 'source': str(source)}]}
            first = helper.prepare(data)
            self.assertEqual(first, helper.prepare(data))
            dst = SessionDB(db_path=home / 'profiles/film-director/state.db', read_only=True)
            try:
                self.assertEqual(dst.get_session('a-chat')['title'], 'Bot Chat')
                self.assertEqual(dst.get_messages('a-chat')[0]['content'], 'original A')
                self.assertIsNone(dst.get_session('b-chat'))
            finally:
                dst.close()
            self.assertEqual(before, (source / 'state.db').read_bytes())


if __name__ == '__main__':
    unittest.main()
