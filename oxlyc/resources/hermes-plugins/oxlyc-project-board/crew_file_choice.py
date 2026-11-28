"""User-directed supplemental file lookup. Waiting performs no model requests.

Uses the public tool_execution middleware, outside pre-tool authorization locks.
Requests and answers are separate, project/run-scoped files; only the desktop
answer endpoint writes answers. Tools remain registered with their permissions.
"""
from contextlib import closing
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sqlite3
import threading
import time

FILE_TOOLS = {'read_file', 'search_files', 'terminal', 'execute_code', 'browser_exec', 'write_file', 'patch'}
_lock = threading.Lock()
_input_spec = importlib.util.spec_from_file_location('oxlyc_input', Path(__file__).with_name('crew_input.py'))
inputs = importlib.util.module_from_spec(_input_spec)
_input_spec.loader.exec_module(inputs)


def is_video_root(body):
    try:
        body = inputs.normalize_envelope(body)
    except ValueError:
        return False
    return bool(re.search(r'^task_kind:\s*video_prompt\s*$', body, re.M)
                and re.search(r'^(?:plan_gate:\s*director-plan/v1|stage:\s*root_orchestration)\s*$', body, re.M))


def creative_lookup_error(root, tool_name, args, board):
    """Creative workers read project material, not application implementations.
    Paths come from board/provisioning, never a fixed drive or installation name.
    This is workflow scope, not a replacement for Hermes' tool authorization.
    """
    if tool_name not in ('read_file', 'search_files'):
        return '导演创作任务不执行脚本、不修改程序或临时文件。按 skill_view 与当前卡字段说明创作，用 kanban_save_draft 保存；验收错误只修回执指出的字段。系统故障用 kanban_block 说明，不研究源码。'
    metadata = json.loads((root / 'kanban' / 'boards' / board / 'board.json').read_text(encoding='utf-8'))
    workdir = Path(metadata['default_workdir']).resolve()
    raw = args.get('path') or '.'
    if not isinstance(raw, str):
        return '文件路径无效，请使用当前项目或用户提供的明确资料位置。'
    target = _path({'workdir': workdir}, raw)
    excluded = [root.resolve()]
    runtime = _read(Path(__file__).with_name('crew-gate-runtime.json')) or {}
    for item in runtime.get('creativeExcludedRoots', []):
        if isinstance(item, str) and Path(item).is_absolute():
            excluded.append(Path(item).resolve())
    # The loaded Hermes package is authoritative even after an upstream update.
    import hermes_constants
    source = getattr(hermes_constants, '__file__', None)
    if source:
        excluded.append(Path(source).resolve().parent)
    if (any(target == path or target.is_relative_to(path) for path in excluded)
            or any(part.lower() in ('.runtime', '.git', 'node_modules', 'app.asar') for part in target.parts)
            or (tool_name == 'search_files' and any(path.is_relative_to(target) for path in excluded))):
        return '这是应用/Hermes 源码或运行数据，不是剧本资料。导演无需研究校验实现；用 skill_view 查字段、kanban_read_result 读正式材料，按 kanban_save_draft 回执继续。系统故障请 kanban_block 说明，不换路径反复搜索。'
    return None


def context(root):
    board = os.environ.get('HERMES_KANBAN_BOARD', '')
    task = os.environ.get('HERMES_KANBAN_TASK', '')
    run = os.environ.get('HERMES_KANBAN_RUN_ID', '')
    if not re.fullmatch(r'oxlyc-[0-9a-f]{20}', board) or not re.fullmatch(r'[A-Za-z0-9_-]+', task) or not run.isdigit():
        return None
    directory = root / 'kanban' / 'boards' / board
    metadata = json.loads((directory / 'board.json').read_text(encoding='utf-8'))
    project = metadata.get('project_id', '')
    if board != 'oxlyc-' + hashlib.sha256(project.encode()).hexdigest()[:20]:
        raise ValueError('项目看板归属不匹配')
    with closing(sqlite3.connect((directory / 'kanban.db').as_uri() + '?mode=ro', uri=True)) as conn:
        row = conn.execute('SELECT body, assignee, status, current_run_id FROM tasks WHERE id=?', (task,)).fetchone()
    if not row or row[1] != 'film-director' or not is_video_root(row[0] or ''):
        return None
    if row[2] != 'running' or row[3] != int(run):
        raise ValueError('任务已停止或运行版本已变化')
    return dict(directory=directory, projectId=project, taskId=task, runId=int(run), workdir=Path(metadata['default_workdir']),
                complete_script=inputs.has_complete_input(root, project, metadata['default_workdir'], row[0] or ''), board=board)


