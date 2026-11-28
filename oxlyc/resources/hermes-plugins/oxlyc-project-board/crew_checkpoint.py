"""Small model-facing checkpoints and safe request telemetry, not creative QA."""
import hashlib
import json
import re
from urllib.parse import urlparse

_usage_seen = set()
_sequence = {}
_defaults = {}
_routes = {}


class ToolSurfaceError(ValueError):
    """A platform capability failure, never a request to rewrite creative work."""


def run_key(ctx):
    return str(ctx['directory']), ctx['task_id'], ctx['run_id']


def kanban_catalog():
    # Native dispatcher workers receive the Kanban toolset. Only inspect that
    # catalog, not the global registry; actual dispatch repeats session policy.
    from model_tools import get_tool_definitions
    from tools.tool_search import scoped_deferrable_names
    definitions = get_tool_definitions(enabled_toolsets=['kanban'], quiet_mode=True, skip_tool_search_assembly=True)
    return definitions, scoped_deferrable_names(definitions)


def tool_routes(request, required):
    """Never append API tool schemas after Hermes snapshots valid_tool_names."""
    names = {field(field(t, 'function', t), 'name') for t in request.get('tools', [])}
    managed = {'kanban_show', 'kanban_complete', 'kanban_create', 'kanban_save_draft',
               'kanban_read_result', 'kanban_read_input', 'kanban_request_file', 'kanban_update_dispatch', 'kanban_adopt_department_source', 'kanban_save_prompt_unit', 'kanban_save_camera_section'}
    routes = {name: name for name in managed & names}
    if 'tool_call' in names:
        try:
            definitions, deferred = kanban_catalog()
        except Exception as exc:
            raise ToolSurfaceError('无法核对 Hermes 的项目工具目录（' + type(exc).__name__ + '）') from exc
        available = {field(field(t, 'function', t), 'name') for t in definitions}
        for name in (managed - names) & available & set(deferred):
            routes[name] = 'tool_call'
    missing = sorted(set(required) - routes.keys())
    if missing:
        raise ToolSurfaceError('当前会话缺少合法调用入口：' + '、'.join(missing))
    return routes


def invocation(ctx, name, arguments):
    route = _routes.get(run_key(ctx), {}).get(name)
    if route == name:
        return {'name': name, 'arguments': arguments}
    if route == 'tool_call':
        return {'name': 'tool_call', 'arguments': {'calls': [{'name': name, 'arguments': arguments}]}}
    return None  # Do not fabricate a direct callable when no request was inspected.


def add_notice(request, notice, api_mode=None):
    """Preserve native tool tables and each transport's system-message shape."""
    value = dict(request)
    if api_mode == 'anthropic_messages' or 'system' in request:
        system = request.get('system') or ''
        if isinstance(system, str):
            value['system'] = system + notice
        elif isinstance(system, list):
            value['system'] = [*system, {'type': 'text', 'text': notice}]
    elif 'input' in request and 'messages' not in request:
        value['instructions'] = (request.get('instructions') or '') + notice
    elif isinstance(request.get('messages'), list):
        messages = list(request['messages'])
        if messages and isinstance(messages[0], dict) and messages[0].get('role') in ('system', 'developer') and isinstance(messages[0].get('content'), str):
            messages[0] = {**messages[0], 'content': messages[0]['content'] + notice}
        elif all(isinstance(m, dict) for m in messages):
            messages.insert(0, {'role': 'system', 'content': notice})
        value['messages'] = messages
    return value


def field(value, name, default=None):
    return value.get(name, default) if isinstance(value, dict) else getattr(value, name, default)


