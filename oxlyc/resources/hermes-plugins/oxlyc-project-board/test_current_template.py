"""Current-only production contract: grouping, role boundaries and real program save."""
import copy
import json
from pathlib import Path
import unittest

import crew_dp_timing as timing
import crew_template as template
from test_crew_template import fixture


def sequence_fixture():
    value = fixture()
    for name, key in [('brief', 'cut_plan'), ('acting', 'cuts'), ('dp', 'cuts')]:
        first = value[name][key][0]
        value[name][key] = [copy.deepcopy(first) for _ in range(3)]
        for index, cut in enumerate(value[name][key], 1):
            cut['cut_id'] = f'cut_{index:02d}'
    for name in ('brief', 'acting', 'dp'):
        value[name]['format_mode'] = 'controlled_multi_shot_sequence'
    value['brief'].update(script_title='门口交锋', first_actor='男子')
    value['brief']['cut_plan'][1].update(dramatic_intent='来人要求他开门', acting_focus='压低声音提出要求', physical_anchor='来人在门外，左手扶门框', audible_speaker='来人')
    value['brief']['cut_plan'][2].update(dramatic_intent='男子用关门作出回应', acting_focus='合上木门', physical_anchor='男子站在门内，右手抬向门边', audible_speaker='')
    value['brief']['performance_blocks'] = [
        {'block_id': 'line_01', 'cut_id': 'cut_01', 'kind': 'dialogue', 'participants': ['男子'], 'audible_speaker': '男子', 'text': '我不会走。'},
        {'block_id': 'line_02', 'cut_id': 'cut_02', 'kind': 'dialogue', 'participants': ['来人'], 'audible_speaker': '来人', 'text': '那就把门打开。'},
    ]
    context = value['brief']['prompt_template']['contexts'][0]
    context['cut_ids'] = ['cut_01', 'cut_02', 'cut_03']
    context['scene_summary'] = '男子在门内拒绝离开，来人要求开门；男子收回目光，合上木门。'
    context['references'].append({'category': 'character', 'tag': '', 'description': '来人穿灰色外套，站在门外，左手扶着门框。'})
    for cut in value['acting']['cuts']:
        cut['duration'] = 5
    actor = value['acting']['cuts'][1]
    actor.update(performance='来人抿紧嘴唇，左手扶住门框，盯着男子，压低声音说：“那就把门打开。”说完手指收紧。', continuity_in='来人站在门外，左手靠近门框', continuity_out='左手抓住门框，目光停在男子脸上')
    for event in actor['events']:
        event.update(subject='来人', trigger='听到男子答话', action='左手扶住门框，手指收紧', continuity_in='左手靠近门框', continuity_out='手指抓住门框')
        if event.get('dialogue'):
            event.update(speaker='来人', dialogue='那就把门打开。', delivery='压低音量，句尾加重')
    actor = value['acting']['cuts'][2]
    actor.update(performance='男子嘴角绷紧，垂眼看向门边，抬起右手合上木门；门合拢后，手掌停在门板上。', continuity_in='右手垂在身侧，目光看向门外', continuity_out='木门关闭，右手停在门板上')
    actor['events'] = [dict(actor['events'][0], action='右手抬起合上木门', continuity_out='木门关闭，右手贴门板', visibility='must_show')]
    value['acting']['total_duration'] = 15
    durations = [7, 8, 6]
    for cut, duration in zip(value['dp']['cuts'], durations):
        cut['duration'] = duration
    value['dp']['total_duration'] = 21
    camera = value['dp']['cuts'][1]
    camera['camera'].update(framing='来人中近景，位于画面右侧。', angle='从门内越过男子肩部看向门外。', optics='85mm人像镜头，浅景深。', focus='焦点锁在中景来人的双眼，前景男子肩部与后景道路虚化。', movement='来人说话时缓慢前推，手指收紧时停止推进。', end_framing='来人面部近景，门框留在画面左边缘。')
    camera['layers'] = {'foreground': '男子肩部占左下角，门框立在左边缘。', 'midground': '来人站在门外，左手抓住门框。', 'background': '道路向右后方延伸，远处有一盏路灯。'}
    camera['sound'] = '来人压低声音答话，手指挤压木门框时发出轻微摩擦声。'
    camera['lighting'] = '门廊实用灯作为硬侧光照亮来人半边脸，室内负补光加深暗侧，形成低调照明。'
    camera['lighting_effects'] = '门廊硬侧光照亮粗糙门框，人物轮廓光稳定保持。'
    camera = value['dp']['cuts'][2]
    camera['performance_sync'] = camera['performance_sync'][:1]
    camera['performance_sync'][0].update(trigger='男子抬手关门', framing_and_visibility='男子抬手及门合拢均在画面中可见', focus='从男子侧脸转到门板上的手', movement='随木门合拢向右微摇')
    camera['camera'].update(framing='男子侧面中景，木门位于画面右侧。', angle='机位在门内靠铰链一侧。', optics='50mm标准镜头，中等景深。', focus='起初男子侧脸清晰；手掌贴上门板时，从侧脸转焦至右手，男子面部随之虚化。', movement='随木门合拢向画面右侧微摇，门停止时结束摇摄。', end_framing='门板上的右手近景，男子虚化侧脸留在左后方。')
    camera['layers'] = {'foreground': '木门内缘从画面右侧进入。', 'midground': '男子与抬起的右手。', 'background': '室内暗墙，门合拢时门外道路逐渐被遮住。'}
    camera['sound'] = '木门合拢的低沉撞击声；手掌贴上门板时一声轻响。'
    camera['lighting_effects'] = '木门合拢逐渐挡住门外侧光，男子面部暗下，门板上的手保留室内实用灯的斜侧光。'
    for actor, camera in zip(value['acting']['cuts'], value['dp']['cuts']):
        for event in actor['events']:
            event['event_id'] = actor['cut_id'] + ':' + event['event_id']
        for sync in camera['performance_sync']:
            sync['event_id'] = camera['cut_id'] + ':' + sync['event_id']
    value['dp']['prompt_plan']['units'] = [{'shot_ids': context['cut_ids'], 'context_id': 'door', 'format_mode': 'controlled_multi_shot_sequence'}]
    return value


