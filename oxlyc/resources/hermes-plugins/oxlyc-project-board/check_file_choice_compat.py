"""Exercise the installed public middleware with a disposable native Kanban run."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import hashlib
import json
import os
import threading
import tempfile
from pathlib import Path


def check_file_choice(root):
    from hermes_cli import kanban_db as kb
    from hermes_cli.kanban_db_connect import connect
    from hermes_cli.middleware import run_tool_execution_middleware, apply_llm_request_middleware
    project = 'file-choice-compat'
    board = 'oxlyc-' + hashlib.sha256(project.encode()).hexdigest()[:20]
    workspace_temp = tempfile.TemporaryDirectory(prefix='oxlyc-script-material-')
    workspace = Path(workspace_temp.name)
    kb.create_board(board, project_id=project, default_workdir=str(workspace))
    with closing(connect(board=board)) as conn:
        task = kb.create_task(conn, title='file choice', assignee='film-director', project_id=project, board=board,
            body='plan_gate: director-plan/v1\ntask_kind: video_prompt\n当前页面全文：新故事')
        with conn:
            conn.execute("UPDATE tasks SET status='ready' WHERE id=?", (task,))
        claimed = kb.claim_task(conn, task)
        assert claimed and claimed.current_run_id
    os.environ.update(HERMES_KANBAN_TASK=task, HERMES_KANBAN_BOARD=board, HERMES_KANBAN_RUN_ID=str(claimed.current_run_id))
    executed = []
    request_ready = threading.Event()
    answer_written = threading.Event()
    directory = root / 'kanban' / 'boards' / board / 'file-decisions'
    def answer_like_desktop():
        for _ in range(100):
            files = list(directory.glob('*.request.json'))
            if files:
                assert not executed
                request_ready.set()
                assert answer_written.wait(5)
                files[0].with_name(files[0].name.replace('.request.json', '.answer.json')).write_text(json.dumps({'choice':'skip'}), encoding='utf-8')
                return
            threading.Event().wait(0.05)
        raise AssertionError('The installed middleware never created a question')
    try:
        with ThreadPoolExecutor() as pool:
            ui = pool.submit(answer_like_desktop)
            worker = pool.submit(run_tool_execution_middleware, 'search_files', {'path':str(workspace/'extra-reference')}, lambda args: executed.append(args))
            assert request_ready.wait(5)
            assert not worker.done() and not executed
            answer_written.set()
            ui.result(5)
            assert json.loads(worker.result(5))['file_decision'] == 'skip'
        # A later speculative search gets the same choice, never a second UI card.
        assert json.loads(run_tool_execution_middleware('search_files', {'path':str(workspace/'extra-reference')}, lambda args: executed.append(args)))['file_decision'] == 'skip'
        assert not json.loads(run_tool_execution_middleware('terminal', {'command':'inspect source'}, lambda args: executed.append(args)))['ok']
        request = {'tools':[{'type':'function','function':{'name':'search_files'}}], 'messages':[]}
        assert apply_llm_request_middleware(request).payload == request
        assert len(list(directory.glob('*.request.json'))) == 1 and not executed
        print('PASS: installed Hermes middleware waits for desktop file choice, executes no search while waiting, reuses skip, preserves tool schemas')
    finally:
        workspace_temp.cleanup()
        for key in ('HERMES_KANBAN_TASK', 'HERMES_KANBAN_BOARD', 'HERMES_KANBAN_RUN_ID'):
            os.environ.pop(key, None)
