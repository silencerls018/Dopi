"""Run with Python's standard-library unittest; no model/runtime dependencies."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[2] / 'resources/film-crew-profiles-v2/profiles/cinematographer/skills/cinematography/scripts'


class PhotographyHelpers(unittest.TestCase):
    def test_design_doc_accepts_current_and_saved_handheld_sentences(self):
        for sentence, movement, expected in [
            ('', '轻微手持呼吸感，缓推后停止位移。', 0),
            ('', '道具绑定视点，物体相对画框稳定。', 0),
            ('手持拍摄，晃动强度随剧情变化。', '奔跑时战地式手持，停步时收束。', 0),
            ('手持拍摄，画面保持轻微的呼吸感晃动。', '轻微手持缓推。', 0),
            ('', '', 1),
        ]:
            with self.subTest(sentence=sentence), tempfile.TemporaryDirectory() as folder:
                doc = Path(folder) / 'design.md'
                doc.write_text('\n'.join([
                    '固定要求：不要出现音乐，不要配乐',
                    '镜头01 / Shot 01',
                    f'- 0s–8s（8秒）{sentence}',
                    '起幅参考：画面起幅首帧参考@首帧图片',
                    f'镜头运动：{movement}',
                ]), encoding='utf8')
                result = subprocess.run([sys.executable, '-X', 'utf8', str(SCRIPTS / 'check_design_doc.py'), str(doc)], capture_output=True)
                self.assertEqual(result.returncode, expected, result.stdout.decode('utf8') + result.stderr.decode('utf8'))

    def test_delivered_units_checks_mixed_camera_modes_and_keeps_structural_guards(self):
        prompt = '\n'.join([
            '- 固定要求：不要出现音乐，不要配乐',
            '镜头01 / Shot 01', '- 0s–4s（4秒）',
            '  - 镜头运动：轻微手持呼吸感，缓慢横移。',
            '  - 起幅参考：画面起幅首帧参考@首帧图片',
            '镜头02 / Shot 02', '- 4s–8s（4秒）',
            '  - 镜头运动：道具绑定视点，物体相对画框稳定。',
        ])
        for name, content, duration, expected in [
            ('mixed', prompt, 8, 0),
            ('legacy', prompt.replace('（4秒）', '（4秒）手持拍摄，画面保持轻微的呼吸感晃动。'), 8, 0),
            ('missing movement', prompt.replace('道具绑定视点，物体相对画框稳定。', ''), 8, 1),
            ('gap', prompt.replace('4s–8s（4秒）', '5s–9s（4秒）'), 8, 1),
            ('missing first frame', prompt.replace('@首帧图片', ''), 8, 1),
            ('duration mismatch', prompt, 9, 1),
            ('over cap', prompt.replace('4s–8s（4秒）', '4s–34s（30秒）'), 34, 1),
        ]:
            with self.subTest(name=name), tempfile.TemporaryDirectory() as folder:
                receipt = Path(folder) / 'receipt.json'
                receipt.write_text(json.dumps({'status': 'waiting_assets', 'units': [
                    {'id': 'U1', 'duration': duration, 'prompt': content}
                ]}, ensure_ascii=False), encoding='utf-8')
                result = subprocess.run([sys.executable, '-X', 'utf8', str(SCRIPTS / 'check_delivered_units.py'), str(receipt)], capture_output=True)
                self.assertEqual(result.returncode, expected, result.stdout.decode('utf8') + result.stderr.decode('utf8'))

    def run_check(self, mutate=lambda p, e: None):
        shots = [dict(id=f's{i}', parentShotId=parent, eventIds=[f'e{i}'], duration=5,
                      **{key: 'text' for key in ['lens', 'framing', 'foreground', 'midground', 'background', 'movement', 'endFraming', 'sound', 'lighting', 'lightingChange']})
                 for i, parent in enumerate(['finale', 'opening'])]
        payload = dict(shots=shots, groups=[dict(id='a', shotIds=['s0']), dict(id='b', shotIds=['s1'])])
        extras = dict(expectedEventIds=['e0', 'e1'], expectedParentIds=['finale', 'opening'])
        mutate(payload, extras)
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            for name, value in [('payload', payload), ('extras', extras)]:
                (folder / f'{name}.json').write_text(json.dumps(value), encoding='utf8')
            (folder / 'check.json').write_text('user file', encoding='utf8')
            result = subprocess.run([sys.executable, str(SCRIPTS / 'precheck_cinematography_payload.py'), str(folder / 'payload.json'), str(folder / 'extras.json')], capture_output=True)
            self.assertEqual((folder / 'check.json').read_text(), 'user file')
            return result.returncode

    def test_valid_director_order_is_not_inferred_from_identifiers(self):
        self.assertEqual(self.run_check(), 0)

    def test_missing_field_fails(self):
        self.assertNotEqual(self.run_check(lambda p, e: p['shots'][0].pop('lens')), 0)

    def test_continuity_failure_propagates_to_precheck(self):
        self.assertNotEqual(self.run_check(lambda p, e: e.update(continuityGroups={'e0': 'same', 'e1': 'same'})), 0)

    def test_group_order_is_preserved(self):
        self.assertNotEqual(self.run_check(lambda p, e: p['groups'].reverse()), 0)

    def test_wrong_duration_fails(self):
        self.assertNotEqual(self.run_check(lambda p, e: p['shots'][0].update(duration=31)), 0)


if __name__ == '__main__':
    unittest.main()
