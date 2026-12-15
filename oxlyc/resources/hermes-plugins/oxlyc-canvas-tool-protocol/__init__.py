"""Check the scoped canvas catalog and recover supported canvas protocol replies."""

import copy
import json
import math
import re
import time
import uuid
from types import SimpleNamespace


_PIPES = r"\s*[|｜]\s*(?:[|｜]\s*)?"
_MARK = _PIPES + "DSML" + _PIPES
_READER = re.compile(r"(?:mcp__canvas_[0-9a-f]{20}_v[1-9][0-9]*__)?oxlyc_read_chat_attachment")
_RUN = re.compile(r"mcp__canvas_[0-9a-f]{20}_v[1-9][0-9]*__oxlyc_canvas_run")
_CANVAS_NAME = re.compile(r"(?:mcp__canvas_[0-9a-f]{20}_v[1-9][0-9]*__)?oxlyc_[a-z][a-z0-9_]{0,58}")
_XML_SEARCH = re.compile(r"<tool_search>\s*<query>([^<>]+)</query>\s*</tool_search>\s*")
_XML_DESCRIBE = re.compile(r"<tool_describe>\s*<name>([^<>]+)</name>\s*</tool_describe>\s*")
_QUOTED = re.compile(rf"<\s*(?:/?{_MARK}|/?tool_(?:search|describe)\b)")
_ENVELOPE = re.compile(
    rf"<{_MARK}(?P<tag>(?:(?:tool|function)_)?calls)\s*>(?P<body>.*?)</{_MARK}(?P=tag)\s*>\s*", re.S,
)
_INVOKE = re.compile(rf'\s*<{_MARK}invoke\s+name="([a-z0-9_]+)"\s*>(.*?)</{_MARK}invoke\s*>\s*', re.S)
_PARAM = re.compile(
    rf'\s*<{_MARK}parameter\s+name="([a-zA-Z]+)"\s+string="(true|false)"\s*>'
    rf"([^<>]*)</{_MARK}parameter\s*>\s*",
)
_MANIFEST = re.compile(r"本条消息附带以下用户资料。[^\n]*\n[^\n]*\n(\[[^\n]*\])")
_GUARD = re.compile(r"(?:^|\n)\[Dopi canvas tools ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}) "
                    r"(mcp__canvas_[0-9a-f]{20}_v[1-9][0-9]*__oxlyc_(?:canvas_directory|scene_canvas|read_canvas|load_canvas_skill))\]\Z")
_CATALOG_MISSING = "画布工具尚未加载，本轮没有执行画布操作。请点击“重发原消息”重试。"
_CANVAS_STOPPED = "画布助手的本轮请求已停止或过期。请先查看执行记录，再继续未完成的操作。"
_CANVAS_PAUSED = "画布工具可连接，但连续多次调用被拒绝，Hermes 已暂时停用该工具服务。请先查看执行记录，再继续未完成的操作。"
_CANVAS_WAITING = "选择卡已显示。选好后会接着处理本轮操作。"


def _unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate argument")
        result[key] = value
    return result


def _read_args(args, ids):
    if not isinstance(args, dict) or set(args) - {"attachmentId", "offset", "limit", "timeSeconds", "archiveEntry"}:
        return False
    if not isinstance(args.get("attachmentId"), str) or args["attachmentId"] not in ids:
        return False
    for key, low, high in (("offset", 0, 2**53 - 1), ("limit", 1, 24000)):
        if key in args and (type(args[key]) is not int or not low <= args[key] <= high):
            return False
    if "timeSeconds" in args:
        seconds = args["timeSeconds"]
        if type(seconds) not in (float, int) or not 0 <= seconds <= 2**53 - 1 or not math.isfinite(seconds):
            return False
    entry = args.get("archiveEntry", "unused")
    return isinstance(entry, str) and 0 < len(entry) <= 500 and "\0" not in entry


def _blocks(pattern, text):
    matches = []
    pos = 0
    while pos < len(text):
        match = pattern.match(text, pos)
        if match is None or len(matches) >= 7:
            raise ValueError("Unexpected or excessive protocol blocks")
        matches.append(match)
        pos = match.end()
    return matches


