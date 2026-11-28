"""DP-owned schedules and concise rendering. No defaults and no model calls."""
from copy import deepcopy
import importlib.util
from pathlib import Path
import re

_template_spec = importlib.util.spec_from_file_location('oxlyc_crew_template', Path(__file__).with_name('crew_template.py'))
crew_template = importlib.util.module_from_spec(_template_spec)
_template_spec.loader.exec_module(crew_template)

POLICY = 'dp-final-timing/v1'


def owns_timing(brief):
    return brief.get('timing_owner') == POLICY


def required_text(row, key):
    value = row.get(key) if isinstance(row, dict) else None
    if not isinstance(value, str) or not value.strip():
        raise ValueError('缺少交接正文：' + key)
    return value.strip()


def validate_director(brief):
    if not owns_timing(brief):
        raise ValueError('当前制作由摄影决定最终时长，禁止旧时长流程')
    crew_template.validate_director(brief)
    cuts = brief.get('cut_plan')
    if not isinstance(cuts, list) or not cuts or any(not isinstance(c, dict) for c in cuts):
        raise ValueError('导演须提交有序分镜')
    ids = [required_text(c, 'cut_id') for c in cuts]
    if len(set(ids)) != len(ids):
        raise ValueError('分镜标识重复')
    if brief.get('total_duration') not in (None, '', 0) or 'prompt_plan' in brief or any('duration' in c for c in cuts):
        crew_template.quality.creative_difference('导演含历史时长或生成分组；组装采用摄影最终交付', 'creative_style')
    for cut in cuts:
        for key in ('dramatic_intent', 'acting_focus', 'physical_anchor'):
            required_text(cut, key)
    blocks = brief.get('performance_blocks')
    if not isinstance(blocks, list):
        raise ValueError('导演须交接原台词，无台词时使用空数组')
    for block in blocks:
        if block.get('cut_id') not in ids:
            raise ValueError('导演台词引用不存在的分镜标识')
        if 'start_seconds' in block or 'end_seconds' in block:
            crew_template.quality.creative_difference('导演含台词估时；最终时间线采用摄影交付', 'creative_style')
        if block.get('kind') == 'dialogue':
            required_text(block, 'text')
            required_text(block, 'audible_speaker')
    return cuts, {}, []


def integer(value, positive=False):
    if isinstance(value, bool) or not isinstance(value, int) or value < (1 if positive else 0):
        raise ValueError('内部时长和时间窗必须为整数秒，未进行舍入')
    return value


def visual_shot_count(cut):
    return len(cut['visual_shots']) if 'visual_shots' in cut else 1


def validate_visual_shots(cut, events):
    """Keep narrative/event identity while allowing DP-owned visual coverage."""
    if not isinstance(cut.get('editorial_reason'), str) or not cut['editorial_reason'].strip():
        # This reflection is advisory even for callers outside delivery-first.
        with crew_template.quality.soft_validation():
            crew_template.quality.creative_difference(
                '摄影未说明本段选择一镜或多镜的节奏依据；保留交付并提醒思考', 'creative_style')
    if 'visual_shots' in cut:
        shots = cut['visual_shots']
        if not isinstance(shots, list) or not shots or any(not isinstance(s, dict) for s in shots):
            raise ValueError('visual_shots 须为非空摄影子镜数组')
        if sum(integer(s.get('duration'), True) for s in shots) != cut['duration']:
            raise ValueError('摄影子镜时长之和须等于本段最终时长')
        for shot in shots:
            if 'visual_shots' in shot:
                raise ValueError('摄影子镜不能递归拆分')
            crew_template.validate_camera(shot)
            for key in ('performance', 'continuity_in', 'continuity_out'):
                required_text(shot, key)
    if 'continuous_audio_event_ids' in cut:
        ids = cut['continuous_audio_event_ids']
        if not isinstance(ids, list) or any(not isinstance(eid, str) or not eid.strip() for eid in ids) or len(set(ids)) != len(ids):
            raise ValueError('连续语音须引用唯一真实表演事件标识')
        if ids and 'visual_shots' not in cut:
            raise ValueError('连续语音须配合 visual_shots 的可见表演片段，避免重复朗读')
        for eid in ids:
            event = next((e for e in events if e['event_id'] == eid), None)
            if event is None or not any(isinstance(event.get(key), str) and event[key].strip() for key in ('voiceover_text', 'dialogue')):
                raise ValueError('连续语音须引用本段真实且有原文的表演事件')


