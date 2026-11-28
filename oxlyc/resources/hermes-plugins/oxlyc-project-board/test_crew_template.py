"""Verify role ownership, independent units and real program rendering."""
import copy
import json
import re
import subprocess
import sys
from pathlib import Path
import unittest

import crew_dp_timing as timing
import crew_template as template
import crew_input

HERE = Path(__file__).parent


def fixture():
    return json.loads((HERE / 'test_dp_timing_fixture.json').read_text(encoding='utf-8'))


def second_cut(value):
    value['brief']['format_mode'] = value['acting']['format_mode'] = value['dp']['format_mode'] = 'controlled_multi_shot_sequence'
    for name, key in [('brief', 'cut_plan'), ('acting', 'cuts'), ('dp', 'cuts')]:
        cut = copy.deepcopy(value[name][key][0])
        cut['cut_id'] = 'cut_02'
        if name == 'acting':
            cut['events'] = []
            cut['performance'] = '无人道路空镜，木门边缘轻晃。'
            cut['duration'] = 1
            cut['not_applicable_reason'] = '无人道路空镜，木门边缘轻晃。'
        if name == 'dp':
            cut['performance_sync'] = []
        value[name][key].append(cut)
    value['acting']['total_duration'] += 1
    value['dp']['total_duration'] += 7
    value['brief']['prompt_template']['contexts'][0]['cut_ids'].append('cut_02')
    value['dp']['prompt_plan']['units'] = [{'shot_ids': ['cut_01', 'cut_02'], 'context_id': 'door', 'format_mode': 'controlled_multi_shot_sequence'}]


def render(value, ids=None):
    # Deliberately corrupting the old natural-language cleaner must have no effect.
    return timing.render(value['brief'], value['acting'], value['dp'], ids or ['cut_01'], lambda _: 'OLD CLEANER MUST NOT RUN')


