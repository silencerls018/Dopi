"""Oxlyc-owned bridge to the shared desktop delivery contract. No Hermes patches."""
import copy
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
from contextlib import closing
import importlib.util
import time

_spec = importlib.util.spec_from_file_location('oxlyc_gate_revisions', Path(__file__).with_name('crew_revisions.py'))
revisions = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(revisions)
_final_spec = importlib.util.spec_from_file_location('oxlyc_gate_final', Path(__file__).with_name('crew_final.py'))
final_units = importlib.util.module_from_spec(_final_spec)
_final_spec.loader.exec_module(final_units)
quality = final_units.program_assembly.dp_timing.crew_template.quality


def save_submission_draft(root, board, task_id, result, metadata, expected_version=None):
    """A rejected proposal stays provisional, never completion evidence."""
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,128}', task_id):
        return False
    directory = root / 'kanban' / 'boards' / board
    value = {'result': result, 'metadata': metadata}
    try:
        if expected_version is not None:
            return revisions.save_checked_draft(directory, task_id, value, expected_version)
        return revisions.save_draft(directory, task_id, value)
    except (OSError, ValueError, TypeError):
        if expected_version is not None:
            raise  # Version/run conflicts must not reach the creative repair counter.
        return False


def draft_receipt(task_id, version, stopped=False):
    return ('\n' + ('任务已暂停，恢复原任务后再续修。' if stopped else '')
            + '本次候选已保存，下一次续修必须使用下面的新版本（不是上一次提交的版本）。'
            '外层 metadata 省略；元数据修改使用 /metadata/字段。\n'
            + json.dumps({'schema': 'crew-draft-receipt/v1', 'draft_version': version,
                          'read_arguments': {'task_id': task_id, 'draft': True},
                          'complete_result': {'schema': 'crew-draft-patch/v1', 'draft_version': version, 'changes': []}}, ensure_ascii=False) + '\n')


def park_delivery_run(root, board, current, reason, kind='needs_input', code='delivery_runtime'):
    """Use the native run guard; never park another worker or forge completion."""
    task_id = current['id']
    run_id = os.environ.get('HERMES_KANBAN_RUN_ID', '')
    if os.environ.get('HERMES_KANBAN_TASK') != task_id or not run_id.isdigit():
        return False
    from hermes_cli import kanban_db
    database = root / 'kanban' / 'boards' / board / 'kanban.db'
    parked = False
    with closing(sqlite3.connect(database.resolve().as_uri() + '?mode=rw', uri=True, isolation_level=None, timeout=3)) as connection:
        connection.row_factory = sqlite3.Row
        row = connection.execute('SELECT status,current_run_id FROM tasks WHERE id=?', (task_id,)).fetchone()
        if row and row['status'] == 'running' and row['current_run_id'] == int(run_id):
            parked = kanban_db.block_task(connection, task_id, reason=reason, kind=kind, expected_run_id=int(run_id))
    if parked:
        if kind == 'capability':
            try:
                write_delivery_report(root, board, current,
                    [dict(code=code, category='system', path='runtime', message=reason)], reason, True)
            except OSError:
                pass  # The native blocked reason must survive a diagnostic disk failure.
        from tools.interrupt import set_interrupt
        set_interrupt(True, reason=reason)
    return parked


def issue_keys(issues):
    return sorted({json.dumps({k: item.get(k) for k in
        ('code', 'path', 'expected', 'actual', 'message')}, ensure_ascii=False, sort_keys=True) for item in issues})