def task_facts(task):
    """Read task envelopes, including a leading JSON object plus annotations.

    Only top-level envelope fields count, never arbitrary JSON inside a script.
    """
    body = task.get('body') or ''
    try:
        value = json.JSONDecoder().raw_decode(body.lstrip())[0] if isinstance(body, str) else body
    except (ValueError, TypeError):
        value = None
    if isinstance(value, dict):
        brief = value.get('crew_brief') or value.get('brief') or {}
        return {'stage': value.get('stage'), 'task_kind': value.get('task_kind') or field(brief, 'task_kind'),
                'department_projection': value.get('department_projection')}
    body = body if isinstance(body, str) else ''
    return {name: (match[1] if (match := re.search(r'^' + name + r':\s*([^\s]+)\s*$', body, re.M)) else None)
            for name in ('stage', 'task_kind', 'department_projection')}


def content_digest(draft):
    # Metadata, empty scaffolding, IDs and timestamps do not count as written work.
    ignored = {'schema', 'status', 'brief_hash', 'request_id', 'project_id', 'updated_at', 'created_at',
               'unit_id', 'cut_id', 'block_id', 'brief_id', 'task_id', 'root_task_id', 'shot_id'}
    def prune(value):
        if isinstance(value, dict):
            return {k: cleaned for k, v in value.items() if k not in ignored
                    and (cleaned := prune(v)) not in (None, {}, [])}
        if isinstance(value, list):
            return [cleaned for v in value if (cleaned := prune(v)) not in (None, {}, [])]
        return value if isinstance(value, str) and value.strip() else None
    content = prune(draft.get('result', {}))
    return hashlib.sha256(json.dumps(content, sort_keys=True, ensure_ascii=False).encode()).hexdigest() if content else ''


def delivery_progress_digest(draft):
    """Count structural repairs once creative content exists, excluding metadata.

    Empty asset bindings and numeric corrections can fix a real contract error.
    IDs, timestamps and empty initial scaffolds still earn no credit.
    """
    if not content_digest(draft):
        return ''
    ignored = {'brief_hash', 'request_id', 'project_id', 'updated_at', 'created_at',
               'unit_id', 'cut_id', 'block_id', 'brief_id', 'task_id', 'root_task_id', 'shot_id'}
    def clean(value):
        if isinstance(value, dict):
            return {key: clean(item) for key, item in value.items() if key not in ignored}
        if isinstance(value, list):
            return [clean(item) for item in value]
        return value
    return hashlib.sha256(json.dumps(clean(draft.get('result', {})), sort_keys=True,
                                     ensure_ascii=False).encode()).hexdigest()


