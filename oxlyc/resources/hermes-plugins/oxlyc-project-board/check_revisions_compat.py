"""Real Hermes tools: pending-body CAS, interrupted completion, draft recovery."""
from contextlib import closing
import json
import os


def check_revisions(board, project, session, fixture):
    from hermes_cli import kanban_db as kb
    from hermes_cli.kanban_db_connect import connect
    from model_tools import handle_function_call

    def call(name, args):
        return json.loads(handle_function_call(name, args, session_id=session, enabled_toolsets=['kanban']))

    camera = next(task for task in fixture['tasks'] if task['assignee'] == 'cinematographer')
    with closing(connect(board=board)) as connection:
        # Disposable fixture only. Keep the genuine plan/results for validation.
        root = kb.get_task(connection, 't_root')
        with connection:
            connection.execute("UPDATE tasks SET status='running', body='stage: root_orchestration' WHERE id='t_root'")
        child_id = kb.create_task(connection, title='pending revised dispatch', assignee='cinematographer',
            body='stage: cinematography_department\ntotal_duration: 22', parents=['t_root'],
            project_id=project, board=board)
    os.environ.update(HERMES_KANBAN_TASK='t_root', HERMES_KANBAN_BOARD=board)
    shown = call('kanban_show', {'task_id': child_id})
    updated = call('kanban_update_dispatch', {'task_id': child_id, 'body_version': shown['body_version'],
        'body': 'stage: cinematography_department\ntotal_duration: 25', 'reason': '用户要求新增结尾反应'})
    assert updated.get('ok'), updated
    stale = call('kanban_update_dispatch', {'task_id': child_id, 'body_version': shown['body_version'],
        'body': 'stage: cinematography_department\ntotal_duration: 22', 'reason': 'stale writer'})
    assert not stale.get('ok'), stale
    with closing(connect(board=board)) as connection:
        assert kb.get_task(connection, child_id).body.endswith('25')
        assert len(kb.list_comments(connection, child_id)) == 1
        # Restore the fixture root; make this one department a real native run.
        with connection:
            connection.execute('UPDATE tasks SET status=?,body=? WHERE id=?', (root.status, root.body, root.id))
            connection.execute('UPDATE tasks SET body=?,status=? WHERE id=?', (camera.get('body') or 'stage: cinematography_department', 'ready', child_id))
        claimed = kb.claim_task(connection, child_id)
        assert claimed and claimed.current_run_id
    os.environ.update(HERMES_KANBAN_TASK=child_id, HERMES_KANBAN_RUN_ID=str(claimed.current_run_id))
    shown = call('kanban_show', {})
    assert shown['task']['id'] == child_id, shown
    result = json.loads(camera['result'])
    result['task_id'] = child_id
    metadata = {**camera['runs'][0]['metadata'], 'task_id': child_id}
    broken = {**result}
    broken.pop('brief_id')
    # Exactly the omission from the live gaffer run: no task_id argument.
    rejected = call('kanban_complete', {'result': broken, 'metadata': metadata})
    assert 'brief_id' in rejected.get('error', ''), rejected
    catalog = call('kanban_read_result', {'task_id': child_id, 'draft': True})
    assert catalog.get('ok') and catalog['provisional'], catalog
    with closing(connect(board=board)) as connection:
        kb.add_comment(connection, child_id, 'user', '已授权改稿：保留原对白并核对结尾')
    patch = {'schema': 'crew-draft-patch/v1', 'draft_version': catalog['version'],
             'changes': [{'path': '/result/brief_id', 'value': result['brief_id']}]}
    interrupted = call('kanban_complete', {'result': patch})
    assert 'kanban_show' in interrupted.get('error', ''), interrupted
    with closing(connect(board=board)) as connection:
        assert kb.get_task(connection, child_id).status == 'running'
        assert kb.get_task(connection, child_id).result is None
    call('kanban_show', {})
    acknowledged = call('kanban_comment', {'task_id': child_id, 'body': '已核对用户意见，按授权保留对白和结尾。'})
    assert acknowledged.get('ok') and acknowledged.get('comment_id'), acknowledged
    latest = call('kanban_read_result', {'task_id': child_id, 'draft': True})
    assert latest['version'] != catalog['version'], latest
    assert latest['version'] in interrupted['error'], interrupted
    stale_patch = call('kanban_complete', {'result': patch})
    assert 'draft_version_conflict' in stale_patch.get('error', ''), stale_patch
    # The brief_id correction survived the feedback interruption; don't repeat
    # it against the old draft or resend the full creative work.
    patch.update(draft_version=latest['version'], changes=[])
    accepted = call('kanban_complete', {'result': json.dumps(patch), 'summary': '完整摄影交付已修正并核对新意见'})
    assert not accepted.get('error'), accepted
    with closing(connect(board=board)) as connection:
        task = kb.get_task(connection, child_id)
        assert task.status == 'done', accepted
        assert json.loads(task.result)['brief_id'] == result['brief_id']
        assert json.loads(task.result)['cuts'] == result['cuts'], 'Unchanged creative work was lost'
        run = connection.execute('SELECT outcome FROM task_runs WHERE id=?', (claimed.current_run_id,)).fetchone()
        assert run['outcome'] == 'completed'
    again = call('kanban_complete', {'result': result, 'metadata': metadata})
    assert '已完成' in again.get('error', ''), again
    os.environ.pop('HERMES_KANBAN_RUN_ID')
    os.environ.pop('HERMES_KANBAN_TASK')
    print('PASS: native pending dispatch CAS, omitted task ID gated, feedback interrupts completion, versioned draft patch completes a real run, done resubmission rejected')