def limit_delivery_repair(root, board, current, issues):
    """At most three local corrections, stopping sooner on repeated/cyclic issues.
    Files are run-scoped; no new tasks or model-based judging are involved."""
    task_id = current['id']
    run_id = os.environ.get('HERMES_KANBAN_RUN_ID', '')
    if os.environ.get('HERMES_KANBAN_TASK') != task_id or not run_id.isdigit():
        return False
    if current.get('current_run_id') != int(run_id) or current.get('status') != 'running':
        return True
    directory = root / 'kanban' / 'boards' / board / 'submission-attempts'
    directory.mkdir(parents=True, exist_ok=True)
    marker = directory / (task_id + '-' + run_id + '.repair-progress.json')
    # Use stable diagnostic identity, not wording order; repeated and A/B/A loops
    # must stop even if the model rewrites large portions of its proposal.
    keys = issue_keys(issues)
    signature = revisions.digest(keys)
    history = []
    previous_keys = []
    if marker.exists():
        previous = json.loads(marker.read_text(encoding='utf-8'))
        history = previous['signatures']
        previous_keys = previous.get('issue_keys', [])
    else:
        legacy = directory / (task_id + '-' + run_id + '.first-failure.json')
        if legacy.exists():
            previous = json.loads(legacy.read_text(encoding='utf-8'))['issues']
            previous_keys = issue_keys(previous)
            history = [revisions.digest(previous_keys)]
    repeated = signature in history
    no_progress = bool(previous_keys) and not any(key not in keys for key in previous_keys)
    exhausted = len(history) >= 3
    history.append(signature)
    revisions.atomic_json(marker, {'signatures': history, 'issue_keys': keys})
    stopped = repeated or no_progress or exhausted
    reason = ('同一交付问题再次出现，已停止重复尝试。' if repeated else
              '此前指出的问题均未解决，已停止无进展的重复尝试。' if no_progress else
              '本轮已用完 3 次局部修正，交付仍未通过。' if exhausted else
              f'交付尚未通过，可在本卡继续局部修正（剩余 {4-len(history)} 次）；不要重写整份或重派部门。')
    if stopped:
        reason += '草稿已保留，未标记完成；后续依赖任务等待此卡。请按下面原因处理，再恢复原任务。'
    reason += '\n' + format_delivery_issues(issues)
    current['_oxlyc_repair_reason'] = reason
    current['_oxlyc_repairs_remaining'] = 0 if stopped else 4 - len(history)
    if stopped and not issues:
        issues = [dict(code='block_loop_detected', category='delivery', path='finalTask.result',
                       message=reason.split('\n', 1)[0] or '交付未通过且诊断问题列表为空；请打开本卡草稿核对 当前模板版式、密封指代与参考行')]
    stop_code = 'block_loop_detected' if stopped and (repeated or no_progress or exhausted) else None
    if not stopped:
        # Repairs have their own bounded budget; dispatch requests must not spend it.
        progress_file = directory / (task_id + '-' + run_id + '.model-progress.json')
        state = json.loads(progress_file.read_text(encoding='utf-8')) if progress_file.exists() else {}
        state['idle_requests'] = 0
        revisions.atomic_json(progress_file, state)
    write_delivery_report(root, board, current, issues, reason, stopped, len(history), stop_code=stop_code)
    if stopped:
        park_delivery_run(root, board, current, reason)
    return stopped


def ensure_delivery_issues(issues):
    """Never hand the worker an empty issue list when delivery failed."""
    if issues:
        return list(issues)
    return [dict(code='delivery_issues_unavailable', category='delivery', path='finalTask.result',
                 message='交付检查未通过，但未返回具体问题明细；请打开本卡 delivery-diagnostics 与草稿核对 当前模板版式、密封指代、参考行与全场覆盖，不要整包重写')]


def compact_delivery_issue_codes(issues):
    """Tiny JSON-safe summary that survives Hermes tool-error truncation."""
    return [{'code': item['code'], 'path': item['path'], 'count': item['count']}
            for item in focus_delivery_issues(issues)[:8]]


def format_delivery_issues(issues):
    focused = focus_delivery_issues(issues)
    lines = [f"- {item['message']}（位置：{item['path']}；编号：{item['code']}" +
             (f"；同类 {item['count']} 处" if item['count'] > 1 else '') + '）' for item in focused[:8]]
    if len(focused) > 8:
        lines.append(f'另有 {len(focused)-8} 类问题，完整原因已保存在本卡交付诊断。')
    return '\n'.join(lines)


def focus_delivery_issues(issues):
    """Present root causes before dependent errors without losing the full diagnostic."""
    priority = {'performance_kind': 0, 'performance_block': 1,
                'coverage_interval': 2, 'coverage_block': 3,
                'generation_partition_unavailable': 4}
    grouped = {}
    for item in issues:
        code = item.get('code', 'unknown')
        message = item.get('message', '交付内容不完整')
        key = (code, message)
        if key not in grouped:
            grouped[key] = dict(code=code, message=message,
                                path=item.get('path', 'submission'), count=0)
        grouped[key]['count'] += 1
    return sorted(grouped.values(), key=lambda item: (priority.get(item['code'], 10), item['code']))