def _parse_calls(content):
    if content.startswith("<tool_search>"):
        return [("tool_search", {"query": match[1]}) for match in _blocks(_XML_SEARCH, content)]
    if content.startswith("<tool_describe>"):
        return [("tool_describe", {"name": match[1].strip()}) for match in _blocks(_XML_DESCRIBE, content)]
    if "DSML" not in content:
        return []
    calls = []
    for envelope in _blocks(_ENVELOPE, content):
        invokes = _blocks(_INVOKE, envelope["body"])
        if not invokes:
            return []
        for invoke in invokes:
            args = {}
            for param in _blocks(_PARAM, invoke[2]):
                key, string, raw = param.groups()
                if key in args:
                    raise ValueError("Duplicate parameter")
                args[key] = raw if string == "true" else json.loads(raw, object_pairs_hook=_unique)
            calls.append((invoke[1], args))
    return calls


def _turn_messages(messages):
    for index in range(len(messages) - 1, -1, -1):
        if messages[index].get("role") == "user":
            return messages[index:]
    return []


def _attachment_context(turn):
    # A quoted search in a document, user message, or tool response remains data.
    ids = set()
    for message in turn:
        content = message.get("content")
        if isinstance(content, list):
            texts = [part.get("text") for part in content if isinstance(part, dict)]
        else:
            texts = [content]
        texts = [text for text in texts if isinstance(text, str)]
        if any(_QUOTED.search(text) for text in texts):
            return None
        if message.get("role") == "user":
            for text in texts:
                manifest = _MANIFEST.search(text)
                if manifest:
                    items = json.loads(manifest[1])
                    if isinstance(items, list) and 1 <= len(items) <= 32:
                        ids = {item["attachmentId"] for item in items
                                if isinstance(item, dict) and isinstance(item.get("fileName"), str)
                                and isinstance(item.get("attachmentId"), str) and 0 < len(item["attachmentId"]) <= 200}
                    break
    return ids


def _native_calls(messages, name):
    for message in messages:
        if message.get("role") != "assistant":
            continue
        for call in message.get("tool_calls") or []:
            function = call.get("function", {})
            if function.get("name") != name:
                continue
            try:
                args = json.loads(function["arguments"])
            except (KeyError, TypeError, ValueError):
                continue
            if isinstance(args, dict):
                yield call.get("id"), args


def _already_called(messages, name, args):
    return any(previous == args for _, previous in _native_calls(messages, name))


def _schema(request, name):
    choice = request.get("tool_choice")
    if choice == "none" or (isinstance(choice, dict) and choice.get("function", {}).get("name") != name):
        return None
    return next((tool["function"] for tool in request.get("tools") or []
                 if tool.get("type") == "function" and tool.get("function", {}).get("name") == name), None)


def _catalog_hits(turn):
    # Match tool results to a real assistant tool_call_id. User text cannot satisfy a catalog search.
    search_ids = {call_id for call_id, _ in _native_calls(turn, "tool_search") if call_id}
    hits = {}
    for msg in turn:
        if msg.get("role") != "tool" or msg.get("tool_call_id") not in search_ids:
            continue
        try:
            results = json.loads(msg["content"])["results"]
        except (KeyError, TypeError, ValueError):
            continue
        for group in results:
            if isinstance(group, dict) and isinstance(group.get("query"), str) and isinstance(group.get("matches"), list):
                hits[group["query"]] = [hit for hit in group["matches"] if isinstance(hit, str) and _CANVAS_NAME.fullmatch(hit)]
    return hits


def _describe(request, turn, names):
    describe = _schema(request, "tool_describe")
    if not describe or "names" not in describe.get("parameters", {}).get("properties", {}):
        return None
    seen = set()
    for _, previous in _native_calls(turn, "tool_describe"):
        described = previous.get("names")
        if isinstance(described, list):
            seen.update(item for item in described if isinstance(item, str))
    pending = list(dict.fromkeys(name for name in names if name not in seen))
    return ("tool_describe", {"names": pending}) if pending else None


def _search_calls(request, turn, calls, ids):
    search = _schema(request, "tool_search")
    if search is None:
        return None
    queries = []
    for _, args in calls:
        if set(args) == {"query"}:
            values = [args["query"]]
        elif set(args) == {"queries"} and isinstance(args["queries"], list):
            values = args["queries"]
        else:
            return None
        if not values or not all(isinstance(value, str) and value.strip() for value in values):
            return None
        # Hermes intersects search terms. Two distinct tool identifiers need distinct queries.
        for value in values:
            for term in value.split():
                if not _CANVAS_NAME.fullmatch(term) or (_READER.fullmatch(term) and not ids):
                    return None
                if term not in queries:
                    queries.append(term)
    if not 1 <= len(queries) <= 7:
        return None
    hits = _catalog_hits(turn)
    pending = [term for term in queries if term not in hits]
    props = search.get("parameters", {}).get("properties", {})
    if pending:
        if "queries" in props:
            return "tool_search", {"queries": pending}
        if "query" in props and len(pending) == 1:
            return "tool_search", {"query": pending[0]}
        return None
    # A repeated search can advance to reading the exact matched tools' schemas, once.
    names = [name for term in queries for name in hits[term] if name == term or name.endswith("__" + term)]
    return _describe(request, turn, names)


