"""Two sequential root repairs through actual Hermes, no model/live mutation."""
from contextlib import closing
import copy
import hashlib
import json
import os


def receipt(response):
    message = json.loads(response)['error']
    return next(json.loads(line) for line in message.splitlines() if line.startswith('{"schema": "crew-draft-receipt/v1"'))


def check_root_repair(root, fixture):
    from hermes_cli import kanban_db as kb
    from hermes_cli.kanban_db_connect import connect
    from tools.interrupt import clear_current_thread_interrupt
    from check_tool_surface_compat import NativeModelHarness
    for omit_map in (False, True):
        project = 'root-repair-' + str(omit_map)
        board = 'oxlyc-' + hashlib.sha256(project.encode()).hexdigest()[:20]
        kb.create_board(board, project_id=project, default_workdir=str(root))
        directory = root / 'kanban' / 'boards' / board
        case = copy.deepcopy(fixture)
        source = next(t for t in case['tasks'] if t['id'] == 't_root')
        plan = json.loads(source['result'])
        plan['brief']['delivery_policy'] = 'delivery-first/v1'
        plan['brief']['performance_required'] = True
        plan['brief']['performance_blocks'] = [{'block_id': 'B1', 'kind': 'acting', 'start_seconds': 0,
            'end_seconds': plan['brief']['total_duration'], 'participants': ['林夏'], 'audible_speaker': '',
            'text': '林夏握住车票，望向月台钟。'}]
        plan['brief'].pop('blocking_plan', None)
        source['body'] = 'stage: root_orchestration\nplan_gate: director-plan/v1\ntask_kind: video_prompt\ndelivery_policy: delivery-first/v1'
        with closing(connect(board=board)) as conn, conn:
            for task in case['tasks']:
                conn.execute('INSERT INTO tasks(id,title,body,assignee,status,result,project_id,created_at) VALUES(?,?,?,?,?,?,?,?)',
                    (task['id'], task['title'], task.get('body'), task['assignee'], 'ready' if task['id'] == 't_root' else 'todo', None, project, 1))
            for link in case['links']:
                conn.execute('INSERT INTO task_links(parent_id,child_id) VALUES(?,?)', (link['parent_id'], link['child_id']))
        with closing(connect(board=board)) as conn:
            claim = kb.claim_task(conn, 't_root')
        os.environ.update(HERMES_KANBAN_TASK='t_root', HERMES_KANBAN_BOARD=board, HERMES_KANBAN_RUN_ID=str(claim.current_run_id))
        try:
            harness = NativeModelHarness('root-repair-' + str(omit_map))
            harness.call('kanban_show', {'task_id': 't_root'})
            metadata = {k: v for k, v in source['runs'][0]['metadata'].items() if k != 'worker_session_id'}
            mapping = copy.deepcopy(metadata['department_task_map'])
            if omit_map:
                metadata = {}  # Recover only from the native direct task edges.
            else:
                metadata['department_task_map']['unexpected'] = 't_final'
            changes = [{'path': '/result/' + k, 'value': v} for k, v in plan.items()]
            changes += [{'path': '/metadata/' + k, 'value': v} for k, v in metadata.items()]
            saved = json.loads(harness.call('kanban_save_draft', {'draft_version': '', 'changes': changes}))
            assert saved['ok'], saved
            first = harness.call('kanban_complete', {'result': saved['complete_result']})
            assert ('actor_blocking' if omit_map else 'root_department_task_map') in first, first
            version = receipt(first)['draft_version']
            if not omit_map:
                second = harness.call('kanban_complete', {'result': {'schema': 'crew-draft-patch/v1', 'draft_version': version,
                    'changes': [{'path': '/metadata/department_task_map', 'value': mapping}]}})
                assert 'actor_blocking' in second, second
                latest = receipt(second)['draft_version']
                assert latest != version
                draft_file = directory / 'drafts/t_root.json'
                progress_file = directory / 'submission-attempts' / f't_root-{claim.current_run_id}.repair-progress.json'
                before, progress = draft_file.read_bytes(), progress_file.read_bytes()
                stale = harness.call('kanban_complete', {'result': {'schema': 'crew-draft-patch/v1', 'draft_version': version,
                    'changes': [{'path': '/result/brief/blocking_plan', 'value': {}}]}})
                assert 'draft_version_conflict' in stale and latest in stale, stale
                assert draft_file.read_bytes() == before and progress_file.read_bytes() == progress
                assert json.loads(before)['metadata']['department_task_map'] == mapping
                version = latest
            blocking = {'schema': 'actor-blocking/v1', 'scenes': [{'scene_id': '月台', 'geography': '月台钟与雨棚',
                'actors': [{'actor': '林夏', 'position': '月台钟下', 'facing': '朝轨道', 'gaze': '钟面'}]}], 'changes': []}
            finished = harness.call('kanban_complete', {'result': {'schema': 'crew-draft-patch/v1', 'draft_version': version,
                'changes': [{'path': '/result/brief/blocking_plan', 'value': blocking}]}})
            assert json.loads(finished).get('ok'), finished
            with closing(connect(board=board)) as conn:
                actual = kb.get_task(conn, 't_root')
                assert actual.status == 'done' and json.loads(actual.result)['brief']['blocking_plan'] == blocking
                actual_metadata = json.loads(conn.execute("SELECT metadata FROM task_runs WHERE task_id='t_root' ORDER BY id DESC LIMIT 1").fetchone()[0])
                assert actual_metadata['department_task_map'] == mapping
                assert actual_metadata['final_task_id'] == 't_final'
                assert all(kb.get_task(conn, tid).status == 'ready' for tid in mapping.values())
                assert kb.get_task(conn, 't_final').status == 'todo'
                assert conn.execute('SELECT COUNT(*) FROM tasks').fetchone()[0] == len(case['tasks'])
        finally:
            clear_current_thread_interrupt()
            for key in ('HERMES_KANBAN_TASK', 'HERMES_KANBAN_BOARD', 'HERMES_KANBAN_RUN_ID'):
                os.environ.pop(key, None)
    print('PASS: real root sequential repairs preserve earlier fixes, stale retries spend no creative attempts, missing map uses native edges, completion releases original departments')