def validate_handoff(brief, handoff, role, acting=None):
    validate_director(brief)
    expected = {'schema': 'performance-handoff/v2' if role == 'gaffer' else 'cinematography-handoff/v2',
                'role': role, 'brief_id': brief['brief_id'], 'root_task_id': brief['brief_id'],
                'brief_hash': brief['brief_hash'], 'task_kind': 'video_prompt',
                'format_mode': brief['format_mode'], 'status': 'complete'}
    if any(handoff.get(k) != v for k, v in expected.items()):
        raise ValueError('交接身份或完成状态不一致')
    if handoff.get('director_decisions_needed') != []:
        crew_template.quality.creative_difference('交付包含待讨论的导演决策，保留最新内容并提醒')
    cuts = handoff.get('cuts')
    if not isinstance(cuts, list) or any(not isinstance(c, dict) for c in cuts) or [c.get('cut_id') for c in cuts] != [c['cut_id'] for c in brief['cut_plan']]:
        raise ValueError('交接没有按顺序完整覆盖导演分镜')
    total = sum(integer(c.get('duration'), True) for c in cuts)
    if integer(handoff.get('total_duration'), True) != total:
        raise ValueError('本岗总时长须等于镜头实际时长之和')
    seen = set()
    for cut in cuts:
        required_text(cut, 'continuity_in')
        required_text(cut, 'continuity_out')
        if role == 'gaffer':
            crew_template.validate_performance(cut)
            events = cut.get('events')
            if not isinstance(events, list):
                raise ValueError('表演事件须为数组')
            if not events:
                required_text(cut, 'not_applicable_reason')
            previous = -1
            for event in events:
                eid = required_text(event, 'event_id')
                if eid in seen:
                    raise ValueError('表演事件标识重复')
                seen.add(eid)
                for key in ('subject', 'trigger', 'action', 'continuity_in', 'continuity_out'):
                    required_text(event, key)
                a, b = integer(event.get('start_seconds')), integer(event.get('end_seconds'), True)
                if a < previous or b <= a or b > cut['duration']:
                    raise ValueError('表演估时超出本岗镜头估时或顺序错误')
                previous = a
                if event.get('visibility') not in ('must_show', 'optional', 'withhold'):
                    raise ValueError('事件可见性不合法')
                if event.get('dialogue'):
                    for key in ('speaker', 'dialogue', 'delivery'):
                        required_text(event, key)
        else:
            camera = cut.get('camera') or {}
            for key in ('framing', 'angle', 'focus', 'movement'):
                required_text(camera, key)
            for key in ('lighting', 'sound'):
                required_text(cut, key)
            crew_template.validate_camera(cut)
            syncs = cut.get('performance_sync')
            if not isinstance(syncs, list):
                raise ValueError('摄影须逐事件提交响应')
            events = next((c['events'] for c in (acting or {}).get('cuts', []) if c['cut_id'] == cut['cut_id']), [])
            validate_visual_shots(cut, events)
            if acting is not None and sorted(s.get('event_id') for s in syncs) != sorted(e['event_id'] for e in events):
                raise ValueError('摄影事件标识与实际表演依赖不一致')
            for sync in syncs:
                for key in ('framing_and_visibility', 'focus', 'movement', 'trigger'):
                    required_text(sync, key)
                a, b = integer(sync.get('start_seconds')), integer(sync.get('end_seconds'), True)
                if b <= a or b > cut['duration']:
                    raise ValueError('摄影事件时间窗超出最终镜头')
                event = next((e for e in events if e['event_id'] == sync.get('event_id')), None)
                coverage = sync.get('coverage_status')
                if coverage not in ('covered', 'partial', 'not_covered', 'withheld'):
                    raise ValueError('摄影覆盖状态不合法')
                if event:
                    if b - a < event['end_seconds'] - event['start_seconds']:
                        crew_template.quality.creative_difference('摄影最终时间窗短于表演估时，保留摄影最新时间线并提醒')
                    if event['visibility'] == 'must_show' and coverage != 'covered' or event['visibility'] == 'withhold' and coverage != 'withheld':
                        crew_template.quality.creative_difference('摄影可见性与表演方案不同，保留最新摄影交付并提醒')
    if role == 'gaffer':
        expected_lines = [(b['cut_id'], b['audible_speaker'], b['text'].strip()) for b in brief['performance_blocks'] if b.get('kind') == 'dialogue']
        actual_lines = [(c['cut_id'], e.get('speaker'), e['dialogue'].strip()) for c in cuts for e in c['events'] if e.get('dialogue')]
        if actual_lines != expected_lines:
            crew_template.quality.creative_difference('最新表演台词、顺序或说话人与导演方案不同，保留最新表演交付并提醒')
    if role == 'cinematographer':
        if acting is not None and handoff.get('performance_source_task_id') != acting.get('task_id'):
            raise ValueError('摄影读取的表演任务不是实际依赖')
        units = (handoff.get('prompt_plan') or {}).get('units')
        if not isinstance(units, list) or not units or [sid for u in units for sid in u.get('shot_ids', [])] != [c['cut_id'] for c in cuts]:
            raise ValueError('摄影分组须按顺序完整覆盖镜头一次')
        durations = {c['cut_id']: c['duration'] for c in cuts}
        for unit in units:
            actual_duration = sum(durations[sid] for sid in unit['shot_ids'])
            crew_template.quality.duration_notice(actual_duration, crew_template.quality.target_seconds(brief))
            count = sum(visual_shot_count(c) for c in cuts if c['cut_id'] in unit['shot_ids'])
            expected_mode = 'single_continuous_take' if count == 1 else 'controlled_multi_shot_sequence'
            if unit.get('format_mode') != expected_mode:
                crew_template.quality.creative_difference('最终形式标记与镜头数量不一致，保留实际分组并提醒', 'creative_style')
            crew_template.context_for_unit(brief, unit)
        for previous, current in zip(units, units[1:]):
            combined = sum(durations[sid] for sid in previous['shot_ids'] + current['shot_ids'])
            if previous['context_id'] == current['context_id'] and not str(current.get('split_reason', '')).strip():
                crew_template.quality.creative_difference('同一语境拆为相邻生成单元且未说明原因，保留摄影分组并提醒', 'creative_style')



