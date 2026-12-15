"""Local model fixture for the optional pinned-Hermes scene canvas desktop test."""
import json
import os
from pathlib import Path
import shutil
import site
import sys
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread


episodes = [
    ("第01集", [("入场", "球员穿过入口。"), ("赛前九十分钟", "队长推开更衣室门。")]),
    ("第02集", [("入场", "客队从另一侧入场。")]),
]
final_reply = "两集子项目已建好，三个视频草稿已按组名保存。"
old_reply = "上次没有找到子项目工具。"
steps = []


def next_message(body):
    assert "[Dopi canvas tools " not in body["messages"][0]["content"]
    tools = {tool["function"]["name"]: tool["function"] for tool in body["tools"]}
    if not steps:
        assert "tool_search" in tools
        steps.append("old-turn")
        return {"content": old_reply}
    assert any(msg.get("content") == old_reply for msg in body["messages"])
    assert "tool_search" not in tools
    target = next(name for name in tools if name.endswith("__oxlyc_scene_canvas"))
    assert "drafts" in tools[target]["parameters"]["properties"]
    assert all(name.startswith(target.rsplit("__", 1)[0] + "__") for name in tools), list(tools)
    replies = [m["content"] for m in body["messages"] if m["role"] == "tool"]
    if len(replies) < len(episodes):
        if replies:
            assert "placed" in replies[-1], replies[-1]
        episode, groups = episodes[len(replies)]
        drafts = [{"key": f"group-{index}", "kind": "video", "title": title, "prompt": prompt}
                  for index, (title, prompt) in enumerate(groups, 1)]
        name, args = target, {"action": "place", "scene": episode, "drafts": drafts}
    else:
        assert len(replies) == len(episodes) and "placed" in replies[-1], replies[-1]
        steps.append("final")
        return {"content": final_reply}
    steps.append("place")
    return {"content": None, "tool_calls": [{"id": f"{name}_qa_{len(replies)}", "type": "function",
            "function": {"name": name, "arguments": json.dumps(args, ensure_ascii=False)}}]}


class Model(BaseHTTPRequestHandler):
    completion_requests = 0

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path != "/v1/chat/completions":
            self.send_error(404)
            return
        Model.completion_requests += 1
        try:
            msg = next_message(body)
        except (KeyError, AssertionError, StopIteration, TypeError, ValueError) as error:
            print(f"Local test step {steps}: {error}", file=sys.stderr, flush=True)
            self.send_error(400, "Unexpected test transcript: " + type(error).__name__)
            return
        record = {"id": "qa", "model": "deepseek-flash", "created": 1}
        reason = "tool_calls" if msg.get("tool_calls") else "stop"
        if body.get("stream"):
            if msg.get("tool_calls"):
                msg["tool_calls"][0]["index"] = 0
            chunks = [({"role": "assistant", **msg}, None), ({}, reason)]
            payload = "".join("data: " + json.dumps({**record, "object": "chat.completion.chunk",
                "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}) + "\n\n" for delta, finish in chunks)
            payload += "data: [DONE]\n\n"
            mime = "text/event-stream"
        else:
            payload = json.dumps({**record, "object": "chat.completion", "choices": [
                {"index": 0, "message": {"role": "assistant", **msg}, "finish_reason": reason}]})
            mime = "application/json"
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.end_headers()
        self.wfile.write(payload.encode())

    def log_message(self, *_args):
        pass


def main():
    config = json.load(sys.stdin)
    home = Path(os.environ["HERMES_HOME"])
    home.mkdir(parents=True)
    plugin = Path(__file__).resolve().parents[2] / "resources/hermes-plugins/oxlyc-canvas-tool-protocol"
    shutil.copytree(plugin, home / "plugins" / plugin.name)
    config_path = home / "config.yaml"
    legacy = {**config, "tools": {"tool_search": {"enabled": "auto"}}}
    config_path.write_text(json.dumps(legacy), encoding="utf-8")
    if os.environ.get("CANVAS_TEST_SITE"):
        site.addsitedir(os.environ["CANVAS_TEST_SITE"])
    from hermes_cli.tools_config import _get_platform_tools
    from tools.mcp_tool_discovery import register_mcp_servers
    from run_agent import AIAgent
    register_mcp_servers(config["mcp_servers"])
    with ThreadingHTTPServer(("127.0.0.1", 0), Model) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            # The gateway reconstructs the agent for each /v1/runs submission,
            # using the same session and its earlier transcript.
            agent_args = dict(model="deepseek-flash", provider="custom", api_key="fixture-local-only",
                              base_url=f"http://127.0.0.1:{server.server_port}/v1", api_mode="chat_completions",
                              platform="api_server", enabled_toolsets=list(_get_platform_tools(config, "api_server")),
                              session_id="existing-canvas-chat", max_iterations=6,
                              skip_context_files=True, skip_memory=True, quiet_mode=True)
            prior = AIAgent(**agent_args).run_conversation("请帮我创建每集的子项目。")
            assert prior["final_response"] == old_reply
            config_path.write_text(json.dumps(config), encoding="utf-8")
            target = f"mcp__{next(iter(config['mcp_servers']))}__oxlyc_scene_canvas"
            nonce = str(uuid.uuid4())
            guard = f"[Dopi canvas tools {nonce} {target}]"
            # A missing registry must not make even one request to the provider.
            broken_args = {**agent_args, "enabled_toolsets": ["unregistered_canvas"], "ephemeral_system_prompt": guard}
            blocked = AIAgent(**broken_args).run_conversation("每组建一个视频节点。", conversation_history=prior["messages"])
            assert "画布工具尚未加载" in blocked["final_response"] and steps == ["old-turn"], (blocked["final_response"], steps)
            assert (home / (".dopi-missing-catalog-" + nonce)).is_file()
            retry_guard = f"[Dopi canvas tools {uuid.uuid4()} {target}]"
            result = AIAgent(**agent_args, ephemeral_system_prompt=retry_guard).run_conversation(
                "每集放到新的子项目，每组建一个视频节点，用原组名。第01集包括「入场」「赛前九十分钟」，第02集包括「入场」。",
                conversation_history=blocked["messages"])
            assert result["final_response"] == final_reply and steps == ["old-turn", "place", "place", "final"], steps
        finally:
            server.shutdown()
    print("Passed direct Hermes canvas calls on a resumed conversation with a loopback model.", flush=True)


if __name__ == "__main__":
    main()
