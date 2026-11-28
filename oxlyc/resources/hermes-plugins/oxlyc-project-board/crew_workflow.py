"""Bounded work-in-progress storage and runtime protection, owned by OXLYC.

No creative inference, native task completion, or provider request is performed here.
"""
from contextlib import closing
import copy
import hashlib
import importlib.util
import json
import logging
import os
from pathlib import Path
import re
import sqlite3
from types import SimpleNamespace

_spec = importlib.util.spec_from_file_location('oxlyc_workflow_revisions', Path(__file__).with_name('crew_revisions.py'))
revisions = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(revisions)
_checkpoint_spec = importlib.util.spec_from_file_location('oxlyc_checkpoint', Path(__file__).with_name('crew_checkpoint.py'))
checkpoint = importlib.util.module_from_spec(_checkpoint_spec)
_checkpoint_spec.loader.exec_module(checkpoint)
_input_spec = importlib.util.spec_from_file_location('oxlyc_workflow_input', Path(__file__).with_name('crew_input.py'))
inputs = importlib.util.module_from_spec(_input_spec)
_input_spec.loader.exec_module(inputs)
_response_spec = importlib.util.spec_from_file_location('oxlyc_tool_response', Path(__file__).with_name('crew_tool_response.py'))
tool_response = importlib.util.module_from_spec(_response_spec)
_response_spec.loader.exec_module(tool_response)
_final_spec = importlib.util.spec_from_file_location('oxlyc_workflow_final', Path(__file__).with_name('crew_final.py'))
final_units = importlib.util.module_from_spec(_final_spec)
_final_spec.loader.exec_module(final_units)
_camera_spec = importlib.util.spec_from_file_location('oxlyc_workflow_camera', Path(__file__).with_name('crew_camera.py'))
camera_sections = importlib.util.module_from_spec(_camera_spec)
_camera_spec.loader.exec_module(camera_sections)

DELIVERY_FIRST_GUIDANCE = ('平台交付协议：acting_direction、coverage_plan、director_shot_plan、lighting_beats 是可选辅助表；'
    '旧模板或模型派工写“必须齐全”不构成门禁要求。导演默认把实际表演、必见细节和声音意图写入必要的 performance_blocks、cut_plan 与岗位说明，'
    '不重复扩成多套证明表。用户明确要求的内容仍完整保留；已有有效方案直接复用。director-acting-dp/v1 的导演/表演/摄影均用 kanban_save_draft 保存结构化数据，最终卡由应用程序自动读取正式交接并组装验收，不启动模型；历史摄影卡仍可用 kanban_save_camera_section，'
    '草稿最后统一验收，不读应用源码、不编写检查脚本。')


def worker_context(root):
    board = os.environ.get('HERMES_KANBAN_BOARD', '')
    task_id = os.environ.get('HERMES_KANBAN_TASK', '')
    run = os.environ.get('HERMES_KANBAN_RUN_ID', '')
    if not re.fullmatch(r'oxlyc-[0-9a-f]{20}', board) or not re.fullmatch(r'[\w-]{1,128}', task_id) or not run.isdigit():
        return None
    directory = root / 'kanban' / 'boards' / board
    meta = json.loads((directory / 'board.json').read_text(encoding='utf-8'))
    project = meta.get('project_id', '')
    if not project or board != 'oxlyc-' + hashlib.sha256(project.encode()).hexdigest()[:20]:
        raise ValueError('项目看板归属不匹配')
    return dict(board=board, task_id=task_id, run_id=int(run), directory=directory, project=project, workdir=meta.get('default_workdir'))


def preparation_path(ctx):
    return ctx['directory'] / 'submission-attempts' / f"{ctx['task_id']}-{ctx['run_id']}.preparation.json"


IDLE_REQUEST_LIMIT = 24


def idle_request_limit(root, ctx, task, state=None):
    if state is None:
        file = ctx['directory'] / 'submission-attempts' / f"{ctx['task_id']}-{ctx['run_id']}.model-progress.json"
        state = json.loads(file.read_text(encoding='utf-8')) if file.exists() else {}
    if state.get('content_versions'):
        return IDLE_REQUEST_LIMIT  # Repeated reads cannot buy unlimited requests.
    file = preparation_path(ctx)
    prepared = json.loads(file.read_text(encoding='utf-8')) if file.exists() else {}
    return IDLE_REQUEST_LIMIT + len(prepared.get('reads', [])) + len(prepared.get('input_pages', []))


