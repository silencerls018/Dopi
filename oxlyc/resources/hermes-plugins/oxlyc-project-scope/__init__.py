"""Project routing and work-reference transport through native public hooks.

Creative prose and native dispatch/completion lifecycles stay unchanged. Only
program reference metadata is attached to replies; no workflow gates, global
board switching, environment mutation or native source changes are introduced.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import uuid
from pathlib import Path

from hermes_constants import get_hermes_home


def _root():
    home = get_hermes_home().resolve()
    return home.parent.parent if home.parent.name == 'profiles' else home


def _normalized(directory):
    return os.path.normcase(os.path.abspath(directory))


def _validate(binding):
    project = binding.get('projectId', '')
    board = 'oxlyc-' + hashlib.sha256(project.encode()).hexdigest()[:20]
    if not project or binding.get('boardId') != board or not Path(binding.get('directory', '')).is_absolute():
        raise ValueError('项目绑定无效')
    return binding


def _scope(session_id):
    root = _root()
    # A project-native install has independent profiles and exact "Bot Chat"
    # identities. All its native messages and sessions already belong here.
    project_home = root / 'oxlyc-project.json'
    if project_home.is_file():
        return _validate(json.loads(project_home.read_text(encoding='utf-8')))
    binding_file = root / 'oxlyc/project-bindings' / (hashlib.sha256(session_id.encode()).hexdigest() + '.json')
    if session_id and binding_file.is_file():
        binding = json.loads(binding_file.read_text(encoding='utf-8'))
        if binding.get('sessionId') != session_id:
            raise ValueError('会话绑定不一致')
        return _validate(binding)
    # Native workers already inherit their board. Respect native ownership and
    # let native Kanban enforce the claim/run; the adapter does not intervene.
    if os.environ.get('HERMES_KANBAN_TASK'):
        board = os.environ.get('HERMES_KANBAN_BOARD', '')
        if board.startswith('oxlyc-'):
            metadata = json.loads((root / 'kanban/boards' / board / 'board.json').read_text(encoding='utf-8'))
            return _validate({'projectId': metadata.get('project_id'), 'boardId': board,
                              'directory': metadata.get('default_workdir')})
        return None
    home = get_hermes_home().resolve()
    database = home / 'state.db'
    if session_id and database.is_file():
        from hermes_state import SessionDB
        db = SessionDB(db_path=database, read_only=True)
        try:
            row = db.get_session(session_id)
        finally:
            db.close()
        directory = (row or {}).get('cwd')
        if directory:
            key = hashlib.sha256(_normalized(directory).encode()).hexdigest()
            file = root / 'oxlyc/project-workspaces' / (key + '.json')
            if file.is_file():
                binding = _validate(json.loads(file.read_text(encoding='utf-8')))
                if _normalized(binding['directory']) != _normalized(directory):
                    raise ValueError('项目目录绑定不一致')
                return binding
    return None  # Unrelated native Hermes sessions are outside this adapter.


_WORK_ROLES = {'film-director': 'director', 'gaffer': 'acting',
               'production-designer': 'art', 'cinematographer': 'cinematography'}
_WORK_MARKER = re.compile(r'\[oxlyc-work:([a-f0-9]{64})\]')
_WORK_METADATA = re.compile(r'\[oxlyc-work:[^\]\r\n]*(?:\]|(?=\r?\n|$))')


def _work_role():
    return _WORK_ROLES.get(get_hermes_home().resolve().name)


def _json_digest(value):
    content = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
    return hashlib.sha256(content.encode('utf-8')).hexdigest()


def _work_path(binding, *parts):
    # Check every component, including a final file link and parents of a new
    # binding. Resolve junctions as well as symlinks before any read or write.
    root = Path(binding['directory']).resolve(strict=True)
    candidate = root
    for part in ('.oxlyc', 'crew-work', *parts):
        candidate = (candidate / part).resolve()
        if not candidate.is_relative_to(root):
            raise ValueError('制作资料路径必须位于当前项目内，不能通过链接访问项目外文件')
    return candidate


def _work_record(binding, reference):
    if not isinstance(reference, str) or not re.fullmatch(r'[a-f0-9]{64}', reference):
        raise ValueError('制作引用无效，请明确选择已有 workRef')
    file = _work_path(binding, 'refs', reference + '.json')
    body = file.read_bytes()
    saved = json.loads(body.decode('utf-8'))
    if (not isinstance(saved, dict) or saved.get('schema') != 'crew-work/v1'
            or hashlib.sha256(body).hexdigest() != reference
            or not isinstance(saved.get('scope'), dict)
            or saved['scope'].get('projectId') != binding['projectId']):
        raise ValueError('制作引用身份或项目不符')
    return saved


def _checked_work_ref(binding, reference):
    _work_record(binding, reference)
    return reference


def _work_binding_file(binding, role, session_id, turn_id):
    # Identical to sha256(JSON.stringify([role, sessionId, turnId])) in the app.
    return _work_path(binding, 'bindings', _json_digest([role, session_id, turn_id]) + '.json')


def _write_work_binding(binding, role, session_id, turn_id, **values):
    file = _work_binding_file(binding, role, session_id, turn_id)
    row = {'projectId': binding['projectId'], 'role': role, 'sessionId': session_id,
           'turnId': turn_id, **values}
    _write_work_json(file, row)


def _write_work_json(file, row):
    file.parent.mkdir(parents=True, exist_ok=True)
    temporary = file.with_name(file.name + '.' + uuid.uuid4().hex + '.tmp')
    try:
        temporary.write_text(json.dumps(row, ensure_ascii=False), encoding='utf-8')
        os.replace(temporary, file)
    finally:
        temporary.unlink(missing_ok=True)


def _reference_from_binding(binding, row, role, session_id, turn_id):
    if any(row.get(key) != value for key, value in
           [('projectId', binding['projectId']), ('role', role),
            ('sessionId', session_id), ('turnId', turn_id)]):
        raise ValueError('本轮制作绑定不符')
    if row.get('error'):
        raise ValueError(row['error'])
    return _checked_work_ref(binding, row.get('workRef'))


def _compression_work_ref(binding, role, session_id, turn_id):
    """Follow only the canonical native compression ancestry, without mutating Hermes."""
    database = get_hermes_home().resolve() / 'state.db'
    if not database.is_file():
        return None
    from hermes_state import SessionDB
    db = SessionDB(db_path=database, read_only=True)
    try:
        current = db.get_session(session_id)
        visited = {session_id}
        while current and len(visited) <= 128:
            parent_id = current.get('parent_session_id')
            if not parent_id or parent_id in visited:
                return None
            visited.add(parent_id)
            parent = db.get_session(parent_id)
            # Fork/reset/delegate children are excluded by the official chain
            # resolver. A sibling or an old tip cannot inherit the binding.
            if not parent or parent.get('end_reason') != 'compression' or db.get_compression_tip(parent_id) != session_id:
                return None
            file = _work_binding_file(binding, role, parent_id, turn_id)
            if file.is_file():
                row = json.loads(file.read_text(encoding='utf-8'))
                reference = _reference_from_binding(binding, row, role, parent_id, turn_id)
                # The unique nearest ancestor on this verified chain supersedes
                # older bindings on the same chain, including after repeated compression.
                _write_work_binding(binding, role, session_id, turn_id, workRef=reference)
                return reference
            current = parent
        return None
    finally:
        db.close()


def _bound_work_ref(binding, role, session_id, turn_id):
    if not (role and session_id and turn_id):
        return None
    file = _work_binding_file(binding, role, session_id, turn_id)
    if file.is_file():
        return _reference_from_binding(binding, json.loads(file.read_text(encoding='utf-8')), role, session_id, turn_id)
    return _compression_work_ref(binding, role, session_id, turn_id)


def _message_text(message):
    if isinstance(message, str):
        return message
    if isinstance(message, list):
        return '\n'.join(item.get('text', '') for item in message
                         if isinstance(item, dict) and isinstance(item.get('text'), str))
    return ''


def bind_crew_work_turn(session_id='', turn_id='', user_message='', **kwargs):
    """Bind only this native turn's explicit reference, never a transcript's latest work."""
    binding = None
    role = _work_role()
    if not role:
        return None
    try:
        binding = _scope(session_id)
        if not binding:
            return None
        # A repeated native hook still carries the original incoming marker.
        # The app may already have advanced this exact turn through read/submit;
        # preserve that verified binding (including native compression adoption).
        if session_id and turn_id and _bound_work_ref(binding, role, session_id, turn_id):
            row = json.loads(_work_binding_file(binding, role, session_id, turn_id).read_text(encoding='utf-8'))
            return {'context': row['notice']} if row.get('notice') else None
        text = _message_text(user_message)
        references = set(_WORK_MARKER.findall(text))
        if not references and '[oxlyc-work:' not in text:
            return None
        if not session_id or not turn_id:
            raise ValueError('缺少原生会话或轮次身份，未绑定制作；不能用最近任务代替')
        if len(references) != 1 or '[oxlyc-work:' in _WORK_MARKER.sub('', text):
            raise ValueError('本轮制作引用不唯一或无效，请在工具调用中明确 workRef')
        reference = _checked_work_ref(binding, next(iter(references)))
        _write_work_binding(binding, role, session_id, turn_id, workRef=reference)
    except Exception as error:
        message = str(error)
        if not message.startswith('制作上下文未绑定：'):
            message = f'制作上下文未绑定：{message}'
        # pre_llm_call is fail-open upstream. Persist the refusal so write tools
        # cannot silently fall back when a bad/multiple reference was received.
        if binding and session_id and turn_id:
            try:
                _write_work_binding(binding, role, session_id, turn_id, error=message)
            except Exception:
                pass
        return {'context': message}
    return None


def append_crew_work_reference(response_text='', session_id='', turn_id='', **kwargs):
    """Carry the exact completed work through Hermes' native reply transport."""
    if not isinstance(response_text, str) or not response_text.strip() or not session_id or not turn_id:
        return None
    from gateway.response_filters import is_intentional_silence_response
    if is_intentional_silence_response(response_text):
        return None
    try:
        binding, role = _scope(session_id), _work_role()
        reference = _bound_work_ref(binding, role, session_id, turn_id) if binding and role else None
        if not reference:
            return None
        # Only this reserved program metadata is normalized. Ordinary hashes and
        # authored prose are untouched, including intentional silence above.
        text = _WORK_METADATA.sub('', response_text).rstrip()
        updated = text + '\n\n[oxlyc-work:' + reference + ']'
        return updated if updated != response_text else None
    except Exception:
        return None  # No unverified/latest reference may be attached to a reply.