def write_delivery_report(root, board, current, issues, reason, stopped, attempts=0, stop_code=None):
    """Durable diagnostics for the worker and desktop, never accepted output."""
    stage = '导演方案' if re.search(r'^stage:\s*(root_orchestration|director_revision)\s*$', current.get('body') or '', re.M) else '最终提示词' if re.search(r'^stage:\s*final_synthesis\s*$', current.get('body') or '', re.M) else '部门交接'
    directory = root / 'kanban' / 'boards' / board
    revisions.atomic_json(directory / 'delivery-diagnostics' / (current['id'] + '.json'), {
        'schema': 'crew-delivery-diagnostic/v1', 'taskId': current['id'],
        'runId': current.get('current_run_id'), 'startedAt': current.get('started_at'),
        'updatedAt': int(time.time() * 1000), 'stage': stage,
        'stopped': stopped, 'attempts': attempts, 'issues': issues or [],
        'stopCode': stop_code or ('block_loop_detected' if stopped else None),
        'draftSaved': (directory / 'drafts' / (current['id'] + '.json')).is_file(),
        'summary': stage + ('已暂停' if stopped else '待修正') + '（'
                   + ('程序运行保护' if any(item.get('category') == 'system' for item in issues or []) else '软件交接检查')
                   + '）：' + reason,
    })


def ensure_creation_integrity(root, board):
    """Native lookup is not transactional. A scoped unique index closes the
    simultaneous camera/gaffer create race without changing Hermes source."""
    database = root / 'kanban' / 'boards' / board / 'kanban.db'
    if not database.exists():
        return  # The official board initializer has not run yet.
    with closing(sqlite3.connect(database, timeout=5)) as connection, connection:
        connection.execute("""CREATE UNIQUE INDEX IF NOT EXISTS oxlyc_crew_idempotency_v1
            ON tasks(idempotency_key)
            WHERE idempotency_key GLOB 'oxlyc-rework:*'
              OR idempotency_key GLOB 't_*:director-revision'
              OR idempotency_key GLOB 't_*:cinematographer'
              OR idempotency_key GLOB 't_*:gaffer'
              OR idempotency_key GLOB 't_*:production-designer'
              OR idempotency_key GLOB 't_*:final-synthesis'""")