class CrewTemplateTest(unittest.TestCase):
    def test_camera_mode_is_preserved_and_saved_handheld_headers_remain_readable(self):
        value = fixture()
        second_cut(value)
        motions = ['轻微手持呼吸感，缓推后停止位移。',
                   '道具绑定视点，物件相对画框稳定，随既定轨迹移动，不叠加自由漂移。']
        for camera, motion in zip(value['dp']['cuts'], motions):
            camera['camera']['movement'] = motion
        original = copy.deepcopy(value)
        output = render(value, ['cut_01', 'cut_02'])
        for motion in motions:
            self.assertIn(motion, output)
        self.assertNotIn(template.HANDHELD, output)
        self.assertNotIn(template.LEGACY_HANDHELD, output)
        template.validate_output(output)
        for suffix in (template.HANDHELD, template.LEGACY_HANDHELD):
            saved = re.sub(r'(^- \d+s–\d+s（\d+秒）)$', lambda m: m[1] + suffix, output, flags=re.M)
            template.validate_output(saved)
        with self.assertRaisesRegex(ValueError, '镜头运动'):
            template.validate_output(output.replace(motions[1], ''))
        with self.assertRaisesRegex(ValueError, '时间范围'):
            template.validate_output(output.replace('0s–7s（7秒）', '0s–7s（7秒）固定机位。'))
        self.assertEqual(value, original)

    def test_old_dp_global_columns_are_rejected_instead_of_overriding_director(self):
        value = fixture()
        value['dp']['prompt_plan']['units'][0]['logline'] = '摄影错误概述'
        with self.assertRaisesRegex(ValueError, '全局栏目由导演负责'):
            render(value)

    def test_roles_render_once_without_mutating_sources(self):
        value = fixture(); original = copy.deepcopy(value)
        output = render(value)
        self.assertEqual(output.count(value['acting']['cuts'][0]['performance']), 1)
        self.assertEqual(output.count('人物动作与表演 /'), 1)
        self.assertNotIn('镜头配合', output)
        self.assertNotIn('evt_line', output)
        self.assertEqual(output.count('我不会走。'), 1)
        self.assertEqual(value, original)

    def test_two_shots_have_only_one_start_frame_and_cumulative_time(self):
        value = fixture()
        second_cut(value)
        output = render(value, ['cut_01', 'cut_02'])
        self.assertIn('- 7s–14s（7秒）', output)
        self.assertEqual(output.count('  - 镜头运动：'), 2)
        self.assertNotIn(template.HANDHELD, output)
        self.assertEqual(output.count(template.FIRST_FRAME), 1)
        self.assertNotIn('起幅', output.split('镜头02 / Shot 02')[1])
        self.assertIn('无人道路空镜', output)
        self.assertIn('  - 镜头02：', output)

    def test_each_independent_unit_restarts_time_and_first_frame(self):
        value = fixture()
        second_cut(value)
        context = copy.deepcopy(value['brief']['prompt_template']['contexts'][0])
        context.update(context_id='road', cut_ids=['cut_02'], scene_summary='门外道路空无一人，木门随风轻晃。')
        context['references'] = [{'category': 'scene', 'tag': '@空旷道路', 'description': '傍晚屋外空旷道路。'}]
        value['brief']['prompt_template']['contexts'][0]['cut_ids'] = ['cut_01']
        value['brief']['prompt_template']['contexts'].append(context)
        value['dp']['prompt_plan']['units'] = [
            {'shot_ids': ['cut_01'], 'context_id': 'door', 'format_mode': 'single_continuous_take'},
            {'shot_ids': ['cut_02'], 'context_id': 'road', 'format_mode': 'single_continuous_take'},
        ]
        for ids in [['cut_01'], ['cut_02']]:
            output = render(value, ids)
            self.assertEqual(output.count(template.FIRST_FRAME), 1)
            self.assertIn('- 0s–7s（7秒）', output)
        self.assertIn('@空旷道路', render(value, ['cut_02']))
        self.assertNotIn('@男子', render(value, ['cut_02']))
        value['dp']['prompt_plan']['units'] = [{'shot_ids': ['cut_01', 'cut_02'], 'context_id': 'door', 'format_mode': 'controlled_multi_shot_sequence'}]
        with self.assertRaisesRegex(ValueError, '不能跨越'):
            render(value, ['cut_01', 'cut_02'])

    def test_missing_creative_columns_are_not_defaulted(self):
        for key in ['air_weather', 'scene_elements', 'foreground_layers']:
            with self.subTest(key=key):
                value = fixture()
                del value['brief']['prompt_template']['contexts'][0]['environment'][key]
                with self.assertRaisesRegex(ValueError, key):
                    render(value)
        for key in ['optics', 'end_framing']:
            with self.subTest(key=key):
                value = fixture()
                del value['dp']['cuts'][0]['camera'][key]
                with self.assertRaisesRegex(ValueError, key):
                    render(value)
        value = fixture()
        value['brief']['prompt_template']['contexts'][0]['references'].pop(0)
        with self.assertRaisesRegex(ValueError, '场景'):
            render(value)

    def test_empty_shot_still_keeps_scene_and_explicit_no_performance(self):
        value = fixture()
        value['brief']['performance_blocks'] = []
        context = value['brief']['prompt_template']['contexts'][0]
        context['references'] = context['references'][:1]
        context['environment']['air_weather'] = '无'
        value['acting']['cuts'][0].update(events=[], performance='无人场景，木门随风轻晃。', not_applicable_reason='无人场景，木门随风轻晃。')
        value['dp']['cuts'][0]['performance_sync'] = []
        output = render(value)
        self.assertIn('@门口场景', output)
        self.assertIn('无人场景', output)
        self.assertIn('空气与天气效果：无', output)
        self.assertNotIn('@男子', output)

    def test_exact_dialogue_with_numbers_negations_and_crew_words_survives(self):
        value = fixture()
        dialogue = '摄影指导，等3秒，不要走。上一镜结束了。'
        value['brief']['performance_blocks'][0]['text'] = dialogue
        value['acting']['cuts'][0]['events'][1]['dialogue'] = dialogue
        value['acting']['cuts'][0]['performance'] = '男子低声说：\u201c' + dialogue + '\u201d说完松开门把。'
        for left, right in [('“', '”'), ('‘', '’'), ('「', '」'), ('『', '』'), ('"', '"')]:
            with self.subTest(quotes=left + right):
                value['dp']['cuts'][0]['sound'] = '他说完' + left + dialogue + right + '后，门把响起一声轻响。'
                output = render(value)
                self.assertIn(dialogue, output)
                self.assertIn(template.NO_MUSIC, output)
                self.assertIn('50mm', output)

    def test_fixed_sound_policy_preserves_cues_and_accepts_saved_legacy_policy(self):
        value = fixture()
        value['dp']['cuts'][0]['sound'] = '门把转动时发出金属轻响，落一次短促低频重音后迅速衰减。'
        output = render(value)
        self.assertEqual(output.count(template.NO_MUSIC), 1)
        self.assertIn(value['dp']['cuts'][0]['sound'], output)
        template.validate_output(output)
        template.validate_output(output.replace(template.NO_MUSIC, template.LEGACY_NO_MUSIC))

    def test_workflow_instruction_rejected_but_story_director_allowed(self):
        value = fixture()
        value['brief']['prompt_template']['contexts'][0]['scene_summary'] = '导演走进舞台，关上木门。'
        self.assertIn('导演走进舞台', render(value))
        value['dp']['cuts'][0]['camera']['movement'] = '摄影指导在导演的基准下承接上一镜。'
        with self.assertRaisesRegex(ValueError, '岗位关系'):
            render(value)

    def test_new_input_is_stamped_once_without_changing_historical_reads(self):
        body = 'stage: root_orchestration\ntask_kind: video_prompt'
        stamped = crew_input.stamp_input(HERE, None, body, {})
        self.assertIn('prompt_template_schema: ' + template.SCHEMA, stamped)
        self.assertEqual(crew_input.stamp_input(HERE, None, stamped, {}), stamped)
        department = 'stage: department_handoff\ntask_kind: video_prompt'
        self.assertEqual(crew_input.stamp_input(HERE, None, department, {}), department)
        with self.assertRaisesRegex(ValueError, '新制作须使用'):
            crew_input.stamp_input(HERE, None, body + '\nprompt_template_schema: old', {})

    def test_invalid_timing_range_is_rejected_in_saved_body(self):
        output = render(fixture())
        with self.assertRaisesRegex(ValueError, '与标注时长一致'):
            template.validate_output(output.replace('0s–7s（7秒）', '1s–7s（7秒）'))

    def test_plugin_import_does_not_depend_on_project_working_directory(self):
        code = '\n'.join([
            'import importlib.util,sys',
            'spec=importlib.util.spec_from_file_location("isolated_board_plugin",sys.argv[1])',
            'module=importlib.util.module_from_spec(spec)',
            'spec.loader.exec_module(module)',
            'assert module.final_units.program_assembly.dp_timing.crew_template.SCHEMA=="video-prompt-template/v2"',
        ])
        result = subprocess.run([sys.executable, '-c', code, str(HERE / '__init__.py')], cwd=HERE.parents[2], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)


if __name__ == '__main__':
    unittest.main()