def _json_object(value):
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except (ValueError, TypeError):
            return None
    return value if isinstance(value, dict) else None


def _delivery_file(binding, role, turn_id, process_id):
    return _work_path(binding, 'deliveries', _json_digest([role, turn_id, process_id]) + '.json')


def _is_compression_successor(origin, current):
    if origin == current:
        return True
    database = get_hermes_home().resolve() / 'state.db'
    if not database.is_file():
        return False
    from hermes_state import SessionDB
    db = SessionDB(db_path=database, read_only=True)
    try:
        row, visited = db.get_session(current), {current}
        while row and len(visited) <= 128:
            parent_id = row.get('parent_session_id')
            if not parent_id or parent_id in visited:
                return False
            visited.add(parent_id)
            parent = db.get_session(parent_id)
            if not parent or parent.get('end_reason') != 'compression' or db.get_compression_tip(parent_id) != current:
                return False
            if parent_id == origin:
                return True
            row = parent
        return False
    finally:
        db.close()


def _work_covers(candidate, prior):
    if any(candidate.get(key) != prior.get(key) for key in ('scope', 'source', 'sourceText', 'snapshotPath')):
        return False
    incoming, baseline = candidate.get('sources', {}), prior.get('sources', {})
    if not isinstance(incoming, dict) or not isinstance(baseline, dict):
        return False
    for role, row in incoming.items():
        if (role not in _WORK_ROLES.values() or not isinstance(row, dict)
                or type(row.get('revision')) is not int or row['revision'] < 1
                or not isinstance(row.get('payload'), dict)):
            return False
    for role, old in baseline.items():
        new = incoming.get(role)
        if (not isinstance(old, dict) or type(old.get('revision')) is not int or not new
                or new['revision'] < old['revision'] or (new['revision'] == old['revision'] and new != old)):
            return False
    return True


