import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

plugin = Path(__file__).resolve().parents[2] / 'resources/hermes-plugins/oxlyc-project-board'
spec = importlib.util.spec_from_file_location('final_storage_test', plugin / 'crew_revisions.py')
storage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(storage)


class FinalStorageTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.payload = dict(schema='final-video-prompts/v2', script_title='等待戏', first_actor='等待者', variants={
            v: [dict(unit_id=v+'-001', duration_seconds=15, shot_ids=['CUT-01'], prompt='原文正文。\n他应该不会来了。')]
            for v in ('15s', '30s')})
        storage.save_draft(self.root, 't_final', dict(result=self.payload, metadata={'root_task_id': 't_root'}))
        self.receipt = {k: self.payload[k] for k in ('schema', 'script_title', 'first_actor')}
        self.receipt['units'] = {v: [{k: u[k] for k in ('unit_id', 'duration_seconds', 'shot_ids')} for u in units]
                                 for v, units in self.payload['variants'].items()}

    def tearDown(self):
        self.tmp.cleanup()

    def test_exact_receipt_resolves_saved_text_without_rewriting(self):
        result, meta = storage.resolve_final_submission(self.root, 't_final', self.receipt, {'language': 'zh-CN'})
        self.assertEqual(result, self.payload)
        self.assertEqual(meta, {'root_task_id': 't_root', 'language': 'zh-CN'})

    def test_mismatched_or_incomplete_receipt_cannot_overwrite_draft(self):
        file = storage.draft_path(self.root, 't_final')
        original = file.read_bytes()
        for receipt in [dict(schema='final-video-prompts/v2'), copy.deepcopy(self.receipt)]:
            if 'units' in receipt:
                receipt['units']['15s'][0]['unit_id'] = 'other-card'
            with self.assertRaisesRegex(ValueError, '已有草稿未覆盖'):
                storage.resolve_final_submission(self.root, 't_final', receipt, {})
            self.assertEqual(file.read_bytes(), original)

    def test_full_payload_needs_no_recovery_and_another_card_cannot_borrow_draft(self):
        self.assertEqual(storage.resolve_final_submission(self.root, 't_final', self.payload, {})[0], self.payload)
        with self.assertRaises(ValueError):
            storage.resolve_final_submission(self.root, 'another_card', self.receipt, {})

    def test_valid_cross_variant_reference_still_works_and_invalid_reference_is_rejected(self):
        payload = copy.deepcopy(self.payload)
        second = payload['variants']['30s'][0]
        second.pop('prompt')
        second['reuse_prompt_from'] = payload['variants']['15s'][0]['unit_id']
        self.assertEqual(storage.resolve_final_submission(self.root, 't_final', payload, {})[0], payload)
        second['shot_ids'] = ['OTHER']
        with self.assertRaises(ValueError):
            storage.resolve_final_submission(self.root, 't_final', payload, {})


if __name__ == '__main__':
    unittest.main()