CREATION_TOOLS = frozenset({
    'kanban_save_draft', 'kanban_save_prompt_unit', 'kanban_save_camera_section',
    'kanban_complete', 'kanban_create', 'kanban_update_dispatch', 'kanban_adopt_department_source',
})
IDLE_TOOLS = frozenset({
    'kanban_show', 'kanban_read_input', 'kanban_read_result', 'skill_view',
    'wiki_index', 'wiki_search', 'wiki_read_page', 'read_file', 'tool_describe',
})


def record_tool_ratio(ctx, tool_name):
    """Best-effort creation/idle counters for diagnostics. Never blocks the worker."""
    try:
        if tool_name not in CREATION_TOOLS and tool_name not in IDLE_TOOLS:
            return
        file = ctx['directory'] / 'submission-attempts' / f"{ctx['task_id']}-{ctx['run_id']}.model-progress.json"
        state = json.loads(file.read_text(encoding='utf-8')) if file.exists() else {}
        key = 'creation_tools' if tool_name in CREATION_TOOLS else 'idle_tools'
        counts = dict(state.get('tool_ratio') or {})
        counts[key] = int(counts.get(key) or 0) + 1
        counts['last_tool'] = tool_name
        state['tool_ratio'] = counts
        revisions.atomic_json(file, state)
    except (OSError, ValueError, TypeError, KeyError):
        pass


def record_workflow_progress(root, tool_name, args, result):
    """Count distinct successful dispatch work, never reads or repeat receipts."""
    if tool_name not in ('kanban_create', 'kanban_update_dispatch'):
        return
    ctx = worker_context(root)
    if not ctx:
        return
    data = json.loads(result) if isinstance(result, str) else result
    if not isinstance(data, dict) or data.get('ok') is not True or data.get('error'):
        return
    task_id = data.get('task_id')
    if not isinstance(task_id, str) or not re.fullmatch(r'[\w-]{1,128}', task_id) or task_id == ctx['task_id']:
        return
    with closing(sqlite3.connect((ctx['directory'] / 'kanban.db').as_uri() + '?mode=ro', uri=True)) as conn:
        current_worker(conn, ctx)
        if not conn.execute('SELECT id FROM tasks WHERE id=?', (task_id,)).fetchone():
            return
    if tool_name == 'kanban_update_dispatch':
        version = data.get('body_version')
        if not version or version == args.get('body_version'):
            return
    else:
        version = ''
    key = revisions.digest([tool_name, task_id, version])
    file = ctx['directory'] / 'submission-attempts' / f"{ctx['task_id']}-{ctx['run_id']}.model-progress.json"
    state = json.loads(file.read_text(encoding='utf-8')) if file.exists() else {}
    seen = state.get('workflow_progress_keys', [])
    if key not in seen:
        state['workflow_progress_keys'] = (seen + [key])[-128:]
        state['idle_requests'] = 0
        revisions.atomic_json(file, state)