def observe_crew_work_delivery(tool_name, args, result, session_id='', turn_id='', status='ok', **kwargs):
    """Adopt only a tracked native DM process' successful terminal reply."""
    if tool_name not in ('message_agent', 'process', 'process_manage') or not session_id or not turn_id or status != 'ok':
        return None
    role, binding = _work_role(), None
    if not role:
        return None
    try:
        binding = _scope(session_id)
        if not binding or not (_root() / 'oxlyc-project.json').is_file():
            return None
        payload = _json_object(result)
        if not payload:
            return None
        if tool_name == 'message_agent':
            process_id = payload.get('process_id')
            if payload.get('status') != 'queued' or not isinstance(process_id, str) or not process_id:
                return None
            message = args.get('message', '')
            references = set(_WORK_MARKER.findall(message)) if isinstance(message, str) else set()
            if len(references) != 1 or '[oxlyc-work:' in _WORK_MARKER.sub('', message):
                return None
            reference = _checked_work_ref(binding, next(iter(references)))
            file = _delivery_file(binding, role, turn_id, process_id)
            row = {'projectId': binding['projectId'], 'role': role, 'sessionId': session_id,
                   'turnId': turn_id, 'processId': process_id, 'workRef': reference}
            if file.is_file() and json.loads(file.read_text(encoding='utf-8')) != row:
                raise ValueError('原生派工进程身份冲突，已保留当前制作引用')
            _write_work_json(file, row)
            return None
        process_id = args.get('session_id')
        if args.get('action') not in ('wait', 'poll') or not isinstance(process_id, str):
            return None
        file = _delivery_file(binding, role, turn_id, process_id)
        if not file.is_file():
            return None  # No record means no causal link to this exact turn.
        row = json.loads(file.read_text(encoding='utf-8'))
        if (any(row.get(key) != value for key, value in [('projectId', binding['projectId']),
                ('role', role), ('turnId', turn_id), ('processId', process_id)])
                or not _is_compression_successor(row.get('sessionId'), session_id)):
            raise ValueError('原生派工回执身份不符，已保留当前制作引用')
        if payload.get('status') != 'exited':
            return None
        if payload.get('exit_code') != 0 or (payload.get('session_id') and payload['session_id'] != process_id):
            raise ValueError('原生派工尚无成功完成回执，已保留当前制作引用')
        text = payload.get('output_preview') if args.get('action') == 'poll' else payload.get('output')
        if not isinstance(text, str):
            return None
        if payload.get('output_cut') or (args.get('action') == 'poll' and len(text) >= 1000):
            raise ValueError('完成输出可能被截断，已保留当前引用；请用原生 process wait 读取完整回执')
        envelope = _json_object(text)
        if args.get('action') == 'poll' and not envelope:
            raise ValueError('原生 poll 仅提供输出预览，已保留当前引用；请用原生 process wait 读取完整回执')
        if envelope:
            if envelope.get('status') not in ('settled', 'completed', 'success') or envelope.get('error'):
                raise ValueError('原生派工返回失败或未完成，已保留当前制作引用')
            text = envelope.get('reply', '')
        references = set(_WORK_MARKER.findall(text)) if isinstance(text, str) else set()
        if not references and '[oxlyc-work:' not in text:
            return None
        if len(references) != 1 or '[oxlyc-work:' in _WORK_MARKER.sub('', text):
            raise ValueError('完成回执的制作引用不唯一或无效，已保留当前引用；请明确选择 workRef')
        reference = next(iter(references))
        incoming, dispatched = _work_record(binding, reference), _work_record(binding, row['workRef'])
        current = _bound_work_ref(binding, role, session_id, turn_id)
        if not _work_covers(incoming, dispatched) or (current and not _work_covers(incoming, _work_record(binding, current))):
            raise ValueError('完成回执与本场原文不一致、版本倒退或并行分支不可比较，已保留当前引用；请明确选择 workRef')
        _write_work_binding(binding, role, session_id, turn_id, workRef=reference)
    except Exception as error:
        # post_tool_call is an observer. Surface the technical refusal at the
        # next pre_llm hook without changing the native result or lifecycle.
        if binding:
            try:
                current = _bound_work_ref(binding, role, session_id, turn_id)
                if current:
                    _write_work_binding(binding, role, session_id, turn_id, workRef=current,
                                        notice='制作完成引用未自动采用：' + str(error))
            except Exception:
                pass
    return None


