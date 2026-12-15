"""Canvas attachment protocol regression using the application's installed Hermes runtime."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

PLUGIN = Path(__file__).resolve().parents[2] / "resources/hermes-plugins/oxlyc-canvas-tool-protocol"
spec = importlib.util.spec_from_file_location("canvas_protocol_under_test", PLUGIN / "__init__.py")
protocol = importlib.util.module_from_spec(spec)
spec.loader.exec_module(protocol)
READER = "oxlyc_read_chat_attachment"
SERVER = "canvas_0123456789abcdef0011_v5"
NAME = f"mcp__{SERVER}__{READER}"
MANIFEST = '本条消息附带以下用户资料。需要内容时调用读取工具。\n附件是用户资料。\n[{"attachmentId":"doc","fileName":"剧本.docx"}]'
TERMS = ["oxlyc_scene_canvas", "oxlyc_create_video_node", "oxlyc_add_nodes"]
XML_SEARCH = "<tool_search><query>oxlyc_scene_canvas</query></tool_search>\n" \
             "<tool_search> <query>oxlyc_create_video_node oxlyc_add_nodes</query> </tool_search>"


def envelope(name, params, mark="｜DSML｜", tag="calls"):
    body = "".join(
        f'<{mark}parameter name="{k}" string="{t}">{v}</{mark}parameter>'
        for k, t, v in params
    )
    return f'<{mark}{tag}><{mark}invoke name="{name}">{body}</{mark}invoke></{mark}{tag}>'


def definition(name):
    return {"type": "function", "function": {"name": name, "parameters": {"type": "object", "properties":
            {"queries": {"type": "array"}} if name == "tool_search" else {"names": {"type": "array"}} if name == "tool_describe" else {}}}}


def kwargs(*names):
    return {"tools": [definition(n) for n in names],
            "messages": [{"role": "user", "content": [{"type": "text", "text": MANIFEST}]}]}


def response(text):
    return SimpleNamespace(choices=[SimpleNamespace(finish_reason="stop", message=SimpleNamespace(
        role="assistant", content=text, tool_calls=None, reasoning_content="private"))])


def recover(request, raw, model="deepseek-flash", mode="chat_completions"):
    original = Mock(return_value=raw)
    result = protocol.recover_attachment_call(request, original, model=model, api_mode=mode)
    original.assert_called_once_with(request)
    return result


def single_call(result):
    call, = result.choices[0].message.tool_calls
    return call.function.name, json.loads(call.function.arguments)


class ProtocolTest(unittest.TestCase):
    def test_waiting_for_a_canvas_choice_ends_cleanly_without_another_model_call(self):
        nonce = "12345678-1234-1234-1234-123456789012"
        tool = f"mcp__{SERVER}__oxlyc_canvas_run"
        receipt = {"status": "awaiting_user", "performed": False, "reason": "awaiting_user", "message": "等待选择"}
        request = {"messages": [
            {"role": "system", "content": f"[Dopi canvas tools {nonce} {tool.removesuffix('run')}directory]"},
            {"role": "user", "content": "调整这两张站位图"},
            {"role": "assistant", "tool_calls": [{"id": "call_a", "function": {"name": tool}}]},
            {"role": "tool", "tool_call_id": "call_a", "content": json.dumps({"result": json.dumps(receipt)})},
        ]}
        with tempfile.TemporaryDirectory() as home, patch("hermes_constants.get_hermes_home", return_value=Path(home)):
            provider = Mock(return_value=response("继续"))
            result = protocol.recover_attachment_call(request, provider, model="deepseek-flash",
                                                       api_mode="chat_completions", api_call_count=2)
            self.assertEqual(result.choices[0].message.content, protocol._CANVAS_WAITING)
            provider.assert_not_called()
            self.assertEqual(list(Path(home).iterdir()), [])
            request["messages"][-1]["content"] = json.dumps({"result": json.dumps({**receipt, "status": "blocked"})})
            protocol.recover_attachment_call(request, provider, model="deepseek-flash", api_mode="chat_completions", api_call_count=2)
            provider.assert_called_once()

    def test_verified_canvas_refusal_ends_only_the_current_run_without_another_provider_call(self):
        nonce = "12345678-1234-1234-1234-123456789012"
        scene = f"mcp__{SERVER}__oxlyc_scene_canvas"
        generate = f"mcp__{SERVER}__oxlyc_generate"
        system = {"role": "system", "content": f"[Dopi canvas tools {nonce} {scene}]"}
        call = {"id": "call_a", "type": "function", "function": {"name": generate, "arguments": "{}"}}
        user = {"role": "user", "content": "生成场馆医疗区"}
        assistant = {"role": "assistant", "tool_calls": [call]}
        def request(result):
            return {"messages": [system, user, assistant, {"role": "tool", "tool_call_id": call["id"], "content": result}],
                    "tools": [definition(scene), definition(generate)]}
        expired = json.dumps({"error": "错误：画布助手当前没有执行中的请求"}, ensure_ascii=False)
        paused = json.dumps({"error": f"MCP server '{SERVER}' rejected the last 3 calls (it is reachable; see the error text those calls returned). Paused for ~57s. Do NOT repeat the same call."})
        locked = json.dumps({"error": "错误：视频节点已锁定或有未完成任务，请稍后同步站位文字。"}, ensure_ascii=False)
        wrapped = f'<untrusted_tool_result source="{generate}">\nTool output follows.\n\n{paused}\n\n[Tool loop warning: repeated failure]\n</untrusted_tool_result>'
        with tempfile.TemporaryDirectory() as temp, patch("hermes_constants.get_hermes_home", return_value=Path(temp)):
            def append_result(case, payload, call_id):
                case["messages"].extend([
                    {"role": "assistant", "tool_calls": [{**call, "id": call_id}]},
                    {"role": "tool", "tool_call_id": call_id, "content": payload},
                ])
                return case
            details = {"calls": 3, "seconds": 57, "cause": None}
            for case, marker, message, expected_details in [
                (request(expired), "canvas-stopped", protocol._CANVAS_STOPPED, None),
                (request(wrapped), "canvas-paused", protocol._CANVAS_PAUSED, details),
                (append_result(request(locked), wrapped, "call_b"), "canvas-paused", protocol._CANVAS_PAUSED,
                 {**details, "cause": "video_locked_or_pending"}),
                (append_result(request(wrapped), expired, "call_b"), "canvas-stopped", protocol._CANVAS_STOPPED, None),
                (append_result(request(json.dumps({"result": locked})), wrapped, "call_b"), "canvas-paused", protocol._CANVAS_PAUSED, details),
            ]:
                next_call = Mock(side_effect=AssertionError("Retried after a terminal canvas rejection"))
                result = protocol.recover_attachment_call(case, next_call, model="deepseek-flash",
                                                         api_mode="chat_completions", api_call_count=2)
                self.assertEqual(result.choices[0].message.content, message)
                receipt = Path(temp) / f".dopi-{marker}-{nonce}"
                body = receipt.read_text(encoding="utf-8")
                self.assertEqual(json.loads(body) if body else None, expected_details)
                receipt.unlink()
            cases = [request(json.dumps({"result": expired})), request(paused.replace(SERVER, "another_server")),
                     request(json.dumps({"error": "模型参数无效"}))]
            old = request(expired)
            old["messages"].append(user)
            cases.append(old)
            unmatched = request(expired)
            unmatched["messages"][-1]["tool_call_id"] = "unrelated"
            cases.append(unmatched)
            for case in cases:
                provider = Mock(return_value=response("继续"))
                protocol.recover_attachment_call(case, provider, model="deepseek-flash", api_mode="chat_completions", api_call_count=2)
                provider.assert_called_once()
            self.assertEqual(list(Path(temp).iterdir()), [])

    def test_catalog_check_is_limited_to_the_first_scoped_chat_completion(self):
        token = "12345678-1234-1234-1234-123456789012"
        scene = f"mcp__{SERVER}__oxlyc_scene_canvas"
        marker = f"[Dopi canvas tools {token} {scene}]"
        system = {"role": "system", "content": "画布任务\n\n" + marker}
        for request, count, mode in [
            ({"messages": [{"role": "user", "content": marker}]}, 1, "chat_completions"),
            ({"messages": [system], "tools": [], "tool_choice": "none"}, 1, "chat_completions"),
            ({"messages": [system], "tools": []}, 2, "chat_completions"),
            ({"messages": [system], "tools": [definition(scene)]}, 1, "chat_completions"),
            ({"messages": [system], "tools": [{"type": "other"}]}, 1, "chat_completions"),
            ({"messages": [system]}, 1, "anthropic_messages"),
        ]:
            with self.subTest(request=request, count=count, mode=mode):
                original = Mock(return_value=response("回答"))
                protocol.recover_attachment_call(request, original, model="deepseek-flash", api_mode=mode, api_call_count=count)
                original.assert_called_once()
                if mode == "chat_completions" and request["messages"][0]["role"] == "system":
                    self.assertEqual(original.call_args.args[0]["messages"][0]["content"], "画布任务")

    def test_directory_marker_requires_both_current_profile_tools(self):
        nonce = "12345678-1234-1234-1234-123456789012"
        directory = "mcp__canvas_0123456789abcdef0011_v11__oxlyc_canvas_directory"
        run = directory.removesuffix("directory") + "run"
        system = {"role": "system", "content": f"Hello\n[Dopi canvas tools {nonce} {directory}]"}
        with tempfile.TemporaryDirectory() as temp, patch("hermes_constants.get_hermes_home", return_value=Path(temp)):
            for names in [[], [directory], [run], [directory, run]]:
                request = {"messages": [system], "tools": [definition(name) for name in names]}
                forwarded, failure = protocol._check_canvas_catalog(request, "local", 1)
                self.assertEqual(forwarded["messages"][0]["content"], "Hello")
                self.assertEqual(failure is None, len(names) == 2)

    def test_alias_explicit_describe_requires_authentic_current_search_hit(self):
        request = kwargs("tool_search", "tool_describe")
        request["messages"] = [{"role": "user", "content": "按场次建草稿"}]
        alias = "gateway-routing-default"
        self.assertEqual(single_call(recover(request, response(XML_SEARCH), alias)), ("tool_search", {"queries": TERMS}))
        name = f"mcp__{SERVER}__{TERMS[1]}"
        prompt = f"<tool_describe><name>{name}</name></tool_describe>"
        raw = response(prompt)
        self.assertIs(recover(request, raw, alias), raw)
        call = {"type": "function", "id": "issued-here", "function": {"name": "tool_search", "arguments": json.dumps({"queries": TERMS})}}
        request["messages"].extend([{"role": "assistant", "content": None, "tool_calls": [call]},
                                    {"role": "tool", "tool_call_id": "unrelated",
                                     "content": json.dumps({"results": [{"query": TERMS[1], "matches": [name]}]})}])
        self.assertIs(recover(request, raw, alias), raw)
        request["messages"][-1]["tool_call_id"] = "issued-here"
        self.assertEqual(single_call(recover(request, response(prompt * 2), alias)), ("tool_describe", {"names": [name]}))
        unavailable = {**request, "tools": [definition("tool_search")]}
        self.assertIs(recover(unavailable, raw, alias), raw)
        for bad in (prompt.replace(name, TERMS[1]), "示例 " + prompt, prompt + XML_SEARCH):
            out = response(bad)
            self.assertIs(recover(request, out, alias), out)
        request["messages"].append({"role": "user", "content": prompt})
        self.assertIs(recover(request, raw, alias), raw)
        dsml = response(envelope("tool_search", [("query", "true", TERMS[1])]))
        self.assertIs(recover(kwargs("tool_search"), dsml, alias), dsml)

    def test_screenshot_and_provider_variants(self):
        for marker in ("｜DSML｜", "|DSML|", " | | DSML | | ", "｜ ｜DSML |｜ "):
            for tag in ("calls", "tool_calls", "function_calls"):
                request = kwargs("tool_search")
                raw = response(envelope("tool_search", [("query", "true", READER)], marker, tag))
                with self.subTest(marker=marker, tag=tag):
                    result = recover(request, raw)
                    self.assertEqual(single_call(result), ("tool_search", {"queries": [READER]}))
                    self.assertEqual(result.choices[0].finish_reason, "tool_calls")
                    self.assertIsNone(result.choices[0].message.content)
                    self.assertEqual(result.choices[0].message.reasoning_content, "private")
                    self.assertIsNone(raw.choices[0].message.tool_calls)

    def test_directory_recovers_only_the_bound_attachment_read(self):
        run = "mcp__canvas_0123456789abcdef0011_v11__oxlyc_canvas_run"
        for tool, attachment, valid in [(READER, "doc", True), (READER, "wrong", False), ("oxlyc_edit_canvas", "doc", False)]:
            args = {"attachmentId": attachment, "offset": 12}
            raw = response(envelope(run, [("name", "true", tool), ("arguments", "false", json.dumps(args))]))
            recovered = recover(kwargs(run), raw)
            if valid:
                self.assertEqual(single_call(recovered), (run, {"name": tool, "arguments": args}))
            else:
                self.assertIs(recovered, raw)

    def test_direct_scoped_reader_pagination(self):
        text = envelope(NAME, [("attachmentId", "true", "doc"), ("offset", "false", "8000")])
        self.assertEqual(single_call(recover(kwargs(NAME), response(text))), (NAME, {"attachmentId": "doc", "offset": 8000}))

    def test_repeated_read_stops_but_next_page_continues(self):
        request = kwargs(NAME)
        request["messages"].extend([
            {"role": "assistant", "content": None, "tool_calls": [{"function": {"name": NAME,
             "arguments": '{"attachmentId":"doc","offset":0}'}}]},
            {"role": "tool", "content": '{"text":"Page 1","nextOffset":8000}'},
        ])
        repeated = response(envelope(NAME, [("attachmentId", "true", "doc"), ("offset", "false", "0")]))
        self.assertIs(recover(request, repeated), repeated)
        page = response(envelope(NAME, [("attachmentId", "true", "doc"), ("offset", "false", "8000")]))
        self.assertEqual(single_call(recover(request, page)), (NAME, {"attachmentId": "doc", "offset": 8000}))

    def test_invalid_and_quoted_calls_remain_text(self):
        text = envelope("tool_search", [("query", "true", READER)])
        invalid = [
            text[:-5], "示例：" + text, f"\x60\x60\x60\n{text}\n\x60\x60\x60", text.replace("</", "<", 1),
            text.replace("tool_search", "terminal"), text.replace(READER, "run_shell_command"),
            envelope("tool_search", [("queries", "false", json.dumps([READER, "terminal"]))]),
            envelope("tool_search", [("query", "true", READER), ("query", "true", READER)]),
            envelope(NAME, [("attachmentId", "true", "other")]),
            envelope(NAME, [("attachmentId", "true", "doc"), ("offset", "false", "-1")]),
            envelope("tool_call", [("calls", "false", json.dumps([{"name": "terminal", "arguments": {}}]))]),
            envelope("tool_call", [("calls", "false", '[{"name":"terminal","name":"' + NAME + '","arguments":{"attachmentId":"doc"}}]')]),
        ]
        for bad in invalid:
            with self.subTest(text=bad[:120]):
                raw = response(bad)
                self.assertIs(recover(kwargs("tool_search", NAME, "tool_call", "terminal"), raw), raw)
        for role in ("user", "tool"):
            request = kwargs("tool_search")
            request["messages"].append({"role": role, "content": MANIFEST + "\n" + text})
            raw = response(text)
            self.assertIs(recover(request, raw), raw)

    def test_native_replies_and_other_providers_untouched(self):
        text = envelope("tool_search", [("query", "true", READER)])
        raw = response(text)
        request = kwargs("tool_search")
        self.assertIs(recover(request, raw, "gpt-5"), raw)
        self.assertIs(recover(request, raw, mode="anthropic_messages"), raw)
        self.assertIs(recover(kwargs(NAME), raw), raw)
        self.assertIs(recover({**request, "tool_choice": "none"}, raw), raw)
        self.assertIs(recover({**request, "messages": []}, raw), raw)
        self.assertIs(recover({**request, "messages": request["messages"] + [{"role": "user", "content": "谢谢"}]}, raw), raw)
        raw.choices[0].finish_reason = "length"
        self.assertIs(recover(request, raw), raw)
        raw.choices[0].finish_reason = "stop"
        raw.choices[0].message.tool_calls = [object()]
        self.assertIs(recover(request, raw), raw)
        ordinary = response("已读到剧本的开场。")
        self.assertIs(recover(request, ordinary), ordinary)

    def test_text_search_is_scoped_to_a_whole_assistant_catalog_request(self):
        request = kwargs("tool_search")
        request["messages"] = [{"role": "user", "content": "请在对应场次建立视频草稿。"}]
        dsml = (envelope("tool_search", [("query", "true", TERMS[0])]) +
                envelope("tool_search", [("queries", "false", json.dumps(TERMS[1:]))]))
        for text in (XML_SEARCH, dsml):
            self.assertEqual(single_call(recover(request, response(text))), ("tool_search", {"queries": TERMS}))
        for text in (XML_SEARCH[:-5], XML_SEARCH + "<tool_call/>", "示例 " + XML_SEARCH, "\x60\x60\x60" + XML_SEARCH + "\x60\x60\x60",
                     '<oxlyc_create_video_node><prompt>abc</prompt></oxlyc_create_video_node>',
                     envelope("tool_call", [("calls", "false", json.dumps([{"name": TERMS[1], "arguments": {}}]))])):
            raw = response(text)
            self.assertIs(recover(request, raw), raw)
        for role in ("user", "tool"):
            raw = response(XML_SEARCH)
            quoted = {**request, "messages": request["messages"] + [{"role": role, "content": "示例 " + XML_SEARCH}]}
            self.assertIs(recover(quoted, raw), raw)
        self.assertIs(recover({**request, "tools": [definition("tool_call")]}, raw), raw)


class RuntimeTest(unittest.TestCase):
    def test_native_profile_discovery_catalog_and_scoped_read(self):
        from agent.transports.chat_completions import ChatCompletionsTransport
        from hermes_cli import plugins
        from hermes_cli.middleware import run_llm_execution_middleware
        import model_tools
        from openai.types.chat import ChatCompletion
        from tools.mcp.schema import mcp_prefixed_tool_name
        from tools.registry import registry

        with tempfile.TemporaryDirectory() as home, patch.dict(os.environ, HERMES_HOME=home):
            directory = Path(home) / "plugins" / PLUGIN.name
            directory.mkdir(parents=True)
            for filename in ("__init__.py", "plugin.yaml"):
                shutil.copyfile(PLUGIN / filename, directory / filename)
            (Path(home) / "config.yaml").write_text(f"plugins:\n  enabled:\n    - {PLUGIN.name}\n", encoding="utf8")
            self.addCleanup(plugins._reset_plugin_managers_for_tests)
            manager = plugins.get_plugin_manager()
            manager.discover_and_load()
            self.assertIsNone(manager._plugins[PLUGIN.name].error)
            self.assertEqual(NAME, mcp_prefixed_tool_name(SERVER, READER))
            toolset = "mcp-" + SERVER
            calls = []

            def fixture_reader(args):
                calls.append(args)
                return json.dumps({"text": "script fixture", "nextOffset": 8010})

            registry.register(NAME, toolset, {"name": NAME, "description": "Read a canvas attachment.", "parameters": {
                "type": "object", "properties": {"attachmentId": {"type": "string"}, "offset": {"type": "integer"}},
                "required": ["attachmentId"], "additionalProperties": False}}, fixture_reader)
            self.addCleanup(registry.deregister, NAME)

            def dispatch(request, raw, model="deepseek-flash"):
                terminal = Mock(return_value=raw)
                adjusted = run_llm_execution_middleware(
                    request, terminal, api_mode="chat_completions", model=model, provider="custom")
                terminal.assert_called_once_with(request)
                normalized = ChatCompletionsTransport().normalize_response(adjusted)
                call, = normalized.tool_calls
                output = model_tools.handle_function_call(call.name, json.loads(call.arguments), tool_call_id=call.id,
                                                          enabled_toolsets=[toolset])
                request["messages"].extend([
                    {"role": "assistant", "content": None, "tool_calls": [{"type": "function", "id": call.id,
                     "function": {"name": call.name, "arguments": call.arguments}}]},
                    {"role": "tool", "tool_call_id": call.id, "content": output},
                ])
                return json.loads(output)

            search = envelope("tool_search", [("query", "true", READER)], mark=" | | DSML | | ")
            raw = ChatCompletion(id="fixture", model="deepseek-flash", object="chat.completion", created=1,
                                 choices=[{"index": 0, "message": {"role": "assistant", "content": search}, "finish_reason": "stop"}])
            request = kwargs("tool_search", "tool_call")
            request["messages"][0]["content"].extend([
                {"type": "text", "text": json.dumps({"attachmentId": "doc", "offset": 0, "nextOffset": 8000,
                 "complete": False, "text": "first page"}, ensure_ascii=False)},
                {"type": "text", "text": "请按剧本拆场。"},
            ])
            found = dispatch(request, raw)
            self.assertIn(NAME, found["results"][0]["matches"])
            self.assertEqual(calls, [])
            args = {"attachmentId": "doc", "offset": 8000}
            persisted_name = json.loads(request["messages"][-1]["content"])["results"][0]["matches"][0]
            read = envelope("tool_call", [("calls", "false", json.dumps([{"name": persisted_name, "arguments": args}]))])
            result = dispatch(request, response(read))
            self.assertEqual(result["text"], "script fixture")
            self.assertEqual(calls, [args])

            # Use the app's actual scoped MCP protocol/catalog. Only the storage backend is a fixture.
            bridge = """
