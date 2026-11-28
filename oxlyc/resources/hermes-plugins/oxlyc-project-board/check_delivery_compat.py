"""Real native task lifecycle, isolated board, no provider requests."""
from contextlib import closing
import hashlib
import importlib.util
import os
from pathlib import Path
from unittest.mock import patch


def check_delivery(root):
    from hermes_cli import kanban_db as kb
    from hermes_cli.kanban_db_connect import connect
    from tools.interrupt import is_interrupted, clear_current_thread_interrupt
    spec = importlib.util.spec_from_file_location('delivery_budget_compat', Path(__file__).with_name('crew_gate.py'))
    gate = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(gate)
    project = 'delivery-policy-compat'
    board = 'oxlyc-' + hashlib.sha256(project.encode()).hexdigest()[:20]
    workspace = root / project
    workspace.mkdir()
    kb.create_board(board, project_id=project, default_workdir=str(workspace))
    with closing(connect(board=board)) as conn:
        task_id = kb.create_task(conn, title='one repair', assignee='film-director', project_id=project, board=board,
            body='stage: root_orchestration\ntask_kind: video_prompt\ndelivery_policy: delivery-first/v1')
        with conn:
            conn.execute("UPDATE tasks SET status='ready' WHERE id=?", (task_id,))
        claimed = kb.claim_task(conn, task_id)
        assert claimed and claimed.current_run_id
        current = dict(conn.execute('SELECT * FROM tasks WHERE id=?', (task_id,)).fetchone())
    os.environ.update(HERMES_KANBAN_TASK=task_id, HERMES_KANBAN_BOARD=board, HERMES_KANBAN_RUN_ID=str(claimed.current_run_id))
    try:
        assert gate.save_submission_draft(root, board, task_id, {'prompt': '已写好的草稿'}, {})
        issues = [{'code': 'actor_blocking', 'path': 'brief.blocking_plan', 'message': '补充明确的起始站位'}]
        assert gate.limit_delivery_repair(root, board, current, issues) is False
        assert not is_interrupted()
        issues = [{'code': 'actor_blocking', 'path': 'brief.blocking_plan.scenes', 'message': '站位表缺少林夏'}]
        assert gate.limit_delivery_repair(root, board, current, issues) is False
        assert not is_interrupted()
        assert gate.limit_delivery_repair(root, board, current, issues) is True
        assert is_interrupted()
        with closing(connect(board=board)) as conn:
            actual = kb.get_task(conn, task_id)
            assert actual.status == 'blocked' and actual.block_kind == 'needs_input'
            assert '草稿已保留' in conn.execute('SELECT summary FROM task_runs WHERE id=?', (claimed.current_run_id,)).fetchone()[0]
            assert conn.execute('SELECT COUNT(*) FROM tasks').fetchone()[0] == 1
            assert conn.execute('SELECT outcome FROM task_runs WHERE id=?', (claimed.current_run_id,)).fetchone()[0] == 'blocked'
        assert list((root / 'kanban' / 'boards' / board / 'submission-attempts').glob('*.repair-progress.json'))
        report = (root / 'kanban' / 'boards' / board / 'delivery-diagnostics' / (task_id + '.json')).read_text(encoding='utf-8')
        assert '站位表缺少林夏' in report
        clear_current_thread_interrupt()
        with closing(connect(board=board)) as conn:
            broken = kb.create_task(conn, title='missing gate runtime', assignee='film-director', project_id=project, board=board,
                body='stage: root_orchestration\ntask_kind: video_prompt\ndelivery_policy: delivery-first/v1')
            with conn:
                conn.execute("UPDATE tasks SET status='ready' WHERE id=?", (broken,))
            second = kb.claim_task(conn, broken)
            assert second and second.current_run_id
        os.environ.update(HERMES_KANBAN_TASK=broken, HERMES_KANBAN_RUN_ID=str(second.current_run_id))
        # A real worker must first read its current card; keep that guard active.
        from tools.kanban_tools import _handle_show
        from hermes_cli.lifecycle import invoke_hook
        invoke_hook('transform_tool_result', tool_name='kanban_show', args={'task_id': broken},
                    result=_handle_show({'task_id': broken, 'board': board}), session_id='worker-system-check')
        with patch.object(gate, '__file__', str(workspace / 'no-runtime' / 'crew_gate.py')):
            response = gate.check_completion(root, board, project, {'task_id': broken, 'result': {'schema': 'director-plan/v1'}, 'metadata': {}}, 'worker-system-check')
        assert response['action'] == 'block' and '组件不可用' in response['message']
        with closing(connect(board=board)) as conn:
            actual = kb.get_task(conn, broken)
            assert actual.status == 'blocked' and actual.block_kind == 'capability'
        assert is_interrupted()
    finally:
        clear_current_thread_interrupt()
        for key in ('HERMES_KANBAN_TASK', 'HERMES_KANBAN_BOARD', 'HERMES_KANBAN_RUN_ID'):
            os.environ.pop(key, None)
    print('PASS: progressing local repair continues, repeated issues preserve diagnosis/draft and natively block/interrupt the same run; missing runtime blocks without creative rework')
