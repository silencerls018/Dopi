"""Regression: empty/None referenceAssets must not invent an empty allowlist."""
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

spec = importlib.util.spec_from_file_location(
    'crew_final_ref_assets', Path(__file__).with_name('crew_final.py'))
final = importlib.util.module_from_spec(spec)
spec.loader.exec_module(final)


class ReferenceAssetsGateTests(unittest.TestCase):
    def test_manifest_none_and_empty_become_none(self):
        self.assertIsNone(final.reference_assets_from_manifest(None))
        self.assertIsNone(final.reference_assets_from_manifest([]))
        self.assertIsNone(final.reference_assets_from_manifest(
            {'schema': 'asset-reference-manifest/v1', 'assets': []}))

    def test_manifest_real_assets_returned(self):
        assets = [{'reference_tag': '@hero', 'name': 'hero', 'asset_id': 'a1', 'asset_type': 'character'}]
        self.assertEqual(final.reference_assets_from_manifest(assets), assets)
        self.assertEqual(
            final.reference_assets_from_manifest(
                {'schema': 'asset-reference-manifest/v1', 'assets': assets}),
            assets,
        )

    def test_gate_payload_omits_referenceAssets_when_none_or_empty(self):
        captured = {}

        def fake_run(cmd, input=None, **kwargs):
            captured['payload'] = json.loads(input)
            class Done:
                returncode = 0
                stdout = json.dumps({'ok': True, 'issues': []})
                stderr = ''
            return Done()

        with tempfile.TemporaryDirectory() as tmp:
            gate = Path(tmp) / 'crew-gate.cjs'
            gate.write_text('// stub', encoding='utf-8')
            runtime = Path(tmp) / 'crew-gate-runtime.json'
            # Point at a real file so Path.is_file() passes; subprocess is mocked.
            node = Path(tmp) / 'node.exe'
            node.write_bytes(b'')
            runtime.write_text(json.dumps({'nodeExecutable': str(node)}), encoding='utf-8')
            with mock.patch.object(final, '__file__', str(Path(tmp) / 'crew_final.py')):
                with mock.patch('subprocess.run', side_effect=fake_run):
                    final.run_shared_prompt_unit_gate('prompt', 2, ['CUT-1'], [], None, 't')
                    self.assertNotIn('referenceAssets', captured['payload'])
                    final.run_shared_prompt_unit_gate('prompt', 2, ['CUT-1'], [], [], 't')
                    self.assertNotIn('referenceAssets', captured['payload'])
                    assets = [{'reference_tag': '@hero', 'name': 'hero', 'asset_id': 'a1', 'asset_type': 'character'}]
                    final.run_shared_prompt_unit_gate('prompt', 2, ['CUT-1'], [], assets, 't')
                    self.assertEqual(captured['payload']['referenceAssets'], assets)

    def test_root_reference_assets_reads_brief_manifest(self):
        class Conn:
            def execute(self, sql, params=()):
                class Cursor:
                    def fetchone(inner_self):
                        if 'task_runs' in sql:
                            return None
                        return {
                            'id': 't_root',
                            'project_id': None,
                            'status': 'done',
                            'result': json.dumps({
                                'schema': 'director-plan/v1',
                                'brief': {
                                    'task_kind': 'video_prompt',
                                    'asset_reference_manifest': {
                                        'schema': 'asset-reference-manifest/v1',
                                        'assets': [{
                                            'asset_id': 'a1',
                                            'name': 'hero',
                                            'reference_tag': '@hero',
                                            'asset_type': 'character',
                                            'shot_ids': ['CUT-1'],
                                        }],
                                    },
                                },
                            }),
                        }
                return Cursor()
        assets = final.root_reference_assets(Conn(), 't_root', 'proj')
        self.assertEqual(assets[0]['reference_tag'], '@hero')


if __name__ == '__main__':
    unittest.main()