def check_creation(root, board, project, args):
    """Coalesce peer conflict reports and enforce one-way department ownership."""
    worker_id = os.environ.get('HERMES_KANBAN_TASK')
    body = args.get('body') or ''
    revision = bool(re.search(r'^stage:\s*director_revision\s*$', body, re.M))
    if not worker_id and not revision:
        return {}
    database = root / 'kanban' / 'boards' / board / 'kanban.db'
    with closing(sqlite3.connect(database.resolve().as_uri() + '?mode=ro', uri=True, timeout=3)) as connection:
        connection.row_factory = sqlite3.Row
        worker = connection.execute('SELECT * FROM tasks WHERE id=?', (worker_id,)).fetchone() if worker_id else None
        if worker and worker['assignee'] in ('cinematographer', 'gaffer', 'production-designer') and not revision:
            raise ValueError('部门只能执行本岗；跨岗问题交导演统一裁决，不能互相派工')
        if revision:
            if args.get('assignee') != 'film-director' or args.get('parents'):
                raise ValueError('导演修订须是无 parents 的 film-director 根卡，避免等待已阻塞部门造成死锁')
            match = re.search(r'^source_root_task_id:\s*([\w-]+)\s*$', body, re.M)
            if not match:
                raise ValueError('导演修订必须给出 source_root_task_id')
            source_id = match[1]
            seen = set()
            cursor = source_id
            depth = 0
            while cursor:
                if cursor in seen:
                    raise ValueError('修订来源存在循环')
                seen.add(cursor)
                row = connection.execute('SELECT * FROM tasks WHERE id=?', (cursor,)).fetchone()
                if not row or row['assignee'] != 'film-director' or (row['project_id'] and row['project_id'] != project):
                    raise ValueError('修订来源不是本项目导演根卡')
                if not re.search(r'(?:stage["\s]*[:]["\s]*(?:root_orchestration|director_revision)|plan_gate:\s*director-plan/v1)', row['body'] or ''):
                    raise ValueError('source_root_task_id 不能指向最终合成卡')
                earlier = re.search(r'^source_root_task_id:\s*([\w-]+)\s*$', row['body'] or '', re.M)
                cursor = earlier[1] if earlier else None
                if cursor:
                    depth += 1
                if depth >= 2:
                    raise ValueError('已完成两轮导演修订；请阻塞并列明仍冲突的用户约束，不得继续互相派工')
            if worker and worker['id'] != source_id:
                parents = [row[0] for row in connection.execute('SELECT parent_id FROM task_links WHERE child_id=?', (worker_id,))]
                if source_id not in parents:
                    roots = [row[0] for parent in parents for row in connection.execute('SELECT parent_id FROM task_links WHERE child_id=?', (parent,))]
                    if source_id not in roots:
                        raise ValueError('只能提交当前任务依赖链中的导演冲突')
            body = re.sub(r'^revision_round:.*\n?', '', body, flags=re.M).rstrip() + f'\nrevision_round: {depth+1}'
            # Carry the uniquely proven replacement link in code. Without it an
            # obsolete pending final stayed visible forever after a new chain won.
            departments = {r[0] for r in connection.execute('SELECT t.id FROM tasks t JOIN task_links l ON l.child_id=t.id WHERE l.parent_id=? AND t.assignee IN (?,?)',
                           (source_id, 'cinematographer', 'gaffer'))}
            finals = []
            if len(departments) == 2:
                for candidate in connection.execute("SELECT id,body FROM tasks WHERE assignee IN ('film-director','oxlyc-program-assembly')"):
                    parents = {r[0] for r in connection.execute('SELECT parent_id FROM task_links WHERE child_id=?', (candidate['id'],))}
                    if parents == departments and re.search(r'^stage:\s*final_synthesis\s*$', candidate['body'] or '', re.M):
                        finals.append(candidate['id'])
            if len(finals) == 1 and not re.search(r'^source_final_task_id:', body, re.M):
                body += '\nsource_final_task_id: ' + finals[0]
            return {'idempotency_key': source_id + ':director-revision', 'body': body}
        if worker and worker['assignee'] == 'film-director':
            parents = args.get('parents') or []
            role = args.get('assignee')
            is_root = bool(re.search(r'^\s*(?:stage:\s*(?:root_orchestration|director_revision)\s*$|plan_gate:\s*director-plan/v1\s*$)', worker['body'] or '', re.M))
            creative = final_units.program_assembly.marked(worker['body'])
            if creative and re.search(r'^timing_owner:\s*dp-final-timing/v1\s*$', worker['body'] or '', re.M) and not re.search(r'^timing_owner:', body, re.M):
                body = body.rstrip() + '\ntiming_owner: dp-final-timing/v1'
            if creative and role in ('cinematographer', 'gaffer', 'film-director', 'oxlyc-program-assembly') and not final_units.program_assembly.marked(body):
                body = body.rstrip() + '\ncreative_workflow: director-acting-dp/v1'
            def valid_department(dept_id, dept_role):
                direct = {row[0] for row in connection.execute('SELECT parent_id FROM task_links WHERE child_id=?', (dept_id,))}
                if not creative or dept_role != 'cinematographer':
                    return direct == {worker_id}
                actors = direct - {worker_id}
                if worker_id not in direct or len(actors) != 1:
                    return False
                actor_id = next(iter(actors))
                actor = connection.execute('SELECT assignee,project_id FROM tasks WHERE id=?', (actor_id,)).fetchone()
                return bool(actor and actor['assignee'] == 'gaffer' and actor['project_id'] in (None, '', project)
                            and valid_department(actor_id, 'gaffer'))
            if role in ('cinematographer', 'gaffer', 'production-designer'):
                valid = parents == [worker_id]
                if creative and role == 'cinematographer':
                    actor_ids = [p for p in parents if p != worker_id]
                    actor = connection.execute('SELECT assignee,project_id FROM tasks WHERE id=?', (actor_ids[0],)).fetchone() if len(actor_ids) == 1 else None
                    valid = len(parents) == 2 and worker_id in parents and bool(actor and actor['assignee'] == 'gaffer'
                        and actor['project_id'] in (None, '', project) and valid_department(actor_ids[0], 'gaffer'))
                if not is_root or not valid:
                    raise ValueError('部门卡只能依赖当前导演根卡；最终合成卡不可重派部门，须先创建导演修订')
                return {'idempotency_key': worker_id + ':' + role, 'body': body}
            if role in (('film-director', 'oxlyc-program-assembly') if creative else ('film-director',)) and re.search(r'^stage:\s*final_synthesis\s*$', body, re.M):
                video = bool(re.search(r'^task_kind:\s*video_prompt\s*$', worker['body'] or '', re.M))
                if video:
                    # Old dispatch prose may list the root and parallel art too.
                    # Verify all supplied edges, then retain the two real handoffs.
                    parents = [parent for parent in parents if parent != worker_id]
                if not is_root or not parents or worker_id in parents:
                    raise ValueError('最终合成必须等待真实部门卡，不能直接依赖导演根卡')
                for parent in parents:
                    department = connection.execute('SELECT assignee FROM tasks WHERE id=?', (parent,)).fetchone()
                    direct = [row[0] for row in connection.execute('SELECT parent_id FROM task_links WHERE child_id=?', (parent,))]
                    if not department or department['assignee'] not in ('cinematographer', 'gaffer', 'production-designer') or not valid_department(parent, department['assignee']):
                        raise ValueError('最终合成只能依赖当前根卡派出的本轮部门卡，禁止混用旧版本')
                if video:
                    parents = [parent for parent in parents
                               if connection.execute('SELECT assignee FROM tasks WHERE id=?', (parent,)).fetchone()[0] != 'production-designer']
                    roles = [connection.execute('SELECT assignee FROM tasks WHERE id=?', (parent,)).fetchone()[0] for parent in parents]
                    if sorted(roles) != ['cinematographer', 'gaffer']:
                        raise ValueError('视频最终合成只依赖本轮摄影和灯光卡，美术独立交付')
                source_final = re.search(r'^source_final_task_id:\s*([\w-]+)\s*$', worker['body'] or '', re.M)
                if source_final and not re.search(r'^source_final_task_id:', body, re.M):
                    body = body.rstrip() + '\nsource_final_task_id: ' + source_final[1]
                return {'idempotency_key': worker_id + ':final-synthesis', 'body': body, 'parents': parents}
            if is_root:
                raise ValueError('导演根卡只能派发摄影、灯光、美术和标记 stage: final_synthesis 的最终合成卡，不能用导演草稿卡替代部门')
    return {}


