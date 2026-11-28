"""Run with the managed Hermes Python; uses a disposable home, never an LLM.

Usage: python check_hermes_compat.py <Hermes source directory>
"""
import hashlib
from contextlib import closing
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


def main():
    sys.path.insert(0, sys.argv[1])
    with tempfile.TemporaryDirectory(prefix="oxlyc-board-compat-") as temporary:
        root = Path(temporary)
        for key in list(os.environ):
            if key.startswith("HERMES_"):
                os.environ.pop(key)
        os.environ["HERMES_HOME"] = str(root)
        (root / "config.yaml").write_text("toolsets: [kanban]\nplugins:\n  enabled: [oxlyc-project-board]\n", encoding="utf-8")
        source = Path(__file__).parent
        target = root / "plugins" / "oxlyc-project-board"
        target.mkdir(parents=True)
        for name in ("plugin.yaml", "__init__.py", "crew_gate.py", "crew_revisions.py", "crew_input.py", "crew_checkpoint.py", "crew_tool_response.py", "crew_final.py", "crew_camera.py", "crew_file_choice.py", "crew_workflow.py", "crew-gate.cjs"):
            shutil.copyfile(source / name, target / name)
        if len(sys.argv) > 3:
            (target / 'crew-gate-runtime.json').write_text(json.dumps({'nodeExecutable':sys.argv[2]}), encoding='utf-8')
        from hermes_cli import kanban_db
        from hermes_cli.plugins import discover_plugins, _dispatch_pre_tool_call_hooks
        from tools.kanban_tools import _handle_create
        kanban_db.create_board("old-board")
        kanban_db.set_current_board("old-board")
        discover_plugins()
        from hermes_cli.plugins import has_middleware
        from tools.registry import registry
        assert has_middleware('tool_execution') and has_middleware('llm_request')
        assert registry.get_entry('kanban_request_file') is not None
        assert registry.get_entry('kanban_read_input') is not None
        assert registry.get_entry('kanban_save_draft') is not None
        assert json.loads(registry.dispatch('kanban_read_input', {}))['ok'] is False
        for project in ("中文项目 A", "project-b"):
            session = "oxlyc:role:" + project + ":director:creation:active"
            board = "oxlyc-" + hashlib.sha256(project.encode()).hexdigest()[:20]
            # Desktop can persist a page snapshot before Hermes creates metadata/DB.
            (root / 'kanban/boards' / board / 'inputs').mkdir(parents=True, exist_ok=True)
            directory = root / project
            directory.mkdir()
            bindings = root / "oxlyc" / "project-bindings"
            bindings.mkdir(parents=True, exist_ok=True)
            (bindings / (hashlib.sha256(session.encode()).hexdigest() + ".json")).write_text(json.dumps(dict(
                sessionId=session, projectId=project, boardId=board, projectName=project, directory=str(directory))), encoding="utf-8")
            block, args = _dispatch_pre_tool_call_hooks("kanban_create", {"title": "isolation check", "assignee": "film-director"}, session_id=session)
            assert block is None, block
            assert args and args["board"] == board, args
            assert args["workspace_path"] == str(directory), args
            assert (root / "kanban" / "boards" / board / "kanban.db").is_file()
            result = json.loads(_handle_create(args))
            assert result.get("task_id"), result
            import sqlite3
            with closing(sqlite3.connect(root / "kanban" / "boards" / board / "kanban.db")) as connection:
                assert connection.execute("select workspace_path from tasks where id=?", (result["task_id"],)).fetchone()[0] == str(directory)
                connection.execute('update tasks set result=? where id=?', (repr({'brief': {'cut_plan': ['中文' * 12000]}}), result['task_id']))
                connection.commit()
            from tools.registry import registry
            args = {'task_id': result['task_id']}
            catalog = json.loads(registry.dispatch('kanban_read_result', args, session_id=session))
            assert catalog['ok'], catalog
            fragments = []
            offset = 0
            while True:
                page = json.loads(registry.dispatch('kanban_read_result', dict(args, section='/brief/cut_plan', version=catalog['version'], offset=offset), session_id=session))
                assert page['ok'], page
                fragments.append(page['content'])
                offset = page['next_offset']
                if offset is None:
                    break
            assert json.loads(''.join(fragments)) == ['中文' * 12000]
            # Exercise the scoped patch hook against the real Hermes task schema.
            with closing(sqlite3.connect(root / 'kanban' / 'boards' / board / 'kanban.db')) as connection:
                raw = connection.execute('select result from tasks where id=?', (result['task_id'],)).fetchone()[0]
                connection.execute("update tasks set status='done' where id=?", (result['task_id'],))
                connection.commit()
            scope = dict(schema='crew-repair-scope/v1', source_task_id=result['task_id'],
                         source_result_hash=hashlib.sha256(raw.encode()).hexdigest(),
                         source_metadata_hash=hashlib.sha256(b'{}').hexdigest(), paths=['/result/brief/cut_plan/0'])
            created = subprocess.check_output([sys.executable, '-m', 'hermes_cli.main', 'kanban', 'create',
                'bounded patch check', '--assignee', 'film-director', '--created-by', 'oxlyc-production-coordinator',
                '--body', 'crew-repair-scope/v1 ' + json.dumps(scope), '--json'],
                env={**os.environ, 'HERMES_KANBAN_BOARD':board, 'PYTHONPATH':sys.argv[1]}, text=True, encoding='utf-8')
            repair = json.loads(created)
            block, merged = _dispatch_pre_tool_call_hooks('kanban_complete', dict(task_id=repair['id'],
                result={'schema':'crew-repair-patch/v1','changes':[{'path':'/result/brief/cut_plan/0','value':'局部修正'}]}), session_id=session)
            assert block is None, block
            assert json.loads(merged['result']) == {'brief': {'cut_plan':['局部修正']}}, merged
            block, _ = _dispatch_pre_tool_call_hooks('kanban_complete', dict(task_id=repair['id'],
                result={'schema':'crew-repair-patch/v1','changes':[{'path':'/result/brief','value':{}}]}), session_id=session)
            assert block, 'Out-of-scope repair was not blocked'
            with closing(sqlite3.connect(root / 'kanban' / 'boards' / board / 'kanban.db')) as connection:
                assert connection.execute('select result from tasks where id=?', (result['task_id'],)).fetchone()[0] == raw
            assert not json.loads(registry.dispatch('kanban_read_result', args, session_id='unbound'))['ok']
            block, _ = _dispatch_pre_tool_call_hooks("kanban_show", {"board": "old-board"}, session_id=session)
            assert block, "Cross-project call was not blocked"
        block, _ = _dispatch_pre_tool_call_hooks("kanban_create", {}, session_id="unbound")
        assert block, "Unbound session was not blocked"
        assert kanban_db.get_current_board() == "old-board"
        if len(sys.argv) > 3:
            # Full schema fixture; inserts affect only this disposable board.
            fixture = json.loads(Path(sys.argv[3]).read_text(encoding='utf-8'))
            database = root / 'kanban' / 'boards' / board / 'kanban.db'
            with closing(sqlite3.connect(database)) as connection, connection:
                for task in fixture['tasks']:
                    body = 'stage: root_orchestration\nplan_gate: director-plan/v1' if task['id'] == 't_root' else task.get('body')
                    connection.execute('INSERT INTO tasks(id,title,body,assignee,status,result,project_id,created_at) VALUES(?,?,?,?,?,?,?,?)',
                        (task['id'], task['title'], body, task['assignee'], 'done', task['result'], project, 1))
                    for run in task['runs']:
                        connection.execute('INSERT INTO task_runs(task_id,profile,status,outcome,metadata,started_at,ended_at) VALUES(?,?,?,?,?,?,?)',
                            (task['id'],run['profile'],run['status'],run['outcome'],json.dumps(run['metadata']),1,2))
                for link in fixture['links']:
                    connection.execute('INSERT INTO task_links(parent_id,child_id) VALUES(?,?)', (link['parent_id'],link['child_id']))
            for task_id in ('t_root','t_parent_1','t_parent_2','t_final'):
                task = next(t for t in fixture['tasks'] if t['id'] == task_id)
                proposed = json.loads(task['result'])
                if task_id == 't_parent_2':
                    proposed['cuts'][0]['duration'] = '0–4 秒（4 秒）'
                if task_id == 't_final':
                    unit = proposed['variants']['30s'][0]
                    unit.pop('prompt')
                    unit['reuse_prompt_from'] = proposed['variants']['15s'][0]['unit_id']
                block, checked = _dispatch_pre_tool_call_hooks('kanban_complete', dict(task_id=task_id, result=proposed, metadata=task['runs'][0]['metadata']), session_id=session)
                assert block is None, (task_id, block)
                assert isinstance(checked['result'], str)
                if task_id == 't_final':
                    assert json.loads(checked['result'])['variants']['30s'][0]['prompt'] == proposed['variants']['15s'][0]['prompt']
                if task_id == 't_parent_2':
                    assert json.loads(checked['result'])['cuts'][0]['duration'] == 4
            from check_workflow_compat import check_staged_final
            check_staged_final(board, fixture)
            task = next(t for t in fixture['tasks'] if t['id'] == 't_root')
            bad = json.loads(task['result']); bad['brief']['coverage_plan'][0]['start_seconds'] = 3
            block, _ = _dispatch_pre_tool_call_hooks('kanban_complete', dict(task_id='t_root', result=bad, metadata=task['runs'][0]['metadata']), session_id=session)
            assert block and 'coverage' in block, block
            # Exercise the same tool entry point as the model, not just a hook
            # helper; invalid plans must never reach the native completion API.
            from model_tools import handle_function_call
            model_result = handle_function_call('kanban_complete', dict(task_id='t_root', result=bad, metadata=task['runs'][0]['metadata']), session_id=session, enabled_toolsets=['kanban'])
            assert 'coverage' in json.loads(model_result).get('error', ''), model_result
            # Concurrent roles receive the identical native idempotency key.
            os.environ.update(HERMES_KANBAN_TASK='t_parent_1', HERMES_KANBAN_BOARD=board)
            from hermes_cli.lifecycle import invoke_hook
            from tools.kanban_tools import _handle_show
            raw_show = _handle_show({'task_id':'t_root','board':board})
            transformed = invoke_hook('transform_tool_result', tool_name='kanban_show', args={}, result=raw_show)
            compact = json.loads(next(item for item in transformed if isinstance(item, str)))
            assert compact['formal_result']['arguments'] == {'task_id':'t_root'}
            assert 'result' not in compact['task']
            assert json.loads(raw_show)['task']['result'], 'Compaction changed the native data'
            revision = dict(title='same conflict', assignee='film-director', parents=[], body='stage: director_revision\nsource_root_task_id: t_root')
            first, args1 = _dispatch_pre_tool_call_hooks('kanban_create', revision, session_id=session)
            os.environ['HERMES_KANBAN_TASK'] = 't_parent_2'
            second, args2 = _dispatch_pre_tool_call_hooks('kanban_create', revision, session_id=session)
            assert first is None and second is None and args1['idempotency_key'] == args2['idempotency_key'] == 't_root:director-revision'
            created1 = json.loads(_handle_create(args1))
            created2 = json.loads(_handle_create(args2))
            assert created1.get('task_id') == created2.get('task_id'), (created1, created2)
            with closing(sqlite3.connect(database)) as connection, connection:
                assert connection.execute("SELECT COUNT(*) FROM tasks WHERE idempotency_key='t_root:director-revision'").fetchone()[0] == 1
                assert connection.execute("SELECT name FROM sqlite_master WHERE name='oxlyc_crew_idempotency_v1'").fetchone()
            blocked, _ = _dispatch_pre_tool_call_hooks('kanban_create', dict(title='cross-role loop',assignee='cinematographer',parents=[]), session_id=session)
            assert blocked, 'Department-to-department dispatch was not stopped'
            os.environ['HERMES_KANBAN_TASK'] = 't_final'
            blocked, _ = _dispatch_pre_tool_call_hooks('kanban_create', dict(title='final redelegation',assignee='gaffer',parents=['t_final']), session_id=session)
            assert blocked, 'Final synthesis must not act as a new director root'
            os.environ['HERMES_KANBAN_TASK'] = 't_root'
            final_args = dict(title='one successor', assignee='film-director', body='stage: final_synthesis', parents=['t_parent_1','t_parent_2'])
            blocked, checked = _dispatch_pre_tool_call_hooks('kanban_create', final_args, session_id=session)
            assert blocked is None and checked['idempotency_key'] == 't_root:final-synthesis', (blocked, checked)
            blocked, _ = _dispatch_pre_tool_call_hooks('kanban_create', {**final_args, 'parents':['t_final']}, session_id=session)
            assert blocked, 'Final synthesis accepted a parent from another stage'
            from hermes_cli.kanban_db_connect import connect
            import importlib.util
            with closing(connect(board=board)) as connection:
                claimed = kanban_db.claim_task(connection, created1['task_id'])
                assert claimed and claimed.current_run_id
                os.environ.update(HERMES_KANBAN_TASK=claimed.id, HERMES_KANBAN_RUN_ID=str(claimed.current_run_id))
                spec = importlib.util.spec_from_file_location('checked_crew_runtime', target / '__init__.py')
                module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
                handler = module._TaskUsageHandler(database.parent / 'logs' / (claimed.id + '.usage.jsonl'))
                handler.record_failure('Non-retryable client error: HTTP 403 model denied')
                blocked_task = kanban_db.get_task(connection, claimed.id)
                assert blocked_task.status == 'blocked' and blocked_task.block_kind == 'capability'
                report = json.loads((database.parent / 'delivery-diagnostics' / (claimed.id + '.json')).read_text(encoding='utf-8'))
                assert report['stopped'] and report['issues'][0]['code'] == 'model_runtime'
                assert '权限或凭据' in report['summary']
                assert connection.execute('SELECT outcome FROM task_runs WHERE id=?', (claimed.current_run_id,)).fetchone()[0] == 'blocked'
                assert connection.execute('SELECT COUNT(*) FROM tasks WHERE idempotency_key=?', ('t_root:director-revision',)).fetchone()[0] == 1
            os.environ.pop('HERMES_KANBAN_RUN_ID')
            os.environ.pop('HERMES_KANBAN_TASK')
            os.environ.pop('HERMES_KANBAN_BOARD')
            from check_revisions_compat import check_revisions
            check_revisions(board, project, session, fixture)
            os.environ.pop('HERMES_KANBAN_BOARD')
            print('PASS: installed Hermes hook enforces root/departments/final, normalizes duration and aliases, rejects invalid plans, coalesces conflict reports and blocks peer redispatch')
        with closing(sqlite3.connect(root / "kanban" / "boards" / "old-board" / "kanban.db")) as connection:
            assert connection.execute("select count(*) from tasks").fetchone()[0] == 0
        print("PASS: real Hermes discovery, scoped patch merge and overreach rejection, source unchanged, isolated DBs, lossless pagination, unbound access rejected")
        from check_file_choice_compat import check_file_choice
        check_file_choice(root)
        from check_delivery_compat import check_delivery
        check_delivery(root)
        from check_workflow_compat import check_workflow
        check_workflow(root)
        from check_workflow_compat import check_screen_delivery
        check_screen_delivery(root, fixture)
        check_screen_delivery(root, fixture, typed_mode='on')
        check_screen_delivery(root, fixture, typed_mode='off', strict=True)
        completed = check_screen_delivery(root, fixture, typed_mode='off')
        Path(sys.argv[3]).with_name('completed-graph.json').write_text(json.dumps(completed, ensure_ascii=False), encoding='utf-8')
        from check_tool_surface_compat import check_tool_surface
        check_tool_surface(root)
        from check_root_repair_compat import check_root_repair
        check_root_repair(root, fixture)


if __name__ == "__main__":
    main()