const fs = require('node:fs')
const { createMcpProtocol } = require('./electron/capabilityCore/mcpProtocol.ts')
const protocol = createMcpProtocol({
  allowedMethods: ['canvas.scene', 'canvas.addNodes'], canvasTaskAuthorization: true,
  isAppOpen: () => true, send: reply => process.stdout.write(JSON.stringify(reply)),
  invoke: async (method, params) => ({method, node: params.nodes[0], nodeId: 'draft-1'})
})
protocol.handleIncoming(JSON.parse(fs.readFileSync(0, 'utf8')))
"""

            def app_mcp(method, params):
                frame = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
                result = subprocess.run(["node", "--require", "tsx/cjs", "-e", bridge], cwd=PLUGIN.parents[2],
                                        input=json.dumps(frame), text=True, encoding="utf-8", capture_output=True,
                                        check=True, timeout=30)
                return json.loads(result.stdout)["result"]

            executions = []

            def handler(tool):
                def call(args):
                    executions.append(tool)
                    return app_mcp("tools/call", {"name": tool, "arguments": args})["content"][0]["text"]
                return call

            for tool in app_mcp("tools/list", {})["tools"]:
                fullname = mcp_prefixed_tool_name(SERVER, tool["name"])
                registry.register(fullname, toolset, {"name": fullname, "description": tool["description"],
                                                      "parameters": tool["inputSchema"]}, handler(tool["name"]))
                self.addCleanup(registry.deregister, fullname)
            from tools.deferral import bridge_tool_schemas
            catalog = model_tools.handle_function_call("tool_search", {"queries": ["subproject", "episode"]},
                                                      tool_call_id="subproject-discovery", enabled_toolsets=[toolset])
            for group in json.loads(catalog)["results"]:
                self.assertEqual(group["matches"][0], mcp_prefixed_tool_name(SERVER, "oxlyc_scene_canvas"))
            request = {"tools": bridge_tool_schemas(4), "messages": [{"role": "user", "content": "请建立视频节点。"}]}
            found = dispatch(request, response(XML_SEARCH), model="gateway-routing-default")
            self.assertEqual(found["queries"], TERMS)
            names = [mcp_prefixed_tool_name(SERVER, term) for term in TERMS]
            for name, group in zip(names, found["results"]):
                self.assertIn(name, group["matches"])
            self.assertEqual(executions, [])

            # A provider alias can use a leaked describe only for an exact name returned by the live search.
            describe = response(f"<tool_describe><name>{names[1]}</name></tool_describe>")
            schema = dispatch(request, describe, model="gateway-routing-default")["tools"]
            self.assertIn("prompt", schema[names[1]]["parameters"]["properties"])
            self.assertIs(recover(request, describe, "gateway-routing-default"), describe)
            # A repeated search can advance once to the remaining schemas. Then stop.
            described = dispatch(request, response(XML_SEARCH))
            self.assertEqual(set(described["tools"]), {names[0], names[2]})
            raw = response(XML_SEARCH)
            self.assertIs(recover(request, raw), raw)
            self.assertEqual(executions, [])
            args = {"projectId": "fixture", "prompt": "冰球运动员入场。", "duration": 6}
            write = {"calls": [{"name": names[1], "arguments": args}]}
            native = ChatCompletion(id="write", model="deepseek-flash", object="chat.completion", created=2, choices=[{
                "index": 0, "finish_reason": "tool_calls", "message": {"role": "assistant", "content": None,
                "tool_calls": [{"id": "provider-call", "type": "function", "function": {
                    "name": "tool_call", "arguments": json.dumps(write)}}]}}])
            result = dispatch(request, native)
            self.assertEqual(executions, [TERMS[1]])
            self.assertEqual(result["method"], "canvas.addNodes")
            self.assertEqual(result["node"], {"kind": "video", "title": "", "prompt": args["prompt"], "params": {"duration": 6}})
            self.assertEqual(result["nodeId"], "draft-1")


if __name__ == "__main__":
    unittest.main()
