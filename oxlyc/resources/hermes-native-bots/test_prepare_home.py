import importlib.util
import json
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path
from hermes_state import SessionDB

spec = importlib.util.spec_from_file_location('prepare_native_bots', Path(__file__).with_name('prepare_home.py'))
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)


class HistoryTests(unittest.TestCase):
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