def next_step(task, draft):
    result = draft.get('result') or {}
    brief = (result.get('brief') or {}) if isinstance(result, dict) else {}
    if not isinstance(result, dict) or not isinstance(brief, dict):
        return {'stage': 'repair_structure', 'instruction': '修正草稿对象结构；保留已写正文。'}
    if creative_task(task):
        if typed_final(task):
            return {'stage': 'program_assembly', 'instruction': '按导演 prompt_plan.units 依次调用 kanban_save_prompt_unit，传 draft_version、variant=<用户目标秒数>s（未指定30s）、shot_ids、assemble_from_handoffs=true，省略 prompt。程序直接组装；全部保存后用最新 complete_result 验收，不能自行重写正文。'}
        if task.get('assignee') == 'film-director':
            units = (brief.get('prompt_plan') or {}).get('units') or []
            saved = len(units) if isinstance(units, list) else 0
            return {'stage': 'plan_and_dispatch', 'saved_units': saved, 'instruction': f'导演辅助分组已存 {saved} 条（最终分组由摄影交付）。每次 kanban_save_draft 保存一个完整导演语境或分镜，成功后沿用回执 version 保存下一条；不要在单次回复中构造多个单元。按本岗 references/workflow.md 保存其余导演节拍、估时、对白原文与 cut_plan。创建真实表演卡，再创建依赖导演和表演的摄影卡，美术独立，最终只依赖表演和摄影；记录真实ID后完成。'}
        if task.get('assignee') == 'cinematographer':
            cuts = result.get('cuts') or []
            count = len(cuts) if isinstance(cuts, list) else 0
            return {'stage': 'structured_handoff', 'saved_cuts': count, 'instruction': f'本工作流摄影交接已存 {count} 个 CUT。用 kanban_save_draft 保存完整 cinematography-handoff/v2；每次只追加一个 CUT，成功后沿用最新 version。kanban_save_camera_section 不适用于 director-acting-dp/v1。读同轮导演与表演正式结果，逐事件响应；不写最终提示词。'}
        return {'stage': 'structured_handoff', 'instruction': '读取同轮正式父任务，按本岗 references/handoff-contract.md 用 kanban_save_draft 保存完整表演事件或摄影逐事件响应；不写最终提示词。摄影同时负责灯光，实际冲突交导演裁决。'}
    if typed_final(task):
        variants = result.get('variants') or {}
        counts = {key: len(units) for key, units in variants.items() if isinstance(units, list)} if isinstance(variants, dict) else {}
        return {'stage': 'prompt_units', 'saved_units': counts,
                'instruction': f'当前目标版本已存{sum(counts.values())}条。只按同轮摄影prompt_plan.units组装当前模板，assemble_from_handoffs=true，不手写正文。尊重摄影最终分组；缺少拆分说明仅提醒。全场覆盖后使用complete_result验收。'}
    if typed_camera(task):
        cuts = result.get('cuts') or []
        ids = [c.get('cut_id') for c in cuts if isinstance(c, dict)] if isinstance(cuts, list) else []
        return {'stage': 'camera_sections', 'saved_cuts': ids, 'overview_saved': bool(result.get('shot_intent')),
                'instruction': '摄影已存 CUT：' + ('、'.join(str(i) for i in ids) or '无') + '。先 kanban_save_camera_section(section=overview) 保存全场摄影原则，再 section=cut 每次保存一个完整镜头。读取相应源要求后立即逐镜落草稿，不等整场分析结束。程序建立标准 cinematography-handoff/v2 和锁定时长；忽略任务卡中手写的其他 schema 拼法，不另造格式。已存镜头不重写；全部齐全后用 complete_result 完整验收。'}
    if task_facts(task)['stage'] == 'root_orchestration':
        if not brief.get('story_intent'):
            return {'stage': 'outline', 'instruction': '先读当前卡与 references/root-plan.md，保存 /result/schema=director-plan/v1、/result/brief 对象及 brief 内的身份、story_intent、全场自然时长和必要人物关系。先形成全场创作骨架，不在这一轮写完所有表和全部派工。'}
        total = brief.get('total_duration')
        blocks = brief.get('performance_blocks') or []
        ends = [v.get('end_seconds', 0) for v in blocks if isinstance(v, dict)] if isinstance(blocks, list) else []
        if not ends or (isinstance(total, (int, float)) and max((n for n in ends if isinstance(n, (int, float))), default=0) < total):
            return {'stage': 'performance', 'instruction': '按全场骨架继续保存少量完整 performance_blocks，保留对白、并发反应和不可截断表演。核对全时段；不用把已存正文重写一遍。'}
        cuts = brief.get('cut_plan') or []
        duration = sum(v.get('duration', 0) for v in cuts if isinstance(v, dict) and isinstance(v.get('duration'), (int, float))) if isinstance(cuts, list) else 0
        if not cuts or (isinstance(total, (int, float)) and duration < total):
            return {'stage': 'cuts', 'instruction': '继续保存少量 cut_plan 与必要连续性/参考事实。存储批次不是切镜，不因分批写入改变完整表演或总时长。'}
        return {'stage': 'dispatch', 'instruction': '按 references/root-dispatch.md 核对其余必填事实，再创建真实部门与最终卡；将返回 ids 存入 metadata。全场统一验收，只有 kanban_complete 成功才算完成；不为可选附表补派工作。'}
    return {'stage': 'units', 'instruction': '先读正式同版本依赖；再按 CUT 或一条完整提示词逐段保存。完成全部单元后统一验收，不拼接半截 JSON，不重写无关已存正文。'}