class CurrentTemplateTest(unittest.TestCase):
    def test_three_shots_21_seconds_are_one_unit_with_exact_dialogue(self):
        value = sequence_fixture(); before = copy.deepcopy(value)
        output = timing.render(value['brief'], value['acting'], value['dp'], ['cut_01', 'cut_02', 'cut_03'])
        self.assertIn('0s–7s（7秒）', output)
        self.assertIn('7s–15s（8秒）', output)
        self.assertIn('15s–21s（6秒）', output)
        self.assertEqual(output.count(template.FIRST_FRAME), 1)
        self.assertEqual(output.count('  - 镜头运动：'), 3)
        self.assertNotIn(template.HANDHELD, output)
        self.assertEqual(output.count('人物动作与表演 /'), 3)
        for line in ['我不会走。', '那就把门打开。']:
            self.assertEqual(output.count(line), 1)
        self.assertIn('从侧脸转焦至右手', output)
        self.assertEqual(value, before)

    def test_same_context_split_without_reason_is_advisory_in_delivery_scope(self):
        value = sequence_fixture()
        value['dp']['prompt_plan']['units'] = [{'shot_ids': [f'cut_{i:02d}'], 'context_id': 'door', 'format_mode': 'single_continuous_take'} for i in range(1,4)]
        with template.quality.soft_validation() as warnings:
            resolved = timing.resolve(value['brief'], value['acting'], value['dp'])
        self.assertEqual(len(resolved['prompt_plan']['units']), 3)
        self.assertTrue(any('未说明原因' in warning['message'] for warning in warnings))
        for unit in value['dp']['prompt_plan']['units'][1:]:
            unit['split_reason'] = '本轮分别制作人物资产的独立表演测试，使用不同首帧。'
        timing.resolve(value['brief'], value['acting'], value['dp'])

    def test_legacy_template_and_string_layers_are_rejected(self):
        value = fixture(); value['brief']['prompt_template']['schema'] = 'video-prompt-template/v1'
        with self.assertRaisesRegex(ValueError, 'video-prompt-template/v2'):
            timing.resolve(value['brief'], value['acting'], value['dp'])
        value = fixture(); value['dp']['cuts'][0]['layers'] = '前景门框，中景男子，后景道路'
        with self.assertRaisesRegex(ValueError, '分别填写'):
            timing.resolve(value['brief'], value['acting'], value['dp'])

    def test_no_fake_assets_or_missing_performance_defaults(self):
        value = fixture(); value['brief']['missing_assets'] = ['@男子']
        with self.assertRaisesRegex(ValueError, '待制作'):
            timing.resolve(value['brief'], value['acting'], value['dp'])
        value = fixture(); del value['acting']['cuts'][0]['performance']
        with self.assertRaisesRegex(ValueError, 'performance'):
            timing.resolve(value['brief'], value['acting'], value['dp'])


if __name__ == '__main__':
    unittest.main()
