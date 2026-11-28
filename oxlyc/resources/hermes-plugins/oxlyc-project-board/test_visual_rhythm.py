"""Narration stays continuous while DP chooses useful visual cuts, without a model."""
import copy
import unittest

import crew_dp_timing as timing
import crew_template as template
from test_crew_template import fixture, render, second_cut


def visual_fixture(voiceover=True):
    value = fixture()
    cut = value['dp']['cuts'][0]
    cut['editorial_reason'] = '从人物反应切到握门把的手，再回到表情，让同一动作持续推进。'
    cut['visual_shots'] = []
    for duration, action in [(2, '男子呼气，肩膀落下，侧脸转向门外。'),
                             (2, '右手仍握住门把，指尖逐渐松开。'),
                             (3, '右手松开门把，垂向身侧，脸朝门外。')]:
        shot = copy.deepcopy({k: cut[k] for k in ('camera', 'layers', 'lighting', 'lighting_effects', 'sound', 'continuity_in', 'continuity_out')})
        shot.update(duration=duration, performance=action, sound='呼吸与门把轻响，声音保持连续。')
        cut['visual_shots'].append(shot)
    value['dp']['prompt_plan']['units'][0]['format_mode'] = 'controlled_multi_shot_sequence'
    if voiceover:
        value['brief']['performance_blocks'] = []
        event = value['acting']['cuts'][0]['events'][1]
        event.pop('dialogue')
        event['voiceover_text'] = '我不会走。'
        value['acting']['cuts'][0]['performance'] = '男子呼气、松开门把；画外音：“我不会走。”'
    else:
        cut['continuous_audio_event_ids'] = ['evt_line']
    return value


class VisualRhythmTest(unittest.TestCase):
    def test_narration_crosses_three_shots_once_without_explicit_audio_ids(self):
        value = visual_fixture()
        original = copy.deepcopy(value)
        output = render(value)
        self.assertEqual(output.count('我不会走。'), 1)
        self.assertIn('镜头01–03之间保持声音连续，仅说一次', output)
        self.assertIn('男子（画外音）', output)
        self.assertNotIn('1s–5s', output)
        self.assertIn('- 0s–2s（2秒）', output)
        self.assertIn('- 2s–4s（2秒）', output)
        self.assertIn('- 4s–7s（3秒）', output)
        self.assertEqual(output.count(template.FIRST_FRAME), 1)
        self.assertEqual(output.count('  - 镜头运动：'), 3)
        self.assertIn('  - 镜头03：', output)
        self.assertNotIn('evt_line', output)
        self.assertNotIn(value['dp']['cuts'][0]['editorial_reason'], output)
        self.assertEqual(value, original)
        resolved = timing.resolve(value['brief'], value['acting'], value['dp'])
        self.assertEqual(resolved['format_mode'], 'controlled_multi_shot_sequence')
        self.assertEqual(resolved['prompt_plan']['units'][0]['shot_ids'], ['cut_01'])
        self.assertEqual(resolved['total_duration'], 7)

    def test_explicit_audio_id_is_deduplicated_with_automatic_narration(self):
        value = visual_fixture()
        value['dp']['cuts'][0]['continuous_audio_event_ids'] = ['evt_line']
        self.assertEqual(render(value).count('我不会走。'), 1)

    def test_offscreen_dialogue_keeps_exact_text_without_false_warning(self):
        value = visual_fixture(voiceover=False)
        with template.quality.soft_validation() as warnings:
            output = render(value)
        self.assertEqual(output.count('我不会走。'), 1)
        self.assertIn('男子（画外对白）', output)
        self.assertFalse(any('台词不同' in w['message'] for w in warnings))
        template.validate_output(output, ['我不会走。'])

    def test_invalid_optional_voiceover_does_not_hide_valid_dialogue(self):
        for voiceover in ('   ', 17, False):
            value = visual_fixture(voiceover=False)
            value['acting']['cuts'][0]['events'][1]['voiceover_text'] = voiceover
            with self.subTest(voiceover=voiceover):
                output = render(value)
                self.assertEqual(output.count('我不会走。'), 1)
                self.assertIn('男子（画外对白）', output)

    def test_audio_span_names_only_shots_overlapping_the_event(self):
        value = visual_fixture()
        value['acting']['cuts'][0]['events'][1]['start_seconds'] = 4
        value['dp']['cuts'][0]['performance_sync'][1]['start_seconds'] = 4
        output = render(value)
        self.assertIn('男子（画外音），在镜头03期间', output)

    def test_duplicate_audio_in_authored_visual_text_warns_without_rework(self):
        value = visual_fixture()
        value['dp']['cuts'][0]['visual_shots'][0]['performance'] += '画外音：“我不会走。”'
        with template.quality.soft_validation() as warnings:
            output = render(value)
        self.assertIn('我不会走。', output)
        warning = next(w for w in warnings if '重复朗读' in w['message'])
        self.assertFalse(warning['autoRework'])
        self.assertEqual(render(value), output)

    def test_old_single_shot_is_unchanged_and_missing_reason_never_blocks(self):
        value = fixture()
        with template.quality.soft_validation() as warnings:
            output = render(value)
        self.assertEqual(output.count('  - 镜头运动：'), 1)
        self.assertIn(value['acting']['cuts'][0]['performance'], output)
        self.assertTrue(any('一镜或多镜' in w['message'] for w in warnings))
        self.assertEqual(render(value), output)

    def test_a_long_single_shot_remains_a_valid_choice(self):
        value = fixture()
        value['dp']['cuts'][0].update(duration=16, editorial_reason='连续观察人物的犹豫和松手，不打断情绪变化。')
        value['dp']['total_duration'] = 16
        self.assertIn('- 0s–16s（16秒）', render(value))

    def test_subshot_durations_must_account_for_parent_time(self):
        for bad in (1, 1.5, True):
            value = visual_fixture()
            value['dp']['cuts'][0]['visual_shots'][0]['duration'] = bad
            with self.subTest(duration=bad), self.assertRaises(ValueError):
                render(value)

    def test_nonexistent_or_silent_audio_event_cannot_be_invented(self):
        for ids in (['unknown'], ['evt_breath'], ['evt_line', 'evt_line']):
            value = visual_fixture()
            value['dp']['cuts'][0]['continuous_audio_event_ids'] = ids
            with self.subTest(ids=ids), self.assertRaisesRegex(ValueError, '连续语音'):
                render(value)

    def test_audio_projection_requires_authored_visible_performance(self):
        value = fixture()
        value['dp']['cuts'][0]['continuous_audio_event_ids'] = ['evt_line']
        with self.assertRaisesRegex(ValueError, '重复朗读'):
            render(value)

    def test_mixed_coverage_retains_source_boundary_and_sound_numbers(self):
        value = visual_fixture()
        second_cut(value)
        second = value['dp']['cuts'][1]
        second.pop('visual_shots')
        second['editorial_reason'] = '保持无人道路的完整观察。'
        output = render(value, ['cut_01', 'cut_02'])
        self.assertIn('镜头04 / Shot 04', output)
        self.assertIn('- 7s–14s（7秒）', output)
        self.assertIn('  - 镜头04：', output)
        self.assertEqual(output.count(template.FIRST_FRAME), 1)
        self.assertEqual(output.count('我不会走。'), 1)


if __name__ == '__main__':
    unittest.main()