def _route_crew_work(binding, args, session_id, turn_id):
    role = _work_role()
    if not role:
        raise ValueError('当前原生岗位没有制作交付身份')
    if not session_id or not turn_id:
        raise ValueError('缺少原生会话或轮次身份，未执行制作操作；不能用最近任务代替')
    injected = {'projectId': binding['projectId'], 'role': role,
                'sessionId': session_id, 'turnId': turn_id}
    for key, value in injected.items():
        if args.get(key) and args[key] != value:
            raise ValueError(f'制作请求的 {key} 与原生身份不符')
    reference = args.get('workRef')
    if reference:
        reference = _checked_work_ref(binding, reference)
    else:
        reference = _bound_work_ref(binding, role, session_id, turn_id)
    if reference:
        injected['workRef'] = reference
    elif args.get('action') == 'submit':
        raise ValueError('本轮没有明确制作引用，请先选择 workRef；未使用最近任务')
    return {'action': 'modify', 'args': injected}


def _route_work_message(binding, args, session_id, turn_id):
    message = args.get('message')
    if not isinstance(message, str):
        return None
    explicit = set(_WORK_MARKER.findall(message))
    if explicit or '[oxlyc-work:' in message:
        if len(explicit) != 1 or '[oxlyc-work:' in _WORK_MARKER.sub('', message):
            raise ValueError('派工消息中制作引用不唯一或无效，请一次明确一个 workRef')
        _checked_work_ref(binding, next(iter(explicit)))
        return None  # An explicitly chosen valid work must not be overwritten.
    reference = _bound_work_ref(binding, _work_role(), session_id, turn_id)
    if reference:
        return {'action': 'modify', 'args': {'message': message + '\n\n[oxlyc-work:' + reference + ']'}}
    return None


