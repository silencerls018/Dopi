"""Regression: JSON task bodies must receive the same binding as line headers."""
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

plugin = Path(__file__).resolve().parents[2] / 'resources/hermes-plugins/oxlyc-project-board'
spec = importlib.util.spec_from_file_location('crew_input_test', plugin / 'crew_input.py')
inputs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(inputs)


class EnvelopeTest(unittest.TestCase):
    def test_json_and_annotations_keep_original_and_bind_snapshot(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            binding = dict(sessionId='s', projectId='p', directory='C:/project')
            identity = hashlib.sha256(b's:r').hexdigest()
            folder = root / 'kanban/boards' / ('oxlyc-' + hashlib.sha256(b'p').hexdigest()[:20]) / 'inputs'
            folder.mkdir(parents=True)
            text = '他望向远处，说：他应该不会来了。'
            (folder / (identity + '.json')).write_text(json.dumps(dict(schema='crew-input/v1', **binding,
                requestId='r', text=text, textHash=hashlib.sha256(text.encode()).hexdigest())), encoding='utf-8')
            original = json.dumps(dict(stage='root_orchestration', task_kind='video_prompt', request_id='r',
                project_root='C:\\Users\\user\\project'), ensure_ascii=False) + '\nplatform annotation'
            normalized = inputs.normalize_envelope(original)
            self.assertIn(original, normalized)
            stamped = inputs.stamp_input(root, binding, normalized, {})
            self.assertTrue(inputs.has_complete_input(root, 'p', 'C:/project', stamped))
            self.assertEqual(inputs.task_snapshot(root, 'p', 'C:/project', stamped)['text'], text)

    def test_malformed_json_does_not_create_a_silently_unbound_card(self):
        with self.assertRaisesRegex(ValueError, '尚未建卡'):
            inputs.normalize_envelope(r'{"stage":"root_orchestration","project_root":"C:\Users\user"}')

    def test_only_top_level_fields_count(self):
        original = json.dumps(dict(scene_note='stage: root_orchestration\ntask_kind: video_prompt',
                                   nested=dict(stage='root_orchestration', task_kind='video_prompt')))
        self.assertEqual(inputs.normalize_envelope(original), original)
        self.assertEqual(inputs.normalize_envelope('stage: root_orchestration'), 'stage: root_orchestration')


if __name__ == '__main__':
    unittest.main()