def pending_submission(response):
    """Allow an already returned save/complete to execute before an idle stop.
    The next provider boundary verifies that it actually saved content; even a
    malformed/deferred tool call cannot buy another model request indefinitely.
    """
    choices = field(response, 'choices') or []
    message = field(choices[0], 'message') if isinstance(choices, list) and choices else response
    calls = field(message, 'tool_calls') or []
    names = [field(field(call, 'function'), 'name') for call in calls] if isinstance(calls, list) else []
    for container in (field(response, 'content'), field(response, 'output')):
        if isinstance(container, list):
            names += [field(item, 'name') for item in container if field(item, 'type') in ('tool_use', 'function_call')]
    # Any already-returned tool call gets to finish before the next paid request.
    # Successful unique reads can earn bounded preparation credit; merely asking
    # for a tool (including unknown/malformed calls) never earns progress.
    return any(isinstance(name, str) and name for name in names)


def prepare(request, ctx, task, draft, save_schema, state, **meta):
    if not isinstance(request, dict) or not isinstance(request.get('tools'), list):
        return request  # Unknown tool transport remains Hermes-owned.
    required = {'kanban_show', 'kanban_save_draft', 'kanban_read_result', 'kanban_complete'}
    final = typed_final(task)
    camera = typed_camera(task)
    if final:
        required = required - {'kanban_save_draft'} | {'kanban_save_prompt_unit'}
    elif camera:
        required = required - {'kanban_save_draft'} | {'kanban_save_camera_section'}
    if task_facts(task)['stage'] == 'root_orchestration':
        required.add('kanban_create')
    if meta.get('sealed_input'):
        required.add('kanban_read_input')
    routes = tool_routes(request, required)
    _routes[run_key(ctx)] = routes
    step = next_step(task, draft)
    wrapped = sorted(name for name, route in routes.items() if route == 'tool_call')
    direct = sorted(name for name, route in routes.items() if route == name)
    notice = '\n[OXLYC 已核对的调用入口] 直接工具：' + '、'.join(direct) + '。'
    if wrapped:
        notice += ('延迟工具：' + '、'.join(wrapped) + '。只能用 tool_call(calls=[{"name":"目标工具名","arguments":{实际参数}}])，'
                   '不要直接调用延迟工具名。每个 tool_call 只放一个本地工具；多个独立读取可在同一响应分别调用多个 tool_call，不能塞入一个 calls 数组。'
                   '首次路由成功后不得再 tool_describe/探测同一工具。Wiki 等其他延迟工具也遵守此规则。')
    if final:
        notice += '最终只用 kanban_save_prompt_unit 的 assemble_from_handoffs=true、variant=<用户目标秒数>s（未指定30s）、shot_ids，省略prompt。程序读取真实交接按摄影最终分组组装；只执行当前模板，缺项返回责任岗位。首次draft_version为空，后续用回执version。'
    elif camera:
        notice += ('摄影用 kanban_save_camera_section，先 tool_describe 一次取得定义。section=overview 写全场原则；section=cut 每次仅写一个 CUT 的扁平创作字段及本镜必见项。'
                   '首次 draft_version=""，随后用回执 version。工具承担身份、时长、嵌套外壳；不手写 changes/metadata/schema，也不生成整场交付大 JSON。'
                   '单次只一个 section，最多24000字符。不能看清的要求据实标注 partial/not_covered 并提出导演裁决，不改对白、表演或时长。'
                   '仅已有字段的受限修订沿用原补丁工具。')
    else:
        notice += ('保存参数（不是新增的直接工具定义）：draft_version 首次为空字符串，后续沿用成功回执 version；'
               'changes 每项只有 path/value，path=/result/字段，或 /result/数组/- 追加；先创建父字段，每批最多 24000 字符。'
               )
    notice += ('kanban_read_result 可读 task_id、draft=true、section、version、offset；kanban_read_input 使用 offset/version。'
               'skill 里的 references/... 必须用 skill_view(name=本岗技能名,file_path="references/文件名.md")，不走项目文件读取。')
    notice += '\n[OXLYC 交稿阶段] ' + step['instruction']
    if state.get('format_failures'):
        notice += ' 上次工具参数格式错误或不完整：仅提交一个小的完整保存调用，先核对 JSON 外壳、字段和值，不重写整场。'
    if state.get('length_failures'):
        notice += ' 上次回复被截断；请缩短单次保存内容，保留已有草稿。'
    if state.get('idle_requests', 0) >= 12:
        notice += (' 连续请求尚未产生交付进展。若正文已写完，继续完成必要派工或按最新回执验收；'
                   '若检查指出问题，只修对应字段。新建真实任务、有效字段修正都算进展；不要重写正文来重置计数，'
                   '避免重复读取同版本资料。')
    return add_notice(request, notice, meta.get('api_mode'))