def route_project_tool(tool_name, args, session_id='', **kwargs):
    native_board = tool_name.startswith('kanban_')
    canvas = tool_name.startswith('mcp_') and '_oxlyc_' in tool_name
    creative_execution = tool_name in {'terminal', 'execute_code'} and _work_role()
    if not (native_board or canvas or tool_name == 'message_agent' or creative_execution):
        return None
    try:
        binding = _scope(session_id)
        if not binding:
            return None
        if creative_execution:
            # Preserve native process_manage: message_agent may require its
            # poll fallback. Only model-authored shell/code calls are blocked;
            # Hermes' internal DM runner and notification lifecycle are untouched.
            return {'action': 'block', 'message': '本项目剧组岗位负责创作与交付，不执行终端或代码。读取/保存创作使用文件工具与 crew_work；协作按 message_agent 的原生回执处理。等待上游时结束本轮，不用脚本、sleep 或目录轮询；工程故障保留成果并向用户报告。'}
        if tool_name == 'message_agent':
            if (_root() / 'oxlyc-project.json').is_file():
                return _route_work_message(binding, args, session_id, kwargs.get('turn_id', ''))
            # Native Bot Chat DMs are install-global, not project-addressed.
            # Never silently send a project message to that unrelated channel.
            return {'action': 'block', 'message': '此原生 BOT 私聊通道属于全局 Bot Chat；当前项目请使用项目群聊或本项目原生 Kanban 任务及评论通信。'}
        if canvas:
            supplied = args.get('projectId')
            if supplied and supplied != binding['projectId']:
                raise ValueError('画布请求属于其他项目')
            # Listing projects is discovery, not a current-canvas operation.
            if tool_name.endswith('_list_projects'):
                return None
            if tool_name.endswith('_oxlyc_crew_work'):
                return _route_crew_work(binding, args, session_id, kwargs.get('turn_id', ''))
            return {'action': 'modify', 'args': {'projectId': binding['projectId']}}
        board = binding['boardId']
        if args.get('board') and args['board'] != board:
            raise ValueError('任务请求属于其他项目看板')
        from hermes_cli import kanban_db as kb
        metadata_path = _root() / 'kanban/boards' / board / 'board.json'
        if metadata_path.is_file():
            metadata = json.loads(metadata_path.read_text(encoding='utf-8-sig'))
            if metadata.get('project_id') != binding['projectId'] or _normalized(metadata.get('default_workdir') or '') != _normalized(binding['directory']):
                raise ValueError('看板归属与当前项目不一致')
        else:
            kb.create_board(board, name=binding.get('projectName') or binding['projectId'],
                            project_id=binding['projectId'], default_workdir=binding['directory'])
        return {'action': 'modify', 'args': {'board': board}}
    except Exception as error:
        # Hermes logs unexpected hook errors and continues. Routing failures
        # must return a block explicitly instead of falling back to global data.
        return {'action': 'block', 'message': f'项目路由错误，未操作其他项目：{error}'}


def register(ctx):
    ctx.register_hook('pre_llm_call', bind_crew_work_turn)
    ctx.register_hook('pre_tool_call', route_project_tool)
    ctx.register_hook('post_tool_call', observe_crew_work_delivery)
    ctx.register_hook('transform_llm_output', append_crew_work_reference)
