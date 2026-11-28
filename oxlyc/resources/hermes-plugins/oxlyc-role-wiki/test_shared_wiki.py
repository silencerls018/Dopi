import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('role_wiki_test', Path(__file__).with_name('__init__.py'))
plugin = importlib.util.module_from_spec(spec)
spec.loader.exec_module(plugin)


class SharedWikiTests(unittest.TestCase):
    def test_project_reads_its_own_role_reference_library_and_local_override(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            home = base / 'project/profiles/film-director'
            home.mkdir(parents=True)
            shared = base / 'global/wiki/roles/film-director'
            shared.mkdir(parents=True)
            (shared / 'index.md').write_text('professional reference', encoding='utf-8')
            (home / '.oxlyc-shared-wiki.json').write_text(json.dumps({'root': str(shared)}), encoding='utf-8')
            with patch.dict(os.environ, {'HERMES_HOME': str(home)}):
                result = json.loads(plugin.wiki_index())
                self.assertTrue(result['ok'])
                self.assertEqual(result['index'], 'professional reference')
                local = base / 'project/wiki/roles/film-director'
                local.mkdir(parents=True)
                (local / 'index.md').write_text('project edit', encoding='utf-8')
                self.assertEqual(json.loads(plugin.wiki_index())['index'], 'project edit')
                self.assertEqual((shared / 'index.md').read_text(encoding='utf-8'), 'professional reference')

    def test_rejects_another_roles_library(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            home = base / 'project/profiles/film-director'
            home.mkdir(parents=True)
            (home / '.oxlyc-shared-wiki.json').write_text(json.dumps({'root': str(base / 'global/wiki/roles/gaffer')}), encoding='utf-8')
            with patch.dict(os.environ, {'HERMES_HOME': str(home)}):
                with self.assertRaisesRegex(ValueError, 'active role'):
                    plugin._wiki_root()


if __name__ == '__main__':
    unittest.main()
