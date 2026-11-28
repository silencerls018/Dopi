"""Flat typed calls through real Hermes and full delivery gate, without an LLM."""
from contextlib import closing
import json
import os


def prepare_case(case):
    root = next(t for t in case['tasks'] if t['id'] == 't_root')
    plan = json.loads(root['result'])
    plan['brief'].update(script_title='夜航', first_actor='林夏')
    root['result'] = json.dumps(plan, ensure_ascii=False)
    start = '机位胸高平视，从轨道起点朝人物；人物在画面右侧中景，双眼看轨道；道具车票握在手中；光线从左后方照入；表演压住离开的冲动；声音是雨声。'
    end = '机位胸高平视，缓推停住朝向人物；人物在画面右侧中景，双眼看月台钟；道具车票握紧；光线从左后方照入；表演控制呼吸并站稳；声音是雨声。'
    task = next(t for t in case['tasks'] if t['id'] == 't_final')
    value = json.loads(task['result'])
    value['generation_plan'] = {'schema': 'performance-unit-plan/v1', 'variants': {}}
    for variant in ('15s', '30s'):
        assert len(value['variants'][variant]) == 1
        unit = value['variants'][variant][0]
        unit.pop('audible_speaker', None)
        unit.update(audible_speakers=[], start_frame={'shot_id': 'CUT_1', 'state': start},
                    end_frame={'shot_id': 'CUT_2', 'state': end}, end_reason='握紧车票后的决定停顿完整收束，不切断表演。')
        unit['prompt'] = unit['prompt'].replace('首帧人物已在右侧三分线，面向轨道。', start).replace(
            '0:00—0:10，人物停步、观察并握紧车票。', '0:00—0:04，人物停步并看向轨道。\n0:04—0:10，目光转向月台钟，握紧车票；摄影机连续缓推，不切镜。') + '\n' + end
        value['generation_plan']['variants'][variant] = {'selection_reason': '完整十秒的观察与握票表演在一条内收束，不增加停顿。'}
    task['result'] = json.dumps(value, ensure_ascii=False)


def check_typed_final(board, fixture, mode, strict=False):
    from hermes_cli import kanban_db as kb
    from hermes_cli.kanban_db_connect import connect
    from check_tool_surface_compat import NativeModelHarness
    from check_tool_envelope_compat import BrokenEnvelopeHarness
    from tools import tool_search
    import model_tools
    from unittest.mock import patch
    task = next(t for t in fixture['tasks'] if t['id'] == 't_final')
    value = json.loads(task['result'])
    with closing(connect(board=board)) as conn:
        with conn:
            conn.execute("UPDATE tasks SET status='ready',result=NULL WHERE id='t_final'")
        claimed = kb.claim_task(conn, 't_final')
    os.environ.update(HERMES_KANBAN_TASK='t_final', HERMES_KANBAN_BOARD=board, HERMES_KANBAN_RUN_ID=str(claimed.current_run_id))
    cfg = tool_search.ToolSearchConfig.from_raw({'enabled': mode})
    try:
        with patch.object(tool_search, 'load_config', return_value=cfg), patch.object(tool_search, 'load_config_readonly', return_value=cfg):
            model_tools._clear_tool_defs_cache()
            harness = (BrokenEnvelopeHarness if mode == 'on' else NativeModelHarness)('typed-final-' + mode)
            assert ('kanban_save_prompt_unit' in harness.agent.valid_tool_names) == (mode == 'off')
            shown = json.loads(harness.call('kanban_show', {'task_id': 't_final'}))
            assert shown['draft_progress']['tool'] == 'kanban_save_prompt_unit', shown
            version = ''
            calls = []
            for variant in ('15s', '30s'):
                unit = value['variants'][variant][0]
                # Current delivery-first needs prose, not duplicate planning tables.
                args = {'draft_version': version, 'variant': variant, 'shot_ids': unit['shot_ids']}
                if strict:
                    args.update(start_state=unit['start_frame']['state'], end_state=unit['end_frame']['state'],
                                end_reason=unit['end_reason'], grouping_reason=value['generation_plan']['variants'][variant]['selection_reason'])
                if variant == '15s':
                    args['prompt'] = unit['prompt']
                else:
                    args['reuse_prompt_from'] = first['saved_unit']['unit_id']
                saved = json.loads(harness.call('kanban_save_prompt_unit', args))
                assert saved.get('ok') and saved.get('provisional'), saved
                if variant == '15s':
                    first = saved
                version = saved['version']
                calls.append(args)
                retry = json.loads(harness.call('kanban_save_prompt_unit', args))
                assert retry['ok'] and retry['already_saved'] and retry['version'] == version, retry
            # Partial quality failure is saved, then rejected by real completion.
            prefix, rest = value['variants']['15s'][0]['prompt'].split('首帧与场面调度 / FIRST FRAME AND SPATIAL BLOCKING\n', 1)
            _, suffix = rest.split('\n\n镜头形式 / FORMAT MODE', 1)
            bad_prompt = prefix + '首帧与场面调度 / FIRST FRAME AND SPATIAL BLOCKING\n待补充\n\n镜头形式 / FORMAT MODE' + suffix
            bad = json.loads(harness.call('kanban_save_prompt_unit', {**calls[0], 'draft_version': version, 'prompt': bad_prompt}))
            assert bad['ok'], bad
            rejected = harness.call('kanban_complete', {'task_id': 't_final', 'result': bad['complete_result']})
            assert not json.loads(rejected).get('ok') and ('video_boundary_start_prompt' if strict else 'video_prompt_missing_content') in rejected, rejected
            with closing(connect(board=board)) as conn:
                assert kb.get_task(conn, 't_final').status == 'running'
                assert conn.execute('SELECT COUNT(*) FROM tasks').fetchone()[0] == len(fixture['tasks'])
            catalog = json.loads(harness.call('kanban_read_result', {'task_id': 't_final', 'draft': True}))
            fixed = json.loads(harness.call('kanban_save_prompt_unit', {**calls[0], 'draft_version': catalog['version']}))
            assert fixed['ok'], fixed
            completed = harness.call('kanban_complete', {'task_id': 't_final', 'result': fixed['complete_result']})
            assert json.loads(completed).get('ok'), completed
            with closing(connect(board=board)) as conn:
                actual = kb.get_task(conn, 't_final')
                assert actual.status == 'done'
                result = json.loads(actual.result)
                for variant in ('15s', '30s'):
                    assert len(result['variants'][variant]) == 1
                    assert result['variants'][variant][0]['prompt'] == value['variants'][variant][0]['prompt']
                    assert result['variants'][variant][0]['duration_seconds'] == 10
                if strict:
                    assert result['generation_plan'] == value['generation_plan']
                else:
                    assert result['delivery_policy'] == 'delivery-first/v1'
    finally:
        model_tools._clear_tool_defs_cache()
        for key in ('HERMES_KANBAN_TASK', 'HERMES_KANBAN_BOARD', 'HERMES_KANBAN_RUN_ID'):
            os.environ.pop(key, None)
    print('PASS: typed final unit auto-scaffold, idempotent save, cross-variant reuse and quality rejection/repair through real Hermes; tool search ' + mode)
    if strict:
        print('PASS: typed final preserves strict generation-plan validation and exact start/end states')