def check_completion(root, board, project, args, session_id, expected_draft_version=None):
    with quality.soft_validation() as warnings:
        checked = _check_completion(root, board, project, args, session_id, expected_draft_version)
        if checked and checked.get('action') == 'modify' and warnings:
            metadata = checked['args']['metadata']
            combined = metadata.setdefault('delivery_warnings', [])
            for warning in warnings:
                if warning not in combined:
                    combined.append(warning)
            result = json.loads(checked['args']['result'])
            if result.get('schema') == 'final-video-prompts/v3':
                notices = result.setdefault('delivery_warnings', [])
                for warning in warnings:
                    if warning['message'] not in notices:
                        notices.append(warning['message'])
                checked['args']['result'] = json.dumps(result, ensure_ascii=False, allow_nan=False)
            save_submission_draft(root, board, args['task_id'], result, metadata)
        return checked


def _check_completion(root, board, project, args, session_id, expected_draft_version=None):
    database = root / 'kanban' / 'boards' / board / 'kanban.db'
    with closing(sqlite3.connect(database.resolve().as_uri() + '?mode=ro', uri=True, timeout=3)) as connection:
        connection.row_factory = sqlite3.Row
        row = connection.execute('SELECT * FROM tasks WHERE id=?', (args['task_id'],)).fetchone()
        if not row:
            raise ValueError('当前任务不存在')
        current = dict(row)
        body = current.get('body') or ''
        raw = args.get('result')
        structured = isinstance(raw, dict) and raw or {}
        recognized = structured.get('schema') in ('production-design-canvas/v1', 'production-design-canvas/v2', 'cinematography-handoff/v2', 'lighting-handoff/v2', 'performance-handoff/v2', 'final-video-prompts/v2', 'final-video-prompts/v3', 'final-prompt/v1')
        department = False
        if current.get('assignee') in ('cinematographer', 'gaffer', 'production-designer'):
            department = bool(re.search(r'^\s*(?:department_projection:|stage:\s*(?:cinematography_department|lighting_department|department_work))', body, re.M))
            if not department:
                department = any(re.search(r'^\s*(?:stage:\s*(?:root_orchestration|director_revision)|plan_gate:\s*director-plan/v1)', r[0] or '', re.M)
                    for r in connection.execute('SELECT p.body FROM tasks p JOIN task_links l ON p.id=l.parent_id WHERE l.child_id=?', (current['id'],)))
        if not recognized and not department and not re.search(r'^\s*(?:stage:\s*(?:root_orchestration|director_revision|final_synthesis)|plan_gate:\s*director-plan/v1)', body, re.M):
            return None
        # A worker cannot finish a different task or borrow its identity.
        worker_task = os.environ.get('HERMES_KANBAN_TASK')
        if worker_task and worker_task != current['id']:
            raise ValueError('只能提交当前领取的任务')
        if isinstance(raw, str) and raw.lstrip().startswith('{'):
            try:
                raw = json.loads(raw)
            except (TypeError, ValueError, json.JSONDecodeError):
                raise ValueError('请提交 JSON 对象 result，程序负责序列化') from None
        if not isinstance(raw, dict):
            hint = ''
            if re.search(r'^\s*stage:\s*final_synthesis\s*$', body, re.M):
                try:
                    hint = revisions._final_patch_recipe(root / 'kanban' / 'boards' / board, current['id'])[1]
                except Exception:
                    hint = '最终卡请提交 {"schema":"crew-draft-patch/v1","draft_version":"<当前草稿>","changes":[]}。'
            raise ValueError('请提交 JSON 对象 result，程序负责序列化。' + hint)
        metadata = args.get('metadata') or {}
        if not isinstance(metadata, dict):
            raise ValueError('metadata 必须是 JSON 对象')
        final_task = bool(re.search(r'^\s*stage:\s*final_synthesis\s*$', body, re.M))
        raw, metadata = revisions.resolve_final_submission(root / 'kanban' / 'boards' / board, current['id'], raw, metadata, final_task=final_task)
        # Legacy assembler normalization must not conceal invalid authored fields.
        validation_raw = copy.deepcopy(raw)
        if final_units.program_assembly.marked(body) and current['assignee'] == 'film-director' and not final_task:
            raw = final_units.program_assembly.normalize_director_plan(raw)
        saved = save_submission_draft(root, board, current['id'], raw, metadata, expected_version=expected_draft_version)
        try:
            if current['assignee'] == 'production-designer':
                asset_spec = importlib.util.spec_from_file_location('oxlyc_crew_assets', Path(__file__).with_name('crew_assets.py'))
                assets = importlib.util.module_from_spec(asset_spec)
                asset_spec.loader.exec_module(assets)
                assets.validate_asset_delivery(raw)
            if final_units.program_assembly.marked(body) and current['assignee'] != 'production-designer':
                assembly = final_units.program_assembly
                if final_task:
                    base, source_metadata = final_units._source_package(connection, {'task_id': current['id'], 'project': project}, current)
                    for key in ('schema', 'shots', 'script_title', 'first_actor'):
                        if raw.get(key) != base.get(key):
                            raise ValueError('程序组装外壳与真实来源不一致：' + key)
                    units = (raw.get('variants') or {}).get(quality.variant_key(raw))
                    root_plan = assembly.timed_from_sources(connection, source_metadata, project, final_units.source_record)
                    if assembly.dp_timing.owns_timing(root_plan):
                        planned_units = root_plan['prompt_plan']['units']
                    else:
                        _, _, planned_units = assembly.validate_plan(root_plan, final_units.seconds)
                    if not isinstance(units, list) or [u.get('shot_ids') for u in units] != [u['shot_ids'] for u in planned_units]:
                        raise ValueError('成品分组必须与本轮最终镜头计划一致')
                    for unit in units:
                        expected = assembly.from_sources(connection, source_metadata, project, final_units.source_record, final_units.seconds, unit['shot_ids'])
                        if unit.get('prompt') != expected:
                            quality.creative_difference('最新成品正文与岗位源数据组装结果不同，保留最新可解析正文并提醒')
                elif current['assignee'] == 'film-director':
                    if (re.search(r'^prompt_template_schema:\s*video-prompt-template/v2\s*$', body, re.M)
                            and 'prompt_template' not in (raw.get('brief') or {})):
                        raise ValueError('新导演方案缺少按目录创作的 prompt_template 栏目')
                    assembly.validate_plan(raw.get('brief') or {}, final_units.seconds)
                else:
                    root_id = raw.get('root_task_id')
                    root_row = connection.execute('SELECT * FROM tasks WHERE id=?', (root_id,)).fetchone()
                    if not root_row:
                        raise ValueError('缺少真实导演来源')
                    brief = final_units.source_record(root_row, project)['brief']
                    acting = None
                    if current['assignee'] == 'cinematographer':
                        rows = list(connection.execute("SELECT p.* FROM tasks p JOIN task_links l ON p.id=l.parent_id WHERE l.child_id=? AND p.assignee='gaffer'", (current['id'],)))
                        if len(rows) != 1:
                            raise ValueError('摄影缺少唯一表演依赖')
                        acting = final_units.source_record(rows[0], project)
                    assembly.validate_handoff(brief, raw, current['assignee'], final_units.seconds, acting)
                    if current['assignee'] == 'gaffer':
                        assembly.validate_dialogue(brief, raw)
        except ValueError as exc:
            issue = dict(code='creative_source_contract', path='result.brief' if current['assignee'] == 'film-director' and not final_task else 'result', message=str(exc))
            write_delivery_report(root, board, current, [issue], str(exc), False)
            return {'action': 'block', 'message': 'OXLYC 交付检查：' + str(exc)
                    + '。草稿已保留；只修对应字段，不重写剧情、不搜索应用源码。'
                    + (draft_receipt(current['id'], saved) if saved else '')}
        if worker_task and current.get('status') == 'done':
            raise ValueError('本卡已完成，不能重复 complete；新候选已保存为草稿。请按导演修订/用户返工流程登记新改动，不使用终端回填正式结果。')
        try:
            revisions.require_review(root / 'kanban' / 'boards' / board, connection, current, session_id)
        except ValueError as exc:
            # Reviewing new feedback does not roll back the candidate already
            # saved above. Return its version without spending a repair attempt.
            return {'action': 'block', 'message': str(exc) + (draft_receipt(current['id'], saved) if saved else '')}
        # Fetch only the immutable dependency closure and director dispatch map,
        # not every historical delivery in the project.
        pending = [current['id']]
        tasks = {}
        while pending:
            task_id = pending.pop()
            if task_id in tasks:
                continue
            if len(tasks) >= 256:
                raise ValueError('依赖图过大或存在异常修订链，请报告系统问题')
            row = connection.execute('SELECT * FROM tasks WHERE id=?', (task_id,)).fetchone()
            if not row:
                continue
            task = dict(row)
            if task.get('project_id') and task['project_id'] != project:
                raise ValueError('依赖引用了其他项目')
            parents = [r[0] for r in connection.execute('SELECT parent_id FROM task_links WHERE child_id=?', (task_id,))]
            task['parents'] = parents
            runs = [dict(r) for r in connection.execute('SELECT * FROM task_runs WHERE task_id=? ORDER BY id DESC LIMIT 1', (task_id,))]
            task['runs'] = runs
            tasks[task_id] = task
            pending.extend(parents)
            if task_id == current['id'] and task.get('assignee') == 'film-director' and re.search(
                    r'^stage:\s*(root_orchestration|director_revision)\s*$', task.get('body') or '', re.M):
                # Actual direct edges, not a model-authored lookup map, are the
                # source for the existing missing-metadata normalization.
                pending.extend(r[0] for r in connection.execute(
                    "SELECT c.id FROM tasks c JOIN task_links l ON c.id=l.child_id WHERE l.parent_id=? "
                    "AND c.assignee IN ('cinematographer','gaffer','production-designer')", (task_id,)))
            if task.get('assignee') in ('cinematographer', 'gaffer', 'production-designer'):
                pending.extend(r[0] for r in connection.execute('SELECT child_id FROM task_links WHERE parent_id=?', (task_id,)))
            info = metadata if task_id == current['id'] else json.loads((runs[0].get('metadata') if runs else None) or '{}')
            if isinstance(info, dict):
                mapping = info.get('department_task_map')
                if isinstance(mapping, dict):
                    pending.extend(value for value in mapping.values() if isinstance(value, str))
                root_id = info.get('root_task_id')
                if isinstance(root_id, str):
                    pending.append(root_id)
    try:
        config = json.loads(Path(__file__).with_name('crew-gate-runtime.json').read_text(encoding='utf-8'))
        if not isinstance(config, dict):
            raise ValueError('gate runtime config unavailable')
        executable = config.get('nodeExecutable', '')
        if not Path(executable).is_absolute() or not Path(executable).is_file():
            raise ValueError('node runtime missing')
        payload = dict(taskId=current['id'], tasks=list(tasks.values()), result=validation_raw, metadata=metadata, workerSessionId=session_id)
        environment = dict(os.environ, ELECTRON_RUN_AS_NODE='1')
        completed = subprocess.run([executable, str(Path(__file__).with_name('crew-gate.cjs'))],
            input=json.dumps(payload, ensure_ascii=False), text=True, encoding='utf-8', errors='strict',
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=20, shell=False, env=environment,
            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        if completed.returncode or len(completed.stdout) > 16_000_000:
            raise ValueError('gate process unavailable')
        checked = json.loads(completed.stdout)
        if not isinstance(checked, dict) or not isinstance(checked.get('ok'), bool):
            raise ValueError('gate response unavailable')
        if checked['ok'] and (not isinstance(checked.get('result'), dict) or not isinstance(checked.get('metadata'), dict)):
            raise ValueError('gate result unavailable')
        if not checked['ok'] and (not isinstance(checked.get('issues'), list) or not all(isinstance(item, dict) for item in checked['issues'])):
            raise ValueError('gate issues unavailable')
    except (OSError, ValueError, TypeError, subprocess.TimeoutExpired):
        reason = '交付检查组件不可用。' + ('草稿已保留。' if saved else '草稿保存失败，请检查项目目录写入权限。') + '请重启 oxlyc 加载匹配版本，再恢复原任务；不要重写创作或重派部门。'
        park_delivery_run(root, board, current, reason, kind='capability')
        return {'action': 'block', 'message': reason + (draft_receipt(current['id'], saved, stopped=True) if saved else '')}
    if not checked.get('ok'):
        issues = [item for item in checked.get('issues', []) if item.get('category') != 'warning']
        # Gate said not-ok but returned only warnings / empty list: never surface "[]"
        # to the worker (Hermes truncates long tool errors; empty JSON looks like no clue).
        issues = ensure_delivery_issues(issues)
        if not saved:
            reason = '提交未通过，且草稿保存失败。请修复项目目录写入后恢复原任务；未标记完成，不重派部门。'
            park_delivery_run(root, board, current, reason, kind='capability')
            return {'action': 'block', 'message': reason}
        if any(item.get('category') == 'system' for item in issues):
            reason = '交付检查发生系统错误，草稿已保留；恢复检查组件后继续原任务，不重写内容。\n' + format_delivery_issues(issues)
            park_delivery_run(root, board, current, reason, kind='capability')
            return {'action': 'block', 'message': reason + draft_receipt(current['id'], saved, stopped=True)}
        delivery_first = any(re.search(r'^delivery_policy:\s*delivery-first/v1\s*$', task.get('body') or '', re.M)
                             for task in tasks.values())
        if delivery_first and limit_delivery_repair(root, board, current, issues):
            return {'action': 'block', 'message': '本轮局部纠错已停止，任务尚未完成；草稿已保留，后续依赖任务正在等待。'
                '请将下列具体原因告知用户，不能只说“校验未通过”。不得再次 complete、重新派工或修改数据库。\n'
                + current.get('_oxlyc_repair_reason', format_delivery_issues(issues))
                + draft_receipt(current['id'], saved, stopped=True)}
        # Put compact human-readable issues BEFORE the receipt. Hermes truncates long
        # tool errors; dumping raw focused JSON after a long receipt made agents see [].
        focused = focus_delivery_issues(issues)
        readable = format_delivery_issues(issues)
        try:
            write_delivery_report(root, board, current, issues,
                '交付未通过\n' + readable, False, 0)
        except OSError:
            pass
        compact = compact_delivery_issue_codes(issues)
        return {'action': 'block', 'message': 'OXLYC 交付检查：任务尚未完成。修正以下字段后在同一任务重交；'
            '父级 brief 或剧情冲突交导演裁决，不得重派相同任务，不得搜索应用源码。\n'
            + (f"本轮剩余 {current['_oxlyc_repairs_remaining']} 次局部修正；只有解决了已指出的问题才继续。\n" if '_oxlyc_repairs_remaining' in current else '')
            + readable + '\n'
            + (f'其余 {len(focused)-8} 类问题将在上述问题修正后复查；完整明细见本卡 delivery-diagnostics。\n' if len(focused) > 8 else '完整明细见本卡 delivery-diagnostics。\n')
            + (draft_receipt(current['id'], saved) if saved else '')
            + json.dumps(compact, ensure_ascii=False)}
    # Guarantee publishable artifacts: current draft pointer stays the full package
    # (not a patch/receipt). Hermes still writes task.result from the modified args.
    save_submission_draft(root, board, current['id'], checked['result'], checked['metadata'])
    return {'action': 'modify', 'args': {'result': json.dumps(checked['result'], ensure_ascii=False, allow_nan=False), 'metadata': checked['metadata']}}
