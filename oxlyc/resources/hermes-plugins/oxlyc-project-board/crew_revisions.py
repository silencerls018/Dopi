"""Private recovery and review checkpoints for the current Kanban worker."""
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import re
import sqlite3
import uuid
from contextlib import closing

_assembly_spec = importlib.util.spec_from_file_location('oxlyc_revision_assembly', Path(__file__).with_name('crew_prompt_assembly.py'))
program_assembly = importlib.util.module_from_spec(_assembly_spec)
_assembly_spec.loader.exec_module(program_assembly)
quality = program_assembly.dp_timing.crew_template.quality


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=True).encode()).hexdigest()


def atomic_json(target, value):
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_suffix(f'.{os.getpid()}.{uuid.uuid4().hex}.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False), encoding='utf-8')
    os.replace(temporary, target)


def save_draft(board_root, task_id, value):
    version = digest(value)
    atomic_json(board_root / 'drafts' / task_id / (version + '.json'), value)
    atomic_json(board_root / 'drafts' / (task_id + '.json'), value)
    return version


def draft_path(board_root, task_id, revision=None):
    if revision is None:
        return board_root / 'drafts' / (task_id + '.json')
    if not isinstance(revision, str) or not re.fullmatch(r'[0-9a-f]{64}', revision):
        raise ValueError('无效草稿版本')
    return board_root / 'drafts' / task_id / (revision + '.json')


def draft_history(board_root, task_id):
    return [dict(version=p.stem, chars=p.stat().st_size)
            for p in sorted((board_root / 'drafts' / task_id).glob('*.json'), key=lambda p: p.stat().st_mtime_ns, reverse=True)[:10]
            if re.fullmatch(r'[0-9a-f]{64}', p.stem)]


def _final_patch_recipe(board_root, task_id):
    """Exact complete_result the worker must send; never invent prompt bodies."""
    saved = json.loads(draft_path(board_root, task_id).read_text(encoding='utf-8'))
    version = digest(saved)
    return saved, (
        '请原样提交 result='
        + json.dumps({'schema': 'crew-draft-patch/v1', 'draft_version': version, 'changes': []}, ensure_ascii=False)
        + '，省略 metadata；不要重写正文，禁止再调用 kanban_save_prompt_unit，禁止读取美术画布。当前 draft_version=' + version
    )


def resolve_final_submission(board_root, task_id, result, metadata, final_task=False):
    """A completion receipt must never replace the saved prompt bodies.

    Only hydrate an exact unit manifest from this card's CURRENT draft. This
    checks storage identity, not creative quality, even when acceptance is off.
    """
    if final_task and result.get('schema') not in ('final-video-prompts/v2', 'final-video-prompts/v3', 'final-prompt/v1'):
        try:
            saved, recipe = _final_patch_recipe(board_root, task_id)
            if isinstance(saved.get('result'), dict):
                raise ValueError('最终合成不能用完成说明替代正文；已有草稿未覆盖。' + recipe)
        except (OSError, ValueError, KeyError, TypeError) as exc:
            if isinstance(exc, ValueError) and 'crew-draft-patch/v1' in str(exc):
                raise
        raise ValueError('最终合成不能用完成说明替代正文；请提交当前已保存的完整草稿，已有草稿未覆盖。')
    if result.get('schema') == 'final-prompt/v1':
        if not all(isinstance(result.get(k), str) for k in ('script_title', 'first_actor', 'prompt')) or not result['prompt'].strip():
            raise ValueError('最终结果缺少完整提示词正文；已有草稿未覆盖。')
    if result.get('schema') not in ('final-video-prompts/v2', 'final-video-prompts/v3'):
        return result, metadata
    if result['schema'] == 'final-video-prompts/v3':
        selector = result
        if not selector.get('variants'):
            if isinstance(result.get('units'), dict) and result['units']:
                selector = {**result, 'variants': result['units']}
            else:
                try:
                    selector = json.loads(draft_path(board_root, task_id).read_text(encoding='utf-8'))['result']
                except (OSError, ValueError, KeyError, TypeError):
                    selector = {'variants': {str(quality.target_seconds(result)) + 's': []}}
        variants_required = (quality.variant_key(selector),)
        if result.get('target_duration_seconds') is not None and variants_required != (str(quality.target_seconds(result)) + 's',):
            raise ValueError('完成回执的目标时长与当前草稿不同，已有草稿未覆盖')
    else:
        # Archived v2 contracts remain readable; new production uses one target.
        variants_required = ('15s', '30s')

    def writable(value):
        variants = value.get('variants') if isinstance(value, dict) else None
        if not isinstance(variants, dict):
            return False
        if set(variants) != set(variants_required):
            return False
        indexed = [(v, u) for v in variants_required if isinstance(variants.get(v), list)
                   for u in variants[v] if isinstance(u, dict)]
        for variant in variants_required:
            units = variants.get(variant)
            if not isinstance(units, list) or not units:
                return False
            for unit in units:
                if not isinstance(unit, dict):
                    return False
                text = unit.get('prompt')
                if 'reuse_prompt_from' in unit:
                    matches = [(v, u) for v, u in indexed if u.get('unit_id') == unit['reuse_prompt_from']]
                    if len(matches) != 1 or 'prompt' in unit:
                        return False
                    source_variant, source = matches[0]
                    if (source_variant == variant or 'reuse_prompt_from' in source or any(unit.get(k) != source.get(k)
                            for k in ('shot_ids', 'duration_seconds', 'audible_speaker', 'audible_speakers', 'start_frame', 'end_frame'))):
                        return False
                    text = source.get('prompt')
                if (not isinstance(text, str) or not text.strip()
                        or not isinstance(unit.get('unit_id'), str) or not unit['unit_id']
                        or type(unit.get('duration_seconds')) not in (int, float) or not math.isfinite(unit['duration_seconds'])
                        or not isinstance(unit.get('shot_ids'), list) or any(not isinstance(v, str) for v in unit['shot_ids'])):
                    return False
                if (value.get('schema') == 'final-video-prompts/v3'
                        and (type(unit['duration_seconds']) is not int or unit['duration_seconds'] <= 0)):
                    return False
        return all(isinstance(value.get(key), str) for key in ('script_title', 'first_actor'))

    if writable(result):
        return result, metadata
    try:
        saved = json.loads(draft_path(board_root, task_id).read_text(encoding='utf-8'))
        payload = saved['result']
        units = result.get('units')
        fields = ('unit_id', 'duration_seconds', 'shot_ids')
        if (writable(payload) and isinstance(units, dict) and set(units) == set(variants_required)
                and all(result.get(key) == payload.get(key) for key in ('schema', 'script_title', 'first_actor'))
                and all(isinstance(units[v], list) and all(isinstance(u, dict) for u in units[v])
                        and [{k: u.get(k) for k in fields} for u in units[v]]
                        == [{k: u.get(k) for k in fields} for u in payload['variants'][v]] for v in variants_required)):
            return payload, {**saved.get('metadata', {}), **metadata}
        # Stub final-video package (schema/title only, empty or missing variants):
        # reuse the current draft bodies instead of burning turns on rewrite.
        variants = result.get('variants') if isinstance(result, dict) else None
        stub = not isinstance(variants, dict) or not any(
            isinstance(variants.get(v), list) and variants.get(v) for v in variants_required)
        if (final_task and stub and writable(payload)
                and result.get('schema') == payload.get('schema')
                and result.get('script_title', payload.get('script_title')) == payload.get('script_title')
                and result.get('first_actor', payload.get('first_actor')) == payload.get('first_actor')):
            return payload, {**saved.get('metadata', {}), **metadata}
        if writable(payload):
            raise ValueError('最终结果缺少当前契约要求的完整提示词正文；完成摘要不能替代正文，已有草稿未覆盖。'
                             + _final_patch_recipe(board_root, task_id)[1])
    except (OSError, ValueError, KeyError, TypeError) as exc:
        if isinstance(exc, ValueError) and 'crew-draft-patch/v1' in str(exc):
            raise
    raise ValueError('最终结果缺少当前契约要求的完整提示词正文；完成摘要不能替代正文，已有草稿未覆盖。'
                     '请读取本卡当前草稿，用对应 draft_version 和空 changes 提交；不要重写正文；禁止 kanban_save_prompt_unit 与美术画布读取。')


def current_draft(board_root, task_id, expected_version):
    value = json.loads(draft_path(board_root, task_id).read_text(encoding='utf-8'))
    current = digest(value)
    if expected_version != current:
        raise ValueError('draft_version_conflict：草稿已更新，未覆盖、未计入创作返工。当前 draft_version=' + current
                         + '。先 kanban_read_result(draft=true) 核对最新稿，再只修剩余字段；不要恢复旧稿来消除此提示。')
    return value


def save_checked_draft(board_root, task_id, value, expected_version):
    """Serialize completion patches with kanban_save_draft's native DB lock.

    Checking only when expanding a patch leaves a race before publishing it.
    Neither a stopped run nor a stale patch may replace the current draft.
    """
    run_id = os.environ.get('HERMES_KANBAN_RUN_ID', '')
    if os.environ.get('HERMES_KANBAN_TASK') != task_id or not run_id.isdigit():
        raise ValueError('缺少当前任务运行标识；未保存草稿')
    with closing(sqlite3.connect((board_root / 'kanban.db').as_uri() + '?mode=rw', uri=True, timeout=5)) as conn, conn:
        conn.execute('BEGIN IMMEDIATE')
        row = conn.execute('SELECT status,current_run_id FROM tasks WHERE id=?', (task_id,)).fetchone()
        if not row or row != ('running', int(run_id)):
            raise ValueError('任务已停止或运行批次已变化；未覆盖草稿')
        current_draft(board_root, task_id, expected_version)
        return save_draft(board_root, task_id, value)


def patch_draft(board_root, task_id, proposal):
    """Only edits the current worker's provisional proposal; the full gate still runs."""
    if os.environ.get('HERMES_KANBAN_TASK') != task_id:
        raise ValueError('只能修补本卡草稿')
    version = proposal.get('draft_version')
    if not version:
        raise ValueError('草稿修补须指定 draft_version')
    value = current_draft(board_root, task_id, version)
    # Historical recovery is explicit and still compares against the CURRENT
    # version. Reading history alone must never silently roll back newer fixes.
    restore = proposal.get('restore_from_version')
    if restore is not None:
        value = json.loads(draft_path(board_root, task_id, restore).read_text(encoding='utf-8'))
        if digest(value) != restore:
            raise ValueError('历史草稿校验失败')
    changes = proposal.get('changes')
    if not isinstance(changes, list) or not 0 <= len(changes) <= 32:
        raise ValueError('每次修补 0–32 个字段；空数组只重验原草稿')
    seen = []
    for change in changes:
        if not isinstance(change, dict) or set(change) != {'path', 'value'}:
            raise ValueError('修补项必须为 path/value')
        pointer = change['path']
        if not isinstance(pointer, str) or not re.fullmatch(r'/(result|metadata)(/[A-Za-z0-9_-]+)+', pointer):
            raise ValueError('只允许 result/metadata 内的字段路径')
        if any(pointer == p or pointer.startswith(p + '/') or p.startswith(pointer + '/') for p in seen):
            raise ValueError('修补路径重复或重叠')
        seen.append(pointer)
        parts = pointer[1:].split('/')
        if 'worker_session_id' in parts:
            raise ValueError('不得伪造运行证据')
        parent = value
        for part in parts[:-1]:
            parent = parent[int(part)] if isinstance(parent, list) and part.isdigit() else parent[part]
        key = parts[-1]
        if isinstance(parent, list) and key.isdigit() and str(int(key)) == key and int(key) < len(parent):
            parent[int(key)] = change['value']
        elif isinstance(parent, dict):
            parent[key] = change['value']
        else:
            raise ValueError('字段路径不存在')
    return value


def feedback_state(task, comments):
    # Native kanban_show omits comment IDs. Hash exactly the visible fields.
    return digest({'body': task.get('body') or '', 'comments': sorted(
        [{k: comment.get(k) for k in ('author', 'body', 'created_at')} for comment in comments],
        key=lambda c: (str(c['created_at']), str(c['author']), str(c['body'])))})


def checkpoint_path(board_root, task_id, session_id):
    return board_root / 'review-checkpoints' / task_id / (digest(os.environ.get('HERMES_KANBAN_RUN_ID') or session_id) + '.json')


def record_review(board_root, data, session_id):
    task = data['task']
    if task['id'] == os.environ.get('HERMES_KANBAN_TASK'):
        atomic_json(checkpoint_path(board_root, task['id'], session_id), feedback_state(task, data.get('comments', [])))


def require_review(board_root, connection, task, session_id):
    if not os.environ.get('HERMES_KANBAN_TASK'):
        return
    comments = [dict(row) for row in connection.execute(
        'SELECT author,body,created_at FROM task_comments WHERE task_id=?', (task['id'],))]
    checkpoint = checkpoint_path(board_root, task['id'], session_id)
    seen = json.loads(checkpoint.read_text(encoding='utf-8')) if checkpoint.exists() else None
    if seen != feedback_state(task, comments):
        raise ValueError('当前卡有尚未核对的正文或评论。先 kanban_show 本卡，落实最新用户改稿再提交；候选已保留为草稿。'
            '用 kanban_read_result(task_id=本卡,draft=true) 取 version，再以 crew-draft-patch/v1 修补；'
            '核对后确认无需修改时 changes: [] 原样重验，不要重写全文。')


def acknowledge_own_comment(board_root, args, result, session_id):
    """Advance only by the exact native comment just written, never unseen input."""
    task_id = os.environ.get('HERMES_KANBAN_TASK')
    if (result.get('ok') is not True or result.get('task_id') != task_id
            or args.get('task_id') != task_id or type(result.get('comment_id')) is not int):
        return
    checkpoint = checkpoint_path(board_root, task_id, session_id)
    if not checkpoint.exists():
        return
    with closing(sqlite3.connect((board_root / 'kanban.db').resolve().as_uri() + '?mode=ro', uri=True)) as connection:
        connection.row_factory = sqlite3.Row
        task = connection.execute('SELECT id,body FROM tasks WHERE id=?', (task_id,)).fetchone()
        comments = [dict(row) for row in connection.execute(
            'SELECT id,author,body,created_at FROM task_comments WHERE task_id=?', (task_id,))]
    own = next((c for c in comments if c['id'] == result['comment_id']), None)
    if not task or not own or own['body'] != args.get('body'):
        return  # Redacted/unknown content remains subject to an explicit read.
    before = [c for c in comments if c['id'] != own['id']]
    seen = json.loads(checkpoint.read_text(encoding='utf-8'))
    if seen == feedback_state(dict(task), before):
        atomic_json(checkpoint, feedback_state(dict(task), comments))


DISPATCH_SCHEMA = {
    'name': 'kanban_update_dispatch',
    'description': '导演根任务修订尚未开工的本轮部门卡/最终卡正文。先 kanban_show 取得 body_version，再提交完整新 body；评论不能替代正文。已开工请走导演修订流程。',
    'parameters': {'type': 'object', 'properties': {
        'task_id': {'type': 'string'}, 'body_version': {'type': 'string'},
        'body': {'type': 'string'}, 'reason': {'type': 'string'}, 'board': {'type': 'string'},
    }, 'required': ['task_id', 'body_version', 'body', 'reason']},
}


ADOPT_DEPARTMENT_SOURCE_SCHEMA = {
    'name': 'kanban_adopt_department_source',
    'description': '导演裁决并完成同根部门修复后，将最终合成卡的旧部门父依赖原子替换为已验收的新结果；清除同岗位作废修复卡造成的依赖阻塞。不会修改任何部门正文。',
    'parameters': {'type': 'object', 'additionalProperties': False, 'properties': {
        'final_task_id': {'type': 'string'},
        'source_task_id': {'type': 'string'},
        'replacement_task_id': {'type': 'string'},
        'board': {'type': 'string'},
    }, 'required': ['final_task_id', 'source_task_id', 'replacement_task_id']},
}


def adopt_department_source(root, board, project, args):
    """Replace a superseded handoff without ever exposing mixed creative sources."""
    from hermes_cli import kanban_db as kb

    final_id, source_id, replacement_id = (args.get(k) for k in
        ('final_task_id', 'source_task_id', 'replacement_task_id'))
    if any(not isinstance(v, str) or not re.fullmatch(r't_[A-Za-z0-9_-]{1,126}', v)
           for v in (final_id, source_id, replacement_id)) or len({final_id, source_id, replacement_id}) != 3:
        raise ValueError('需要三个不同的本看板正式 task id')
    board_root = root / 'kanban' / 'boards' / board
    draft_file = board_root / 'drafts' / (final_id + '.json')
    if draft_file.exists():
        draft = json.loads(draft_file.read_text(encoding='utf-8'))
        variants = (draft.get('result') or {}).get('variants') or {}
        if any(isinstance(units, list) and units for units in variants.values()):
            raise ValueError('最终卡已有提示词单元；先按授权修订流程处理，不能换源混稿')
    database = board_root / 'kanban.db'
    with closing(sqlite3.connect(database, timeout=5)) as connection:
        connection.row_factory = sqlite3.Row
        with kb.write_txn(connection):
            worker_id = os.environ.get('HERMES_KANBAN_TASK')
            if worker_id:
                worker = connection.execute('SELECT assignee FROM tasks WHERE id=?', (worker_id,)).fetchone()
                if not worker or worker['assignee'] != 'film-director':
                    raise ValueError('只有导演可替换最终合成的部门来源')
            rows = {task_id: connection.execute('SELECT * FROM tasks WHERE id=?', (task_id,)).fetchone()
                    for task_id in (final_id, source_id, replacement_id)}
            if any(row is None for row in rows.values()):
                raise ValueError('最终卡或部门来源卡不存在')
            final, source, replacement = (rows[task_id] for task_id in (final_id, source_id, replacement_id))
            if any(row['project_id'] not in (None, '', project) for row in rows.values()):
                raise ValueError('不能跨项目替换部门来源')
            if (final['assignee'] != 'film-director' or not re.search(r'^stage:\s*final_synthesis\s*$', final['body'] or '', re.M)
                    or final['status'] not in ('todo', 'ready', 'blocked') or final['current_run_id'] is not None
                    or final['result']):
                raise ValueError('最终卡已开工或已交付，不能换源')
            role = replacement['assignee']
            creative = bool(re.search(r'^creative_workflow:\s*director-acting-dp/v1\s*$', final['body'] or '', re.M))
            schemas = {'cinematographer': 'cinematography-handoff/v2', 'gaffer': 'performance-handoff/v2' if creative else 'lighting-handoff/v2'}
            if role not in schemas or source['assignee'] != role or source['status'] != 'done' or replacement['status'] != 'done':
                raise ValueError('新旧来源须为同岗位已完成交接')
            if not re.search(r'^source_department_task_id:\s*' + re.escape(source_id) + r'\s*$', replacement['body'] or '', re.M):
                raise ValueError('新卡未声明从指定旧部门卡修复，不能换源')
            try:
                original = json.loads(source['result'])
                revised = json.loads(replacement['result'])
            except (ValueError, TypeError) as exc:
                raise ValueError('部门正式结果不是有效 JSON') from exc
            identity = ('root_task_id', 'brief_id', 'brief_hash', 'task_kind', 'format_mode')
            if (not isinstance(original, dict) or not isinstance(revised, dict)
                    or revised.get('schema') != schemas[role] or revised.get('role') != role
                    or revised.get('task_id') != replacement_id or revised.get('status') != 'complete'
                    or any(revised.get(k) != original.get(k) for k in identity)
                    or revised.get('total_duration') != original.get('total_duration')):
                raise ValueError('修复结果身份、状态或时长与原部门交接不一致')
            def cut_timing(value):
                cuts = value.get('cuts')
                return [(cut.get('cut_id'), cut.get('duration')) for cut in cuts] if isinstance(cuts, list) and all(
                    isinstance(cut, dict) for cut in cuts) else None
            if not cut_timing(original) or cut_timing(revised) != cut_timing(original):
                raise ValueError('修复结果更改了 CUT 顺序或时长；须走导演根方案修订')
            root_id = revised.get('root_task_id')
            if (not isinstance(root_id, str) or root_id not in kb.parent_ids(connection, replacement_id)
                    or root_id not in kb.parent_ids(connection, source_id)
                    or not re.search(r'^root_task_id:\s*' + re.escape(root_id) + r'\s*$', final['body'] or '', re.M)):
                raise ValueError('修复卡与最终卡没有同一正式导演根方案')
            parent_ids = kb.parent_ids(connection, final_id)
            if source_id not in parent_ids:
                raise ValueError('最终卡未绑定指定旧来源')
            other = [connection.execute('SELECT * FROM tasks WHERE id=?', (p,)).fetchone()
                     for p in parent_ids if p not in (source_id, replacement_id)]
            stale = [p['id'] for p in other if p and p['assignee'] == role]
            for p in stale:
                row = next(x for x in other if x and x['id'] == p)
                if not re.search(r'^source_department_task_id:\s*' + re.escape(source_id) + r'\s*$', row['body'] or '', re.M):
                    raise ValueError('发现同岗位其他正式来源，不能自动移除')
            peers = [p for p in other if p and p['assignee'] in schemas and p['assignee'] != role]
            if len(peers) != 1 or peers[0]['status'] != 'done':
                raise ValueError('另一岗位正式交接尚未完成或不唯一')
            try:
                peer_result = json.loads(peers[0]['result'])
            except (ValueError, TypeError) as exc:
                raise ValueError('另一岗位正式结果不是有效 JSON') from exc
            if (not isinstance(peer_result, dict) or peer_result.get('status') != 'complete' or peer_result.get('root_task_id') != root_id
                    or peer_result.get('brief_id') != revised.get('brief_id')
                    or peer_result.get('brief_hash') != revised.get('brief_hash')
                    or peer_result.get('task_id') != peers[0]['id']
                    or peer_result.get('schema') != schemas[peers[0]['assignee']]):
                raise ValueError('另一岗位交接身份或状态不合格')
            if creative:
                if role == 'gaffer':
                    raise ValueError('表演变更需要相关摄影重新响应；请创建导演修订链，不能只替换表演来源')
                if revised.get('performance_source_task_id') != peers[0]['id'] or set(kb.parent_ids(connection, replacement_id)) != {root_id, peers[0]['id']}:
                    raise ValueError('替换摄影必须依赖最终卡绑定的同轮表演来源')
            if replacement_id not in parent_ids:
                connection.execute('INSERT INTO task_links(parent_id, child_id) VALUES (?, ?)', (replacement_id, final_id))
                kb._append_event(connection, final_id, 'linked', {'parent': replacement_id, 'child': final_id})
            removed = [source_id, *stale]
            for parent_id in removed:
                connection.execute('DELETE FROM task_links WHERE parent_id=? AND child_id=?', (parent_id, final_id))
                kb._append_event(connection, final_id, 'unlinked', {'parent': parent_id, 'child': final_id})
            body = final['body'] or ''
            for parent_id in removed:
                body = body.replace(parent_id, replacement_id)
            body = body.replace('camera_plan/v2', 'cinematography-handoff/v2').replace('lighting_plan/v2', 'lighting-handoff/v2')
            connection.execute('UPDATE tasks SET body=? WHERE id=?', (body, final_id))
            kb._append_event(connection, final_id, 'edited', {'fields': ['body']})
            was_blocked = final['status'] == 'blocked'
        if was_blocked:
            blocked = connection.execute("SELECT payload FROM task_events WHERE task_id=? AND kind='blocked' ORDER BY id DESC LIMIT 1", (final_id,)).fetchone()
            reason = json.loads(blocked['payload'] or '{}').get('reason', '') if blocked else ''
            if '最终提示词来源检查失败' in reason:
                kb.unblock_task(connection, final_id)
        kb.recompute_ready(connection)
        status = connection.execute('SELECT status FROM tasks WHERE id=?', (final_id,)).fetchone()['status']
        kb.notify_task_updated(connection, final_id, ['body'], board=board)
    return {'ok': True, 'final_task_id': final_id, 'authoritative_source_task_id': replacement_id,
            'removed_parent_task_ids': removed, 'status': status}


def update_dispatch(root, board, project, args):
    """Compare-and-swap the body before release, with the native audit transaction."""
    from hermes_cli import kanban_db as kb
    worker_id = os.environ.get('HERMES_KANBAN_TASK')
    body = args.get('body')
    if not worker_id or not isinstance(body, str) or not body.strip() or len(body) > 100_000 or not args.get('reason'):
        raise ValueError('须由导演根 worker 提交完整正文和改稿原因')
    database = root / 'kanban' / 'boards' / board / 'kanban.db'
    with closing(sqlite3.connect(database, timeout=5)) as connection:
        connection.row_factory = sqlite3.Row
        with kb.write_txn(connection):
            worker = connection.execute('SELECT * FROM tasks WHERE id=?', (worker_id,)).fetchone()
            target = connection.execute('SELECT * FROM tasks WHERE id=?', (args.get('task_id'),)).fetchone()
            if not worker or worker['assignee'] != 'film-director' or worker['status'] != 'running' or not re.search(
                    r'^stage:\s*(root_orchestration|director_revision)\s*$', worker['body'] or '', re.M):
                raise ValueError('仅运行中的导演根卡可修订派工正文')
            if not target or target['project_id'] not in (None, '', project) or worker['project_id'] not in (None, '', project) or target['status'] != 'todo':
                raise ValueError('目标不是本项目尚未开工的卡；已有执行需走导演修订流程')
            parents = kb.parent_ids(connection, target['id'])
            direct = parents == [worker_id] and target['assignee'] in ('cinematographer', 'gaffer', 'production-designer')
            final = target['assignee'] == 'film-director' and bool(parents) and all(
                kb.parent_ids(connection, parent) == [worker_id] for parent in parents)
            if not direct and not final:
                raise ValueError('目标不属于当前根卡派出的本轮任务')
            if digest(target['body'] or '') != args.get('body_version'):
                raise ValueError('派工正文已变化，请重新 kanban_show 后合并；未覆盖新版本')
            for field in ('stage', 'department_projection', 'root_task_id', 'brief_id'):
                before = re.search(r'^' + field + r':\s*(\S+)', target['body'] or '', re.M)
                after = re.search(r'^' + field + r':\s*(\S+)', body, re.M)
                if before and (not after or before[1] != after[1]):
                    raise ValueError('正文修订不得删除或改变任务身份字段：' + field)
            connection.execute('UPDATE tasks SET body=? WHERE id=?', (body, target['id']))
            kb.add_comment(connection, target['id'], author='film-director', body='派工正文已同步：' + str(args['reason']))
        kb.notify_task_updated(connection, target['id'], ['body'], board=board)
    return dict(ok=True, task_id=target['id'], body_version=digest(body))