def typed_final(task):
    facts = task_facts(task)
    return (facts['stage'] == 'final_synthesis' and facts['task_kind'] == 'video_prompt'
            and 'crew-repair-scope/v1 ' not in (task.get('body') or ''))


def creative_task(task):
    return bool(re.search(r'^\s*creative_workflow:\s*director-acting-dp/v1\s*$', task.get('body') or '', re.M))


def typed_camera(task):
    facts = task_facts(task)
    return (not creative_task(task) and task.get('assignee') == 'cinematographer' and facts['stage'] in ('department_handoff', 'department_work')
            and facts['task_kind'] == 'video_prompt' and 'crew-repair-scope/v1 ' not in (task.get('body') or ''))


def stage_effort(request, task, state):
    """Keep profile low by default; raise only for final synthesis or hard repairs.
    Never invent effort for unknown providers; never set Astra-incompatible 'none'.
    """
    if not isinstance(request, dict) or not isinstance(task, dict):
        return request
    current = request.get('reasoning_effort')
    if current in ('high', 'max', 'xhigh', 'medium'):
        return request  # Preserve an already elevated or explicit caller choice.
    facts = task_facts(task)
    hard = bool(state.get('length_failures') or state.get('format_failures') or state.get('unusable_responses'))
    repair = 'crew-repair-scope/v1 ' in (task.get('body') or '') or facts['stage'] == 'director_revision'
    final = facts['stage'] == 'final_synthesis' and facts['task_kind'] == 'video_prompt' and not creative_task(task)
    if not (final or (hard and repair)):
        return request
    # medium is enough for synthesis/repair; gates and schemas stay untouched.
    return {**request, 'reasoning_effort': 'medium'}


def budget_request(request, ctx, **meta):
    """Known official model only. Preserve explicit budgets and unknown providers."""
    if not isinstance(request, dict):
        return request
    # Stage-aware effort is orthogonal to DeepSeek token defaults and safe for
    # Astra (none/minimal already mapped to low by astraPolicy / modelRuntimeConfig).
    task = meta.get('task') if isinstance(meta.get('task'), dict) else None
    state = meta.get('progress_state') if isinstance(meta.get('progress_state'), dict) else {}
    if task is not None:
        request = stage_effort(request, task, state)
    url = urlparse(meta.get('base_url') or '')
    model = request.get('model')
    if (meta.get('api_mode') != 'chat_completions' or url.scheme != 'https'
            or url.hostname != 'api.deepseek.com' or url.port not in (None, 443)
            or not re.fullmatch(r'/(?:v1/?|beta/?)?', url.path)
            or model not in ('deepseek-flash', 'deepseek-v4-pro', 'deepseek-v4-flash')):
        return request
    key = (str(ctx['directory']), ctx['task_id'], ctx['run_id'], model, meta.get('api_call_count'))
    limit_keys = ('max_tokens', 'max_completion_tokens', 'max_output_tokens')
    extra = request.get('extra_body') or {}
    if isinstance(extra, dict) and any(k in extra for k in limit_keys):
        return request
    explicit = any(k in request or (isinstance(extra, dict) and k in extra) for k in limit_keys)
    # 64K leaves headroom over the observed 37K reasoning + one <=24K-char
    # save. It is a bounded app default, NOT the provider maximum or a quality claim.
    if not explicit:
        if meta.get('api_call_count') is not None:
            _defaults[key] = 65536
        return {**request, 'max_tokens': 65536}
    # Hermes can inject a smaller ephemeral cap on the SAME call's retry. Only
    # restore an app-owned default, never an explicitly configured caller budget.
    if key in _defaults and isinstance(request.get('max_tokens'), int) and request['max_tokens'] < _defaults[key]:
        return {**request, 'max_tokens': _defaults[key]}
    return request


