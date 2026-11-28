"""Creative differences keep latest prose; structural failures still stop delivery."""
import copy
import unittest
from test_crew_template import fixture, second_cut, render
import crew_template
import crew_dp_timing


class FlexibleDeliveryTest(unittest.TestCase):
    def test_later_shot_can_describe_start_framing(self):
        value = fixture()
        second_cut(value)
        value['dp']['cuts'][1]['camera']['movement'] = '起幅为门把近景，镜头缓慢后退。'
        output = render(value, ['cut_01', 'cut_02'])
        self.assertIn('起幅为门把近景', output)
        self.assertEqual(output.count('@首帧图片'), 1)
        with self.assertRaisesRegex(ValueError, '首帧'):
            crew_template.validate_output(output.replace('起幅为门把近景', '@首帧图片'))

    def test_latest_dialogue_survives_with_warning_without_source_mutation(self):
        value = fixture()
        value['acting']['cuts'][0]['performance'] = '男子说：“我现在要走。”手指松开门把。'
        before = copy.deepcopy(value)
        with crew_template.quality.soft_validation() as warnings:
            output = render(value)
        self.assertIn('我现在要走。', output)
        self.assertTrue(any(w['code'] == 'creative_difference' for w in warnings))
        self.assertEqual(value, before)

    def test_explicit_target_and_actual_duration_are_independent(self):
        value = fixture()
        value['brief']['target_duration_seconds'] = 15
        value['dp']['cuts'][0]['duration'] = 45
        value['dp']['total_duration'] = 45
        with crew_template.quality.soft_validation() as warnings:
            output = render(value)
        self.assertIn('0s–45s（45秒）', output)
        self.assertTrue(any(w['code'] == 'duration_target_difference' for w in warnings))
        self.assertEqual(crew_template.quality.target_seconds(value['brief']), 15)
        self.assertEqual(crew_template.quality.target_seconds({}), 30)

    def test_soft_scope_does_not_hide_missing_column_or_bad_actual_sum(self):
        for field in ('column', 'sum'):
            value = fixture()
            if field == 'column':
                del value['dp']['cuts'][0]['camera']['optics']
            else:
                value['dp']['total_duration'] += 1
            with self.subTest(field=field), crew_template.quality.soft_validation(), self.assertRaises(ValueError):
                render(value)

    def test_quality_scope_is_shared_across_dynamic_modules(self):
        self.assertIs(crew_template.quality, crew_dp_timing.crew_template.quality)
        with crew_template.quality.soft_validation() as warnings:
            crew_dp_timing.crew_template.quality.creative_difference('跨模块差异')
        self.assertEqual(warnings[0]['message'], '跨模块差异')


if __name__ == '__main__':
    unittest.main()