def record_preparation(root, tool_name, args, result):
    """Only successful, unique reads earn bounded initial preparation credit.
    Store hashes, not document bodies; SQLite serializes parallel read receipts.
    Same-hash skill_view/show never extends the credit list (or idle budget).
    Director root and cin/gaffer/PD handoff workers share this accounting.
    This is preparation, not a saved creative result or a reason to mark done.
    """
    if tool_name not in ('kanban_show', 'kanban_read_input', 'kanban_read_result', 'skill_view', 'wiki_index', 'wiki_read_page', 'read_file'):
        return
    ctx = worker_context(root)
    if not ctx:
        return
    data = json.loads(result) if isinstance(result, str) else result
    if not isinstance(data, dict) or data.get('error') or data.get('ok') is False or data.get('success') is False:
        return
    with closing(sqlite3.connect((ctx['directory'] / 'kanban.db').as_uri() + '?mode=rw', uri=True, timeout=3)) as conn:
        conn.execute('BEGIN IMMEDIATE')
        task = current_worker(conn, ctx)
        facts = checkpoint.task_facts(task)
        assignee = task.get('assignee')
        director_prep = (assignee == 'film-director' and facts['stage'] == 'root_orchestration'
                         and facts['task_kind'] == 'video_prompt')
        dept_prep = (assignee in ('cinematographer', 'gaffer', 'production-designer')
                     and facts['stage'] in ('department_handoff', 'department_work')
                     and facts['task_kind'] == 'video_prompt')
        if not director_prep and not dept_prep:
            return
        draft = revisions.draft_path(ctx['directory'], ctx['task_id'])
        if draft.exists() and checkpoint.content_digest(json.loads(draft.read_text(encoding='utf-8'))):
            return
        file = preparation_path(ctx)
        value = json.loads(file.read_text(encoding='utf-8')) if file.exists() else {'reads': [], 'input_pages': []}
        bucket, limit = 'reads', (12 if director_prep else 6)
        if tool_name == 'kanban_read_input':
            source = inputs.task_snapshot(root, ctx['project'], ctx.get('workdir'), task.get('body') or '')
            offset = data.get('offset')
            if (not source or type(offset) is not int or offset < 0 or offset >= len(source['text']) or offset % 8000
                    or data.get('version') != source['textHash'] or data.get('text') != source['text'][offset:offset+8000]):
                return
            content = [source['textHash'], offset]
            bucket, limit = 'input_pages', (len(source['text']) + 7999) // 8000
        elif tool_name == 'kanban_show':
            shown = data.get('task') or {}
            if shown.get('id') != ctx['task_id']:
                return
            content = shown.get('body')
        else:
            content = data.get('content') or data.get('index')
        if not content:
            return
        identity = revisions.digest([tool_name, content])
        if identity not in value[bucket] and len(value[bucket]) < limit:
            value[bucket].append(identity)
            revisions.atomic_json(file, value)
        conn.commit()


def current_worker(connection, ctx):
    connection.row_factory = sqlite3.Row
    row = connection.execute('SELECT * FROM tasks WHERE id=?', (ctx['task_id'],)).fetchone()
    if not row or row['status'] != 'running' or row['current_run_id'] != ctx['run_id']:
        raise ValueError('任务已停止或运行批次已变化；未保存、未发起模型请求')
    if row['project_id'] and row['project_id'] != ctx['project']:
        raise ValueError('任务不属于当前项目')
    return dict(row)


def apply_changes(value, changes):
    """Explicit replacement/append, never concatenate prose or infer schema fields."""
    if not isinstance(changes, list) or not 1 <= len(changes) <= 32:
        raise ValueError('每次保存 1–32 个字段，长数组分批向 /- 追加')
    value = copy.deepcopy(value)
    forbidden = {'__proto__', 'prototype', 'constructor', 'worker_session_id'}
    for change in changes:
        if not isinstance(change, dict) or set(change) != {'path', 'value'}:
            raise ValueError('保存项只能包含 path/value')
        pointer = change['path']
        if not isinstance(pointer, str) or not re.fullmatch(r'/(result|metadata)(/[A-Za-z0-9_-]+)+', pointer):
            raise ValueError('只允许 /result/字段 或 /metadata/字段，数组追加用 /-')
        parts = pointer[1:].split('/')
        if any(part in forbidden for part in parts):
            raise ValueError('不得改写运行证据或特殊字段')
        parent = value
        for part in parts[:-1]:
            if isinstance(parent, dict) and part in parent:
                parent = parent[part]
            elif isinstance(parent, list) and part.isdigit() and str(int(part)) == part and int(part) < len(parent):
                parent = parent[int(part)]
            else:
                raise ValueError('父字段不存在，请先保存其空对象或空数组：' + pointer)
        key = parts[-1]
        if isinstance(parent, dict) and key != '-':
            parent[key] = change['value']
        elif isinstance(parent, list) and key == '-':
            parent.append(change['value'])
        elif isinstance(parent, list) and key.isdigit() and str(int(key)) == key and int(key) < len(parent):
            parent[int(key)] = change['value']
        else:
            raise ValueError('字段路径不存在：' + pointer)
    return value


def save_progress(root, args):
    return mutate_progress(root, args, lambda value, *_: apply_changes(value, args.get('changes')))