def write_usage(ctx, row, response_id=None):
    key = (str(ctx['directory']), ctx['task_id'], ctx.get('run_id'), response_id)
    if response_id and key in _usage_seen:
        return
    target = ctx['directory'] / 'logs' / (ctx['task_id'] + '.usage.jsonl')
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open('a', encoding='utf-8') as stream:
        stream.write(json.dumps(row) + '\n')
    if response_id:
        _usage_seen.add(key)


def record_call(ctx, request, response, reason, **meta):
    def number(value):
        return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None
    usage = field(response, 'usage')
    incoming = number(field(usage, 'prompt_tokens', field(usage, 'input_tokens')))
    outgoing = number(field(usage, 'completion_tokens', field(usage, 'output_tokens')))
    if incoming is not None and field(usage, 'prompt_tokens') is None:
        incoming += (number(field(usage, 'cache_read_input_tokens')) or 0) + (number(field(usage, 'cache_creation_input_tokens')) or 0)
    response_id = field(response, 'id')
    key = (str(ctx['directory']), ctx['task_id'], ctx['run_id'])
    _sequence[key] = _sequence.get(key, 0) + 1
    row = dict(run_id=ctx['run_id'], request_sequence=_sequence[key], api_call=meta.get('api_call_count'),
               finish_reason=reason, input_tokens=incoming, output_tokens=outgoing,
               usage_available=incoming is not None and outgoing is not None,
               output_limit={k: request[k] for k in ('max_tokens', 'max_completion_tokens', 'max_output_tokens') if number(request.get(k)) is not None})
    row['observed_finish_reason'] = meta.get('observed_finish_reason', reason)
    diagnostic = meta.get('response_diagnostic') or {}
    if diagnostic.get('tool_arguments_status') in ('invalid_or_incomplete', 'save_envelope_repaired'):
        row['tool_arguments_status'] = diagnostic['tool_arguments_status']
        row['invalid_tool_count'] = diagnostic['invalid_tool_count']
        if diagnostic.get('parse_errors'):
            row['parse_errors'] = diagnostic['parse_errors']
    extra = request.get('extra_body') or {}
    row['extra_output_limit'] = {k: extra[k] for k in ('max_tokens', 'max_completion_tokens', 'max_output_tokens')
                                 if isinstance(extra, dict) and number(extra.get(k)) is not None}
    row['reasoning_effort'] = request.get('reasoning_effort') if request.get('reasoning_effort') in ('none', 'low', 'medium', 'high', 'max', 'xhigh') else None
    row['thinking'] = field(field(request.get('extra_body'), 'thinking'), 'type')
    if row['thinking'] not in ('enabled', 'disabled'):
        row['thinking'] = None
    row['limit_source'] = 'request' if row['output_limit'] or row['extra_output_limit'] else 'service_default_unknown'
    default_key = (str(ctx['directory']), ctx['task_id'], ctx['run_id'], request.get('model'), meta.get('api_call_count'))
    if default_key in _defaults and request.get('max_tokens') == _defaults[default_key]:
        row['limit_source'] = 'oxlyc_worker_default'
    # Only counters/control parameters. No prompt, tool arguments, API key, URL or reasoning.
    target = ctx['directory'] / 'logs' / (ctx['task_id'] + '.model-calls.jsonl')
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open('a', encoding='utf-8') as stream:
        stream.write(json.dumps(row) + '\n')
    if row['usage_available'] and isinstance(response_id, str) and response_id:
        write_usage(ctx, dict(api_call=meta.get('api_call_count'), input_tokens=incoming,
                             output_tokens=outgoing, total_tokens=incoming + outgoing), response_id)