def _read(file):
    try:
        return json.loads(file.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return None


def _write(file, value):
    temp = file.with_suffix('.tmp-' + str(threading.get_ident()))
    temp.write_text(json.dumps(value, ensure_ascii=False), encoding='utf-8')
    os.replace(temp, file)


def _answers(ctx):
    directory = ctx['directory'] / 'file-decisions'
    for file in directory.glob('*.answer.json'):
        answer = _read(file)
        request = _read(file.with_name(file.name.replace('.answer.json', '.request.json')))
        if request and answer and request.get('taskId') == ctx['taskId'] and request.get('projectId') == ctx['projectId']:
            yield answer


def _path(ctx, value):
    target = Path(value)
    return (target if target.is_absolute() else ctx['workdir'] / target).resolve()


def allowed_read(ctx, tool_name, args):
    if tool_name not in ('read_file', 'search_files') or not isinstance(args.get('path'), str):
        return False
    target = _path(ctx, args['path'])
    if tool_name == 'read_file' and target == (ctx['workdir'] / 'AGENTS.md').resolve():
        return True
    if not ctx.get('complete_script', True) and target.is_relative_to(ctx['workdir'].resolve()):
        return True  # A file-based root still needs to read its current project script.
    for answer in _answers(ctx):
        if answer.get('choice') != 'have' or not answer.get('location'):
            continue
        granted = _path(ctx, answer['location'])
        if target == granted or (answer.get('isDirectory') is True and target.is_relative_to(granted)):
            return True
    return False


def _result(answer):
    choice = answer['choice']
    instruction = {
        'have': '用户已提供位置。只读取该文件，或只在提供的目录内查找；不要继续猜测旧项目位置。',
        'missing': '用户确认没有这份补充资料。停止寻找，使用当前剧本与岗位字段说明继续；不得假装已读取。若缺少必需内容，只说明具体缺口。',
        'skip': '用户要求跳过本次额外资料查找。直接依据现有材料继续，不再搜索或重复询问这个环节。',
    }[choice]
    return json.dumps(dict(ok=True, file_decision=choice, location=answer.get('location', ''), instruction=instruction), ensure_ascii=False)


def wait_for_choice(root, ctx, purpose, tool_name='', from_model_gate=False):
    # Serialized per worker so parallel speculative searches show one question.
    with _lock:
        for previous in _answers(ctx):
            if previous.get('choice') in ('missing', 'skip'):
                return previous
        key = hashlib.sha256(f"{ctx['taskId']}:{ctx['runId']}:{purpose}".encode()).hexdigest()
        directory = ctx['directory'] / 'file-decisions'
        directory.mkdir(parents=True, exist_ok=True)
        request_file = directory / (key + '.request.json')
        answer_file = directory / (key + '.answer.json')
        request = dict(schema='crew-file-choice/v1', id=key, projectId=ctx['projectId'], taskId=ctx['taskId'],
                       runId=ctx['runId'], purpose=purpose[:500], tool=tool_name, createdAt=int(time.time() * 1000))
        if not request_file.exists():
            _write(request_file, request)
        activity = {'last_touch': time.monotonic(), 'start': time.monotonic()}
        closed = False
        try:
            while True:
                try:
                    current = context(root)
                except ValueError:
                    closed = True
                    raise
                if not current or current['runId'] != ctx['runId']:
                    raise ValueError('任务已停止，问题不再有效')
                from tools.interrupt import is_interrupted
                if not from_model_gate and is_interrupted():
                    raise ValueError('用户已停止任务')
                answer = _read(answer_file)
                if answer and answer.get('choice') in ('have', 'missing', 'skip'):
                    closed = True
                    return answer
                # Filesystem heartbeat lets the UI discard dead/stopped workers.
                request_file.touch()
                from tools.environments.base import touch_activity_if_due
                touch_activity_if_due(activity, 'waiting for user file location')
                time.sleep(1)
        finally:
            if closed:
                (directory / (key + '.closed')).touch()


def hold_model_request(root, request, **kwargs):
    """A native tool deadline is not a user answer. Keep any following provider
    request parked too; do not alter tool visibility or provider payloads."""
    ctx = context(root)
    if ctx is None:
        return None
    for file in (ctx['directory'] / 'file-decisions').glob('*.request.json'):
        pending = _read(file)
        if (pending and pending.get('taskId') == ctx['taskId'] and pending.get('runId') == ctx['runId']
                and not file.with_name(file.name.replace('.request.json', '.closed')).exists()
                and not file.with_name(file.name.replace('.request.json', '.answer.json')).exists()):
            wait_for_choice(root, ctx, pending['purpose'], pending.get('tool', ''), from_model_gate=True)
    return None


def execute(root, tool_name, args, next_call, **kwargs):
    if tool_name not in FILE_TOOLS:
        return next_call(args)
    try:
        ctx = context(root)
        if ctx is None:
            return next_call(args)
        error = creative_lookup_error(root, tool_name, args, ctx['board'])
        if error:
            return json.dumps(dict(ok=False, error=error), ensure_ascii=False)
        if allowed_read(ctx, tool_name, args):
            return next_call(args)
        target = str(args.get('path') or args.get('pattern') or '').strip()[:300]
        if tool_name == 'read_file' and re.fullmatch(r'references[/\\](?:root-plan|root-dispatch|final-delivery|revisions|knowledge-index|(?:cinedance|lira)-director-0[1-4])\.md', target):
            return json.dumps(dict(ok=False, code='skill_reference_route',
                error='这是导演 skill 内的资料，不是缺失的项目文件；请用 skill_view 读取，无需询问用户文件位置。',
                next_call={'name': 'skill_view', 'arguments': {'name': 'film-directing', 'file_path': target.replace('\\', '/')}}), ensure_ascii=False)
        purpose = ('导演准备查找补充文件' + ('：' + target if target else '，用于继续当前任务') + '。这份资料是否已有？')
        # Do not expose raw shell/code arguments or run an unchosen operation.
        return _result(wait_for_choice(root, ctx, purpose, tool_name))
    except (OSError, ValueError, KeyError, sqlite3.Error) as exc:
        return json.dumps(dict(ok=False, error='文件选择未完成：' + str(exc)[:200]), ensure_ascii=False)


def request(root, args, **kwargs):
    try:
        ctx = context(root)
        if ctx is None:
            raise ValueError('仅用于本项目当前的导演视频根任务')
        purpose = str(args.get('purpose') or '').strip()
        if not purpose or len(purpose) > 500:
            raise ValueError('请用500字以内说明需要什么文件及用途')
        return _result(wait_for_choice(root, ctx, purpose))
    except (OSError, ValueError, KeyError, sqlite3.Error) as exc:
        return json.dumps(dict(ok=False, error=str(exc)[:200]), ensure_ascii=False)


SCHEMA = {'name': 'kanban_request_file', 'description': '在猜测路径或寻找额外剧本、格式样例、参考文件前，先询问用户。界面提供已有并填写位置、没有、跳过三个按钮。工具自动等待用户，等待时不要并行调用其他工具寻找文件。已提供位置或当前项目AGENTS.md不重复询问。',
          'parameters': {'type': 'object', 'properties': {'purpose': {'type': 'string', 'description': '说明具体需要什么文件、用途以及缺少它对当前任务的影响；不要包含命令或源码。'}}, 'required': ['purpose']}}