def mutate_progress(root, args, transform, identical_ok=False):
    """Shared project/run lock, CAS and atomic publication for both save APIs.

    Typed saves may acknowledge an identical retry, never overwrite a newer
    value. The transformation is local and cannot execute model/tool requests.
    """
    ctx = worker_context(root)
    if not ctx or args.get('task_id', ctx['task_id']) != ctx['task_id'] or args.get('board', ctx['board']) != ctx['board']:
        raise ValueError('分段草稿只能由本项目当前任务保存')
    if 'draft_version' not in args or not isinstance(args['draft_version'], str):
        raise ValueError('首次保存 draft_version 传空字符串；后续使用上次成功回执的 version')
    if len(json.dumps(args, ensure_ascii=False, allow_nan=False)) > 24000:
        raise ValueError('本次内容过长，请按 CUT 或提示词单元分批保存，每批不超过 24000 字符')
    database = ctx['directory'] / 'kanban.db'
    # Native SQLite lock serializes parallel tool calls and checks the run before
    # publishing the latest draft. A stale retry cannot append the same CUT twice.
    with closing(sqlite3.connect(database.as_uri() + '?mode=rw', uri=True, timeout=5)) as connection:
        connection.execute('BEGIN IMMEDIATE')
        try:
            task = current_worker(connection, ctx)
            file = revisions.draft_path(ctx['directory'], ctx['task_id'])
            value = json.loads(file.read_text(encoding='utf-8')) if file.exists() else {'result': {}, 'metadata': {}}
            version = revisions.digest(value) if file.exists() else ''
            if not identical_ok and args['draft_version'] != version:
                raise ValueError('草稿版本已变化，未覆盖或重复追加；先 kanban_read_result(draft=true) 核对最新内容')
            candidate = transform(copy.deepcopy(value), ctx, task, connection)
            identical = candidate == value
            if args['draft_version'] != version and not (identical_ok and identical):
                raise ValueError('草稿版本已变化，未覆盖或重复追加；先 kanban_read_result(draft=true) 核对最新内容')
            value = candidate
            if len(json.dumps(value, ensure_ascii=False, allow_nan=False)) > 4_000_000:
                raise ValueError('草稿超过 400 万字符，请检查是否重复追加了整包')
            if not identical or not file.exists():
                version = revisions.save_draft(ctx['directory'], ctx['task_id'], value)
            connection.commit()
        except BaseException:
            connection.rollback()
            raise
    return dict(ok=True, provisional=True, task_id=ctx['task_id'], version=version,
                checkpoint=checkpoint.next_step(task, value),
                already_saved=identical,
                saved_paths=[item['path'] for item in args.get('changes', [])],
                complete_result={'schema': 'crew-draft-patch/v1', 'draft_version': version, 'changes': []},
                instruction='已保存未验收草稿，不是任务完成。继续按此 version 保存下一小段；全部写完后，将 complete_result 原样放入 kanban_complete.result，省略 metadata，执行完整验收。')


SAVE_SCHEMA = {'name': 'kanban_save_draft',
    'description': '分段保存导演根方案或部门交接。最终视频改用 kanban_save_prompt_unit 逐条保存完整提示词，不在这里手写最终包。首次 draft_version=""，后续用回执 version；重试先读当前草稿避免重复追加。仅保存，不标记完成、不交给下游；最后用回执 complete_result 调用 kanban_complete，仍执行完整验收。',
    'parameters': {'type': 'object', 'properties': {
        'draft_version': {'type': 'string'},
        'changes': {'type': 'array', 'minItems': 1, 'maxItems': 32, 'items': {'type': 'object', 'properties': {
            'path': {'type': 'string', 'description': '/result/字段 或 /metadata/字段；数组追加 /result/cuts/-，数组修改 /result/cuts/0。先创建父对象/数组。'},
            'value': {},
        }, 'required': ['path', 'value'], 'additionalProperties': False}},
    }, 'required': ['draft_version', 'changes']}}


