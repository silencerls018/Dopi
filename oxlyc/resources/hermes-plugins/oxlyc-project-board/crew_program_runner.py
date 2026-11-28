"""Complete new-workflow final cards from sealed handoffs, without an agent turn."""
from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3
import sys
from types import SimpleNamespace

from hermes_cli import kanban_db as kb

import importlib.util


def sibling(name):
    spec = importlib.util.spec_from_file_location('oxlyc_program_' + name, Path(__file__).with_name(name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


final = sibling('crew_final')
checkpoint = sibling('crew_checkpoint')
assembly = sibling('crew_prompt_assembly')
gate = sibling('crew_gate')


def run(board_root):
    board_root = Path(board_root).resolve()
    metadata = json.loads((board_root / 'board.json').read_text(encoding='utf-8'))
    project = metadata['project_id']
    expected = 'oxlyc-' + hashlib.sha256(project.encode()).hexdigest()[:20]
    if board_root.name != expected:
        raise ValueError('看板与项目身份不符')
    db = board_root / 'kanban.db'
    workflow = SimpleNamespace(checkpoint=checkpoint)
    completed = []
    with closing(sqlite3.connect(db.as_uri() + '?mode=rw', uri=True, timeout=5)) as conn:
        conn.row_factory = sqlite3.Row
        candidates = conn.execute("SELECT id FROM tasks WHERE assignee='oxlyc-program-assembly' AND status='ready'").fetchall()
        for candidate in candidates:
            task = dict(conn.execute('SELECT * FROM tasks WHERE id=?', (candidate['id'],)).fetchone())
            body = task.get('body') or ''
            if not assembly.marked(body) or checkpoint.task_facts(task)['stage'] != 'final_synthesis':
                continue
            if kb.claim_task(conn, task['id'], claimer='oxlyc-program-assembly', ttl_seconds=180) is None:
                continue
            task = dict(conn.execute('SELECT * FROM tasks WHERE id=?', (candidate['id'],)).fetchone())
            run_id = task['current_run_id']
            ctx = {'task_id': task['id'], 'project': project}
            try:
                # All authored content is retained inside one advisory scope.
                # Source state/project/identity and actual timing remain hard.
                with final.quality.soft_validation() as warnings:
                    base, source_metadata = final.source_package(workflow, conn, ctx, task)
                    variant = final.quality.variant_key(base)
                    timed = final.program_assembly.timed_from_sources(conn, source_metadata, project, final.source_record)
                    units = timed['prompt_plan']['units']
                    draft = {'result': {}, 'metadata': {}}
                    for planned in units:
                        ids = planned['shot_ids']
                        args = {'variant': variant, 'shot_ids': ids, 'assemble_from_handoffs': True}
                        draft = final.assemble(workflow, args, draft, ctx, task, conn)
                    assets = final.root_reference_assets(conn, source_metadata['root_task_id'], project)
                    if not final.draft_ready_for_empty_complete(draft, assets):
                        raise ValueError('程序生成的提示词未覆盖全场或未通过单元校验')
                    if draft['result']['schema'] != 'final-video-prompts/v3':
                        raise ValueError('最终包协议不符')
                    final.retain_delivery_warnings(draft['metadata'], warnings)
                completion = {**draft['metadata'], 'assembly_engine': 'oxlyc-program-assembly/v1',
                              'worker_session_id': 'program:' + task['id']}
                checked = gate.check_completion(board_root.parents[2], board_root.name, project,
                    {'task_id': task['id'], 'result': draft['result'], 'metadata': completion}, completion['worker_session_id'])
                if not checked or checked.get('action') != 'modify':
                    raise ValueError((checked or {}).get('message') or '完整交付检查未返回可保存结果')
                saved = kb.complete_task(conn, task['id'], result=checked['args']['result'],
                                         summary='程序根据正式导演、表演、摄影交接完成提示词组装', metadata=checked['args']['metadata'],
                                         expected_run_id=run_id)
                if not saved:
                    raise ValueError('最终卡状态或依赖发生变化，未提交')
                completed.append(task['id'])
            except (ValueError, TypeError, KeyError, IndexError) as exc:
                # A source/contract error is actionable. Stop retries until the
                # appropriate source is revised and this program card is resumed.
                kb.block_task(conn, task['id'], reason='程序组装失败：' + str(exc)[:700], kind='needs_input', expected_run_id=run_id)
                print(json.dumps({'task_id': task['id'], 'blocked': str(exc)[:700]}, ensure_ascii=False), file=sys.stderr)
    print(json.dumps({'completed': completed}, ensure_ascii=False))


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('usage: crew_program_runner.py BOARD_ROOT')
    run(sys.argv[1])
