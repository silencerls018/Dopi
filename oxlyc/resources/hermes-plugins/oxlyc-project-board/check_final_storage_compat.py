"""No LLM: real Hermes save -> completion receipt -> persisted native result.

Only initial upstream fixtures are inserted. Final writes and completion must
pass the installed model-facing tools; the caller then runs the real exporter.
"""
from contextlib import closing
import copy
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
from unittest.mock import patch


def main():
    sys.path.insert(0, sys.argv[1])
    root = Path(sys.argv[2])
    for key in list(os.environ):
        if key.startswith('HERMES_') or key == 'OXLYC_CREW_ACCEPTANCE_ENABLED':
            os.environ.pop(key)
    os.environ['HERMES_HOME'] = str(root)
    (root / 'config.yaml').write_text('toolsets: [kanban]\nplugins:\n  enabled: [oxlyc-project-board]\n', encoding='utf8')
    (root / 'crew-acceptance.json').write_text('{"enabled":false}', encoding='utf8')
    target = root / 'plugins/oxlyc-project-board'
    target.mkdir(parents=True)
    for file in Path(__file__).parent.iterdir():
        if file.suffix in ('.py', '.cjs', '.yaml') and not file.name.startswith('check_'):
            shutil.copyfile(file, target / file.name)
    (target / 'crew-gate-runtime.json').write_text(json.dumps({'nodeExecutable': sys.argv[3]}), encoding='utf8')
    from hermes_cli import kanban_db as kb
    from hermes_cli.kanban_db_connect import connect
    from hermes_cli.plugins import discover_plugins
    from tools.kanban_tools import _handle_show
    from tools import tool_search
    import model_tools
    from check_tool_surface_compat import NativeModelHarness
    discover_plugins()
    fixture = json.loads((root / 'fixture.json').read_text(encoding='utf8'))
    completed = []
    for mode in ('on', 'off', 'sws'):
        sws = mode == 'sws'
        if sws:
            (root / 'crew-acceptance.json').write_text('{"enabled":true}', encoding='utf8')
        project = 'final-storage-' + mode
        board = 'oxlyc-' + hashlib.sha256(project.encode()).hexdigest()[:20]
        kb.create_board(board, project_id=project, default_workdir=str(root))
        case = copy.deepcopy(fixture)
        for task in case['tasks']:
            if task['id'] == 't_root':
                plan = json.loads(task['result'])
                plan['brief'].update(delivery_policy='delivery-first/v1', script_title='等待戏', first_actor='等待者')
                task['result'] = json.dumps(plan, ensure_ascii=False)
                task['body'] = 'stage: root_orchestration\ntask_kind: video_prompt\ndelivery_policy: delivery-first/v1'
            if task['id'] == 't_final':
                task['body'] = ('stage: final_synthesis\ntask_kind: video_prompt\ndelivery_policy: delivery-first/v1'
                                + ('\nexpected_schema: final-video-prompts/v3' if sws else ''))
        with closing(connect(board=board)) as conn, conn:
            for task in case['tasks']:
                conn.execute('INSERT INTO tasks(id,title,body,assignee,status,result,project_id,created_at) VALUES(?,?,?,?,?,?,?,?)',
                    (task['id'], task['title'], task.get('body'), task['assignee'], 'ready' if task['id'] == 't_final' else 'done',
                     None if task['id'] == 't_final' else task['result'], project, 1))
                if task['id'] != 't_final':
                    for run in task['runs']:
                        conn.execute('INSERT INTO task_runs(task_id,profile,status,outcome,metadata,started_at,ended_at) VALUES(?,?,?,?,?,?,?)',
                            (task['id'],run['profile'],run['status'],run['outcome'],json.dumps(run['metadata']),1,2))
            for link in case['links']:
                conn.execute('INSERT INTO task_links(parent_id,child_id) VALUES(?,?)', (link['parent_id'],link['child_id']))
        with closing(connect(board=board)) as conn:
            claimed = kb.claim_task(conn, 't_final')
        os.environ.update(HERMES_KANBAN_TASK='t_final', HERMES_KANBAN_BOARD=board, HERMES_KANBAN_RUN_ID=str(claimed.current_run_id))
        cfg = tool_search.ToolSearchConfig.from_raw({'enabled': 'off' if sws else mode})
        with patch.object(tool_search, 'load_config', return_value=cfg), patch.object(tool_search, 'load_config_readonly', return_value=cfg):
            model_tools._clear_tool_defs_cache()
            harness = NativeModelHarness('final-storage-' + mode)
            harness.call('kanban_show', {'task_id': 't_final'})
            version = ''
            for variant in (('30s',) if sws else ('15s', '30s')):
                saved = json.loads(harness.call('kanban_save_prompt_unit', dict(draft_version=version, variant=variant,
                    shot_ids=['CUT_1', 'CUT_2'], prompt=(
                        '## 模块一：一镜到底形式/Single Take\n\n'
                        '### 一镜到底硬性约束/Single Take Strict Constraints\n连续镜头，没有切镜。\n\n'
                        '### 参考引用/References\n- 场景与美术：@雨夜月台场景，说明：锁定月台钟、轨道和潮湿地面材质。\n\n'
                        '### 剧情概述/Logline\n等待者在雨中停步。\n\n'
                        '### 声音设计/Sound Design\n无背景音乐，只有雨声。\n\n'
                        '### 空间关系/Spatial Blocking\n人物在屏幕右侧，钟在左后方。\n\n'
                        '### 动作调度/Subject Choreography\n人物停步后看向钟。\n\n'
                        '### 镜头设计/Camera & Cinematography\n- 镜头时长/Duration：[00:00 - 00:10（10 秒）]\n'
                        '- 光学规格/Lens & Depth：标准镜头，人物和钟清楚。\n'
                        '- 运镜方式/Camera Movement：镜头平稳推进。\n'
                        '- 表演卡点与情绪/Performance Sync Cue：人物停步时减速。\n'
                        '- 灯光与光影/Lighting & Shadow：雨夜月台顶灯保持方向稳定。'
                        if sws else '这是必须原样保存的正文。\n他说：他应该不会来了。'))))
                assert saved.get('ok'), saved
                version = saved['version']
            draft_file = root / 'kanban/boards' / board / 'drafts/t_final.json'
            before = draft_file.read_bytes()
            payload = json.loads(before)['result']
            receipt = {key: payload[key] for key in ('schema', 'script_title', 'first_actor')}
            receipt['delivery'] = '正文已经保存成功'
            receipt['units'] = {v: [{key: u[key] for key in ('unit_id', 'duration_seconds', 'shot_ids')} for u in units]
                                for v, units in payload['variants'].items()}
            # An arbitrary summary cannot mark done or replace any saved prose.
            for invalid in ({'delivery': '完成了'}, {**receipt, 'units': {v: [] for v in payload['variants']}}):
                blocked = json.loads(harness.call('kanban_complete', {'task_id': 't_final', 'result': invalid}))
                assert not blocked.get('ok'), blocked
                assert draft_file.read_bytes() == before, 'rejected summary overwrote the full draft'
                with closing(connect(board=board)) as conn:
                    assert kb.get_task(conn, 't_final').status == 'running'
            result = json.loads(harness.call('kanban_complete', {'task_id': 't_final', 'result': receipt, 'summary': '完成摘要'}))
            assert result.get('ok'), result
            actual = json.loads(_handle_show({'task_id': 't_final', 'board': board}))
            assert actual['task']['status'] == 'done'
            assert json.loads(actual['task']['result']) == payload, 'native result is not the saved prompt package'
            assert actual['runs'], 'native completion evidence missing'
            completed.append(dict(boardId=board, projectId=project, task=actual['task'], expected=payload))
        for key in ('HERMES_KANBAN_TASK', 'HERMES_KANBAN_BOARD', 'HERMES_KANBAN_RUN_ID'):
            os.environ.pop(key, None)
        print('PASS: real Hermes save -> summary completion -> full result; deferred tools ' + mode)
    (root / 'completed.json').write_text(json.dumps(completed, ensure_ascii=False), encoding='utf8')


if __name__ == '__main__':
    main()