def task_sources(root, board, task):
    """Give model-written dispatches authoritative parent pointers, not another summary."""
    with closing(sqlite3.connect((root / 'kanban' / 'boards' / board / 'kanban.db').as_uri() + '?mode=ro', uri=True)) as conn:
        rows = conn.execute('SELECT p.id,p.result,p.status,p.assignee FROM tasks p JOIN task_links l ON p.id=l.parent_id WHERE l.child_id=?', (task['id'],)).fetchall()
    sources = []
    for task_id, raw, status, role in rows:
        if status != 'done' or not raw:
            continue
        try:
            value = json.loads(raw)
        except (ValueError, TypeError):
            continue
        if not isinstance(value, dict):
            continue
        brief = value.get('brief', value)
        fields = ['blocking_plan', 'cut_plan', 'performance_blocks', 'director_constraints', 'director_shot_plan', 'lighting_beats', 'prompt_plan', 'dramatic_context', 'cuts', 'continuity_locks', 'performance_source_task_id']
        prefix = '/brief/' if 'brief' in value else '/'
        sources.append(dict(task_id=task_id, role=role, tool='kanban_read_result',
            version=revisions.digest(value),
            critical_sections=[prefix + name for name in fields if name in brief] if isinstance(brief, dict) else [],
            instruction='这是依赖链正式结果。派工投影未列出某字段不代表原始计划没有。先按职责读取所需 section 全部页面，再判断缺失或冲突；不得搜索其他项目。'))
    return sources


def observe_model_progress(root, finish_reason=None, **kwargs):
    """Two unusable responses without a saved increment stop this run.
    Called once at the public execution boundary, BEFORE Hermes' retry checks.
    post_api_request is too late: truncated responses can skip that hook entirely.
    Never inspect or persist model reasoning or request payloads here."""
    ctx = worker_context(root)
    if not ctx:
        return
    with closing(sqlite3.connect((ctx['directory'] / 'kanban.db').as_uri() + '?mode=ro', uri=True)) as conn:
        task = current_worker(conn, ctx)
    if not is_video_task(task):
        return
    file = ctx['directory'] / 'submission-attempts' / f"{ctx['task_id']}-{ctx['run_id']}.model-progress.json"
    state = json.loads(file.read_text(encoding='utf-8')) if file.exists() else {}
    draft = revisions.draft_path(ctx['directory'], ctx['task_id'])
    version = checkpoint.delivery_progress_digest(json.loads(draft.read_text(encoding='utf-8'))) if draft.exists() else ''
    seen = state.get('content_versions', [])
    progressed = bool(version and version not in seen)
    count = 0 if progressed else state.get('length_failures', 0)
    if finish_reason is None:
        return  # Unknown response shapes are not evidence of successful progress.
    invalid = kwargs.get('tool_arguments_status') == 'invalid_or_incomplete'
    # A truncated tool call also has incomplete arguments. Attribute that case to
    # the output limit so the recovery instruction describes the actual cause.
    length = finish_reason in ('length', 'max_tokens', 'max_output_tokens')
    count = count + 1 if length else 0
    formats = ((0 if progressed else state.get('format_failures', 0)) + 1) if invalid else 0
    failures = ((0 if progressed else state.get('unusable_responses', state.get('length_failures', 0))) + 1) if length or invalid else 0
    idle = 0 if progressed else state.get('idle_requests', 0) + 1
    if progressed:
        seen = (seen + [version])[-64:]
    progress = dict(state, length_failures=count, format_failures=formats, unusable_responses=failures,
                    draft_version=version, content_versions=seen, idle_requests=idle)
    if isinstance(state.get('tool_ratio'), dict):
        progress['tool_ratio'] = state['tool_ratio']
    if isinstance(state.get('body_version'), str):
        progress['body_version'] = state['body_version']
    revisions.atomic_json(file, progress)
    # Bound successful-but-unproductive root loops too. Other stages can require
    # many paginated formal reads; keep their existing truncation protection.
    limit = idle_request_limit(root, ctx, task, {'content_versions': seen})
    facts = checkpoint.task_facts(task)
    stalled = idle >= limit and facts['stage'] == 'root_orchestration' and facts['task_kind'] == 'video_prompt' and not kwargs.get('pending_submission')
    if failures < 2 and not stalled:
        return
    reason = ((f'程序运行保护：导演连续 {limit} 次模型请求没有新的正文、有效字段修正或派工进展，已暂停以避免持续消耗模型费用。' if stalled else
               '连续两次回复达到输出长度限制，工具调用未执行；请缩短单次保存内容。' if length else
               '连续两次回复未形成可执行结果，当前工具参数格式错误或不完整，未执行该调用；已暂停，不代表已确认模型输出超限。' if invalid else
               '模型回复连续两次被运行时标记为截断，且没有保存新的交付片段，已暂停；仅凭此标记不能确认服务端输出上限。')
              + ('已有草稿保留。' if draft.exists() else '当前尚未保存可恢复草稿。')
              + '恢复原任务后，用 kanban_save_draft 按 CUT/提示词单元分段保存，再统一验收；不重派已完成部门。')
    park_worker(root, ctx, task, reason, code='delivery_runtime' if length else 'tool_arguments_invalid' if invalid else 'delivery_runtime')


