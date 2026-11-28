"""Guard: when final draft already covers all shots and units pass gate, refuse save."""
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

spec = importlib.util.spec_from_file_location(
    'crew_final_under_test', Path(__file__).with_name('crew_final.py'))
final = importlib.util.module_from_spec(spec)
spec.loader.exec_module(final)


def covered_draft():
    shots = [{'shot_id': f'CUT-{i:02d}', 'duration_seconds': 2} for i in range(1, 4)]
    units = [{
        'unit_id': 'u1',
        'duration_seconds': 6,
        'shot_ids': ['CUT-01', 'CUT-02', 'CUT-03'],
        'audible_speaker': '',
        'prompt': '## 模块一：一镜到底形式/Single Take\n正文足够长用于测试门禁短路',
    }]
    return {
        'result': {
            'schema': 'final-video-prompts/v3',
            'script_title': '测',
            'first_actor': '甲',
            'shots': shots,
            'variants': {'30s': units},
            'staging_assets': [],
        },
        'metadata': {},
    }


class ReadyForCompleteGuardTests(unittest.TestCase):
    def test_ready_when_covered_and_gate_ok(self):
        with mock.patch.object(final, 'run_shared_prompt_unit_gate', return_value=None):
            self.assertTrue(final.draft_ready_for_empty_complete(covered_draft()))

    def test_not_ready_when_gate_fails(self):
        with mock.patch.object(final, 'run_shared_prompt_unit_gate', side_effect=ValueError('SWS 08 fail')):
            self.assertFalse(final.draft_ready_for_empty_complete(covered_draft()))

    def test_not_ready_when_shot_missing(self):
        draft = covered_draft()
        draft['result']['variants']['30s'][0]['shot_ids'] = ['CUT-01', 'CUT-02']
        with mock.patch.object(final, 'run_shared_prompt_unit_gate', return_value=None):
            self.assertFalse(final.draft_ready_for_empty_complete(draft))

    def test_refuse_raises_exact_empty_patch_recipe(self):
        draft = covered_draft()
        with mock.patch.object(final, 'run_shared_prompt_unit_gate', return_value=None):
            with self.assertRaises(ValueError) as raised:
                final.refuse_save_when_ready_for_complete(draft)
        message = str(raised.exception)
        self.assertIn('crew-draft-patch/v1', message)
        self.assertIn('"changes":[]', message.replace(' ', ''))
        self.assertIn('kanban_save_prompt_unit', message)
        self.assertIn('kanban_complete', message)
        self.assertIn('画布', message)


if __name__ == '__main__':
    unittest.main()