def _canvas_call(request, content):
    if len(content) > 8192:
        return None
    calls = _parse_calls(content.strip())
    turn = _turn_messages(request.get("messages", []))
    if not calls or len(calls) > 7 or not turn:
        return None
    ids = _attachment_context(turn)
    if ids is None:
        return None
    if all(name == "tool_search" for name, _ in calls):
        call = _search_calls(request, turn, calls, ids)
        if not call:
            return None
        name, args = call
    elif content.strip().startswith("<tool_describe>") and all(name == "tool_describe" for name, _ in calls):
        names = [args["name"] for _, args in calls]
        found = {hit for matches in _catalog_hits(turn).values() for hit in matches}
        if any(name not in found for name in names):
            return None
        return _describe(request, turn, names)
    else:
        if len(calls) != 1 or not ids:
            return None
        name, args = calls[0]
        if not _schema(request, name):
            return None
        if _RUN.fullmatch(name):
            if set(args) != {"name", "arguments"} or args["name"] != "oxlyc_read_chat_attachment" or not _read_args(args["arguments"], ids):
                return None
            return None if _already_called(turn, name, args) else (name, args)
        if name != "tool_call":
            if _READER.fullmatch(name) and _read_args(args, ids) and not _already_called(turn, name, args):
                return name, args
            return None
        calls = args.get("calls")
        if set(args) != {"calls"} or not isinstance(calls, list) or len(calls) != 1:
            return None
        call = calls[0]
        if (not isinstance(call, dict) or set(call) != {"name", "arguments"} or not isinstance(call["name"], str)
                or not _READER.fullmatch(call["name"]) or not _read_args(call["arguments"], ids)):
            return None
    if _already_called(turn, name, args):
        return None
    return name, args


def _canvas_terminal_refusal(messages, server):
    """Only a tool reply to a call in the current turn can stop that turn."""
    turn = _turn_messages(messages)
    calls = {}
    prefix = f"mcp__{server}__oxlyc_"
    cooldown = re.compile(rf"^MCP server '{re.escape(server)}' rejected the last ([0-9]{{1,4}}) calls "
                          r"\(it is reachable; [^)]+\)\. Paused for ~([0-9]{1,6})s\.")
    cause = None
    paused = None
    waiting = False
    for msg in turn:
        if msg.get("role") == "assistant":
            for call in msg.get("tool_calls") or []:
                name = (call.get("function") or {}).get("name", "")
                if isinstance(name, str) and name.startswith(prefix) and call.get("id"):
                    calls[call["id"]] = name
            continue
        if msg.get("role") != "tool":
            continue
        name = calls.get(msg.get("tool_call_id"))
        text = msg.get("content")
        if not name or not isinstance(text, str):
            continue
        if text.startswith(f'<untrusted_tool_result source="{name}">\n') and text.endswith("\n</untrusted_tool_result>"):
            text = text.partition("\n\n")[2].removesuffix("\n</untrusted_tool_result>")
        try:
            reply = json.loads(text.partition("\n\n[Tool loop warning:")[0])
        except ValueError:
            continue
        if not isinstance(reply, dict):
            continue
        if _RUN.fullmatch(name) and set(reply) == {"result"} and isinstance(reply["result"], str) and len(reply["result"]) < 4096:
            try:
                receipt = json.loads(reply["result"])
            except ValueError:
                continue
            if (isinstance(receipt, dict) and set(receipt) == {"status", "performed", "reason", "message"} and
                    receipt["status"] == receipt["reason"] == "awaiting_user" and receipt["performed"] is False and
                    isinstance(receipt["message"], str)):
                waiting = True
            continue
        if set(reply) != {"error"} or not isinstance(reply["error"], str):
            continue
        error = reply["error"].removeprefix("错误：")
        if error in ("画布助手当前没有执行中的请求", "画布助手操作已停止或过期，请重新发送请求"):
            return "canvas-stopped", _CANVAS_STOPPED, None
        if error == "视频节点已锁定或有未完成任务，请稍后同步站位文字。":
            cause = "video_locked_or_pending"
        match = cooldown.match(error)
        if match:
            # Never put raw tool output, node names or provider text in a local receipt.
            paused = {"calls": int(match[1]), "seconds": int(match[2]), "cause": cause}
    if waiting:
        return "canvas-awaiting-user", _CANVAS_WAITING, None
    return ("canvas-paused", _CANVAS_PAUSED, paused) if paused is not None else None