def park_worker(root, ctx, task, reason, code='delivery_runtime'):
    spec = importlib.util.spec_from_file_location('oxlyc_progress_gate', Path(__file__).with_name('crew_gate.py'))
    gate = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(gate)
    return gate.park_delivery_run(root, ctx['board'], task, reason, kind='capability', code=code)


def response_finish_reason(response):
    """Read completion metadata only; never consume a stream or mutate SDK objects.

    Hermes' streaming callback returns the assembled response before middleware
    unwinds. Support public Chat, Messages, Responses and normalized transports.
    A future unknown shape is left to Hermes, not guessed from generated prose.
    """
    def field(value, key):
        return value.get(key) if isinstance(value, dict) else getattr(value, key, None)
    choices = field(response, 'choices')
    reason = field(choices[0], 'finish_reason') if isinstance(choices, (list, tuple)) and choices else None
    reason = reason or field(response, 'finish_reason') or field(response, 'stop_reason') or field(response, 'stopReason')
    if isinstance(reason, str):
        return 'length' if reason in ('max_tokens', 'max_output_tokens') else reason
    status = field(response, 'status')
    if status == 'incomplete':
        reason = field(field(response, 'incomplete_details'), 'reason')
        return 'length' if reason in ('max_output_tokens', 'length') else None
    return 'stop' if status == 'completed' else None


def is_video_task(task):
    facts = checkpoint.task_facts(task)
    return (task.get('assignee') in ('film-director', 'cinematographer', 'gaffer', 'production-designer')
            and facts['task_kind'] in (None, 'video_prompt')
            and (facts['task_kind'] == 'video_prompt' or facts['department_projection']
                 or facts['stage'] in ('root_orchestration', 'director_revision', 'final_synthesis')))