def resolve(brief, acting, dp):
    validate_handoff(brief, acting, 'gaffer')
    validate_handoff(brief, dp, 'cinematographer', acting)
    result = deepcopy(brief)
    result['total_duration'] = dp['total_duration']
    result['cut_plan'] = []
    for cut, camera, performance in zip(brief['cut_plan'], dp['cuts'], acting['cuts']):
        speakers = list(dict.fromkeys(e['speaker'] for e in performance['events'] if e.get('dialogue')))
        result['cut_plan'].append({**cut, 'duration': camera['duration'], 'audible_speaker': speakers[0] if speakers else '', 'audible_speakers': speakers})
    result['prompt_plan'] = deepcopy(dp['prompt_plan'])
    count = sum(visual_shot_count(c) for c in dp['cuts'])
    result['format_mode'] = 'single_continuous_take' if count == 1 else 'controlled_multi_shot_sequence'
    for unit in result['prompt_plan']['units']:
        count = sum(visual_shot_count(c) for c in dp['cuts'] if c['cut_id'] in unit['shot_ids'])
        unit['format_mode'] = 'single_continuous_take' if count == 1 else 'controlled_multi_shot_sequence'
    return result


def render(brief, acting, dp, shot_ids, natural_prose=None):
    resolve(brief, acting, dp)
    return crew_template.render(brief, acting, dp, shot_ids)