def _check_canvas_catalog(request, model, api_call_count):
    messages = request.get("messages")
    if not isinstance(messages, list) or not messages or not isinstance(messages[0], dict):
        return request, None
    system = messages[0]
    if system.get("role") != "system" or not isinstance(system.get("content"), str):
        return request, None
    match = _GUARD.search(system["content"])
    if not match:
        return request, None
    # This app-owned tag is the last line of the ephemeral system prompt.
    # Keep it out of model requests and leave Hermes' cached transcript intact.
    request = {**request, "messages": [{**system, "content": system["content"][:match.start()].rstrip()}, *messages[1:]]}
    if api_call_count > 1:
        refusal = _canvas_terminal_refusal(messages, match[2].split("__")[1])
        if refusal:
            return request, _canvas_diagnostic(match[1], model, *refusal)
    if api_call_count != 1 or request.get("tool_choice") not in (None, "auto", "required"):
        return request, None
    tools = request.get("tools")
    if tools is None:
        tools = []
    if not isinstance(tools, list) or any(not isinstance(t, dict) or t.get("type") != "function"
            or not isinstance(t.get("function"), dict) for t in tools):
        return request, None
    required = [match[2]]
    if match[2].endswith("__oxlyc_canvas_directory"):
        required.append(match[2].removesuffix("directory") + "run")
    if all(any(t["function"].get("name") == name and isinstance(t["function"].get("parameters"), dict)
               for t in tools) for name in required):
        return request, None

    return request, _canvas_diagnostic(match[1], model, "missing-catalog", _CATALOG_MISSING)


def _canvas_diagnostic(nonce, model, reason, text, details=None):
    from openai.types.chat import ChatCompletion
    from hermes_constants import get_hermes_home
    response = ChatCompletion(id="dopi-" + reason + "-" + nonce, object="chat.completion", created=int(time.time()),
                              model=model or "local", choices=[{"index": 0, "finish_reason": "stop",
                              "message": {"role": "assistant", "content": text}}])
    # A question already displayed by the host is a completed chat response.
    if reason == "canvas-awaiting-user":
        return response
    try:
        with (get_hermes_home() / (".dopi-" + reason + "-" + nonce)).open("x", encoding="utf-8") as receipt:
            if details is not None:
                json.dump(details, receipt)
    except OSError:
        # The user still gets the diagnostic, but no automatic replay without a receipt.
        pass
    return response


def recover_attachment_call(request, next_call, *, model="", api_mode="", api_call_count=0, **_context):
    if api_mode == "chat_completions":
        request, local_response = _check_canvas_catalog(request, model, api_call_count)
        if local_response is not None:
            return local_response
    response = next_call(request)
    if api_mode != "chat_completions":
        return response
    choices = getattr(response, "choices", None)
    if not choices or len(choices) != 1 or choices[0].finish_reason != "stop":
        return response
    message = getattr(choices[0], "message", None)
    if (getattr(message, "role", None) != "assistant" or getattr(message, "tool_calls", None)
            or getattr(message, "function_call", None) or getattr(message, "refusal", None)
            or not isinstance(getattr(message, "content", None), str)):
        return response
    catalog_xml = message.content.lstrip().startswith(("<tool_search>", "<tool_describe>"))
    if not catalog_xml and not re.search(r"(?:^|[/.:_-])deepseek(?:$|[/.:_-])", model or "", re.I):
        return response
    try:
        call = _canvas_call(request, message.content)
    except (AttributeError, ValueError, TypeError, RecursionError):
        return response
    if call is None:
        return response
    name, args = call
    data = {"id": "call_" + uuid.uuid4().hex, "type": "function", "function": {
        "name": name, "arguments": json.dumps(args, ensure_ascii=False, separators=(",", ":"))}}
    if isinstance(message, SimpleNamespace):
        native = SimpleNamespace(**{**data, "function": SimpleNamespace(**data["function"])})
    else:
        # Non-streaming Hermes uses the OpenAI SDK's typed response.
        from openai.types.chat import ChatCompletionMessageFunctionToolCall
        native = ChatCompletionMessageFunctionToolCall(**data)
    updated = copy.copy(message)
    updated.content = None
    updated.tool_calls = [native]
    choice = copy.copy(choices[0])
    choice.message = updated
    choice.finish_reason = "tool_calls"
    result = copy.copy(response)
    result.choices = [choice]
    return result


def register(ctx):
    ctx.register_middleware("llm_execution", recover_attachment_call)