def execute_model(root, request, next_call, **kwargs):
    """Do not issue another provider request after the isolated worker is parked.

    Hermes observers can run on deadline threads, so their thread-local interrupt
    is insufficient. This public execution middleware runs at the provider boundary.
    SystemExit ends only the dispatcher child, whose board/run is verified here.
    A normal Exception would be treated as a broken plugin and fail open by Hermes.
    Never use this shutdown path in unbound interactive/BOT sessions.
    """
    ctx = worker_context(root)
    if ctx:
        with closing(sqlite3.connect((ctx['directory'] / 'kanban.db').as_uri() + '?mode=ro', uri=True)) as conn:
            try:
                task = current_worker(conn, ctx)
            except ValueError:
                # The native board already holds the actual stop reason. A clean
                # child exit must not turn a deliberate pause into a crash alert.
                raise SystemExit(0)
    video = ctx and is_video_task(task)
    if video:
        try:
            draft_file = revisions.draft_path(ctx['directory'], ctx['task_id'])
            draft = json.loads(draft_file.read_text(encoding='utf-8')) if draft_file.exists() else {}
            progress_file = ctx['directory'] / 'submission-attempts' / f"{ctx['task_id']}-{ctx['run_id']}.model-progress.json"
            state = json.loads(progress_file.read_text(encoding='utf-8')) if progress_file.exists() else {}
            if (state.get('idle_requests', 0) >= idle_request_limit(root, ctx, task, state) and checkpoint.task_facts(task)['stage'] == 'root_orchestration'
                    and (not checkpoint.delivery_progress_digest(draft) or checkpoint.delivery_progress_digest(draft) in state.get('content_versions', []))):
                park_worker(root, ctx, task, '程序运行保护：连续请求没有新的正文、有效字段修正或派工进展，已暂停以避免持续消耗模型费用；现有草稿已保留。')
                raise SystemExit(0)
            sealed = inputs.task_snapshot(root, ctx['project'], ctx.get('workdir'), task.get('body') or '')
            request = checkpoint.prepare(request, ctx, task, draft, SAVE_SCHEMA, state, sealed_input=bool(sealed), **kwargs)
            request = checkpoint.budget_request(request, ctx, task=task, progress_state=state, **kwargs)
            facts = checkpoint.task_facts(task)
            if (task.get('assignee') == 'film-director' and facts['stage'] == 'final_synthesis'
                    and facts['task_kind'] == 'video_prompt' and 'crew-repair-scope/v1 ' not in (task.get('body') or '')):
                # Same source validation as saving, before any paid generation.
                # Read one verified board/transaction, never search other projects.
                with closing(sqlite3.connect((ctx['directory'] / 'kanban.db').as_uri() + '?mode=ro', uri=True)) as conn:
                    conn.execute('BEGIN')
                    final_units.source_package(SimpleNamespace(checkpoint=checkpoint), conn, ctx, current_worker(conn, ctx))
            elif checkpoint.typed_camera(task):
                with closing(sqlite3.connect((ctx['directory'] / 'kanban.db').as_uri() + '?mode=ro', uri=True)) as conn:
                    conn.execute('BEGIN')
                    camera_sections.source_package(SimpleNamespace(checkpoint=checkpoint, final_units=final_units), conn, ctx, current_worker(conn, ctx))
        except (final_units.SourceUnavailable, camera_sections.SourceUnavailable) as exc:
            try:
                park_worker(root, ctx, task, str(exc), code=exc.code)
            finally:
                # Even a failed pause write must not make Hermes fall back to
                # invoking the provider with an unusable source package.
                raise SystemExit(0)
        except checkpoint.ToolSurfaceError as exc:
            park_worker(root, ctx, task, '系统工具接入异常：' + str(exc) + '。已在请求模型前停止；不是剧情质量问题，不要重写剧本或重派部门。请重新加载工具配置后再继续。', code='tool_unavailable')
            raise SystemExit(0)
        except (OSError, ValueError, TypeError, KeyError, sqlite3.Error) as exc:
            # Required preparation is not optional telemetry. A corrupt or
            # unreadable snapshot/draft must not silently bypass tool preflight
            # and send the model back into the same unsupported-call loop.
            park_worker(root, ctx, task, '交稿准备检查失败（' + type(exc).__name__ + '）：无法安全读取本任务的原文快照、草稿或调用状态。已在请求模型前停止并保留原文件；这是系统状态问题，不要重写剧情或重派部门。', code='delivery_preflight_failed')
            raise SystemExit(0)
    response = next_call(request)
    diagnostic = {}
    observed_reason = response_finish_reason(response)
    if video:
        request_tools = request.get('tools') if isinstance(request, dict) else None
        names = {checkpoint.field(checkpoint.field(t, 'function', t), 'name')
                 for t in request_tools} if isinstance(request_tools, list) else set()
        response, diagnostic = tool_response.normalize(response,
            allow_save_repair=kwargs.get('api_mode') == 'chat_completions' and 'tool_call' in names)
    if ctx:
        try:
            checkpoint.record_call(ctx, request, response, response_finish_reason(response),
                                   observed_finish_reason=observed_reason, response_diagnostic=diagnostic, **kwargs)
        except (OSError, ValueError, TypeError, KeyError, AttributeError):
            logging.getLogger(__name__).warning('OXLYC: request telemetry unavailable; progress protection still active')
        try:
            observe_model_progress(root, finish_reason=response_finish_reason(response),
                                   pending_submission=checkpoint.pending_submission(response), **diagnostic)
        except (OSError, ValueError, TypeError, KeyError, sqlite3.Error):
            # Preserve the native response and never retry the provider from here.
            logging.getLogger(__name__).warning('OXLYC: output-progress protection could not update; inspect board diagnostics')
    return response
