"""Exercise the same multi-profile /v1/runs HTTP endpoint as the desktop app."""
import contextlib
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import sysconfig
import time
import uuid
from http.server import ThreadingHTTPServer
from threading import Thread
from urllib.request import Request, urlopen

import psutil
from canvas_scene_search_turn import Model, old_reply, final_reply, steps
import canvas_scene_search_turn

revised_prompt = "客队沿冰面右侧入场，镜头低位跟拍。"
revision_reply = "第02集的入场镜头已经修改并读回核对。"


def edit_existing_prompt(body):
    messages = body["messages"]
    user = max(i for i, message in enumerate(messages) if message["role"] == "user")
    replies = []
    for message in messages[user + 1:]:
        if message["role"] == "tool":
            content = message["content"]
            if content.startswith("<untrusted_tool_result "):
                assert content.endswith("</untrusted_tool_result>")
                content = content.split("\n\n", 1)[1].removesuffix("</untrusted_tool_result>").strip()
            replies.append(json.loads(json.loads(content)["result"]))
    tools = {t["function"]["name"]: t["function"]["parameters"]["properties"] for t in body["tools"]}
    read = next(name for name in tools if name.endswith("__oxlyc_read_canvas"))
    write = next(name for name in tools if name.endswith("__oxlyc_set_node_prompt"))
    assert "targetCanvasId" in tools[read] and {"targetCanvasId", "version"}.issubset(tools[write])
    if not replies:
        name = next(name for name in tools if name.endswith("__oxlyc_scene_canvas"))
        args = {"action": "list", "scene": "第02集"}
        action = "locate"
    else:
        directory = replies[0]
        assert directory["scene"] == "第02集" and directory["activeCanvasId"] == "canvas-1-1"
        shot, = [entry for entry in directory["entries"] if entry["kind"] == "video" and entry["title"] == "入场"]
        target = {"targetCanvasId": directory["canvasId"], "nodeId": shot["id"]}
        if len(replies) == 1:
            name, args, action = read, target, "read"
        elif len(replies) == 2:
            original = replies[1]
            assert original["complete"] and original["prompt"] == "客队从另一侧入场。"
            assert all(original[key] == value for key, value in target.items())
            name, args, action = write, {**target, "version": original["version"], "prompt": revised_prompt}, "write"
        elif len(replies) == 3:
            assert replies[2]["changed"] and replies[2]["targetCanvasId"] == target["targetCanvasId"]
            name, args, action = read, target, "read-back"
        else:
            assert len(replies) == 4
            saved = replies[3]
            assert saved["complete"] and saved["prompt"] == revised_prompt and saved["version"] != replies[1]["version"]
            assert all(saved[key] == value for key, value in target.items())
            steps.append("verified")
            return {"content": revision_reply}
    steps.append(action)
    return {"content": None, "tool_calls": [{"id": "cross_canvas_" + action, "type": "function",
            "function": {"name": name, "arguments": json.dumps(args, ensure_ascii=False)}}]}


def request(url, body=None):
    headers = {"Authorization": "Bearer local-fixture-profile-key", "Content-Type": "application/json",
               "X-Hermes-Session-Key": "oxlyc:scene-fixture:existing-conversation"}
    data = None if body is None else json.dumps(body).encode()
    with urlopen(Request(url, data=data, headers=headers), timeout=6) as response:
        return json.load(response)


def run(base, prompt, session=None, instructions=None):
    body = {"input": prompt}
    if instructions:
        body["instructions"] = instructions
    if session:
        body["session_id"] = session
    created = request(base + "/v1/runs", body)
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        result = request(base + "/v1/runs/" + created["run_id"])
        if result["status"] in ("completed", "failed", "cancelled"):
            assert result["status"] == "completed", result.get("error", result["status"])
            return result
        time.sleep(.2)
    raise TimeoutError("Hermes did not complete the fixture run")


@contextlib.contextmanager
def gateway(source, env, root, base):
    with (root / "gateway-fixture.log").open("ab") as log, subprocess.Popen(
        [sys.executable, "-m", "hermes_cli.main", "--profile", "default", "gateway", "run",
         "--external-supervisor", "--quiet"], cwd=source, env=env, stdin=subprocess.DEVNULL,
        stdout=log, stderr=subprocess.STDOUT) as child:
        try:
            deadline = time.monotonic() + 45
            while time.monotonic() < deadline:
                if child.poll() is not None:
                    raise RuntimeError(f"Fixture gateway exited with {child.returncode}: "
                                       + (root / "gateway-fixture.log").read_text(errors="replace")[-1500:])
                try:
                    if request(base + "/health").get("status") == "ok":
                        break
                except OSError:
                    time.sleep(.3)
            else:
                raise TimeoutError("Fixture canvas profile never became ready")
            yield
        finally:
            if child.poll() is None:
                descendants = psutil.Process(child.pid).children(recursive=True)
                for descendant in reversed(descendants):
                    with contextlib.suppress(psutil.NoSuchProcess):
                        descendant.kill()
                child.kill()
                psutil.wait_procs(descendants, timeout=5)


def stage_pm_generation_without_mcp(root, source):
    from pm.environments import install_key, site_packages

    state = root / "installs" / install_key(source)
    venv = state / "environments" / "earlier-runtime" / "venv"
    site = site_packages(venv)
    site.mkdir(parents=True)
    shutil.copyfile(Path(sys.prefix) / "pyvenv.cfg", venv / "pyvenv.cfg")
    # Model an earlier PM environment with the gateway dependencies installed, except MCP.
    # Directory junctions work without developer mode or admin privileges on Windows.
    for package in Path(sysconfig.get_path("purelib")).iterdir():
        if package.name == "mcp" or package.name.startswith(("mcp-", "mcp_", "__editable__")):
            continue
        dest = site / package.name
        if package.is_dir() and os.name == "nt":
            import _winapi
            _winapi.CreateJunction(str(package), str(dest))
        elif package.is_dir():
            dest.symlink_to(package, target_is_directory=True)
        else:
            shutil.copyfile(package, dest)
    (state / "facts.json").write_text(json.dumps({"packages": {"venv": {"environment": str(venv)}}}), encoding="utf8")


def check_gateway(server):
    config = json.load(sys.stdin)
    root = Path(os.environ["HERMES_HOME"])
    source = Path(os.environ["CANVAS_TEST_HERMES_SOURCE"])
    server_name, = config["mcp_servers"]
    profile_name = "canvas-" + server_name.split("_")[1]
    profile = root / "profiles" / profile_name
    profile.mkdir(parents=True)
    plugin = Path(__file__).resolve().parents[2] / "resources/hermes-plugins/oxlyc-canvas-tool-protocol"
    shutil.copytree(plugin, profile / "plugins" / plugin.name)
    endpoint = f"http://127.0.0.1:{server.server_port}/v1"
    model = {"provider": "custom", "default": "deepseek-flash", "base_url": endpoint, "api_key": "fixture-local-only"}
    common = {"model": model, "gateway": {"multiplex_profiles": True}, "auxiliary": {"title_generation": {"enabled": False}}}
    (root / "config.yaml").write_text(json.dumps(common), encoding="utf8")
    config = {**config, **common}
    profile_config = profile / "config.yaml"
    # The gateway must do its own native startup discovery; no calls to register_mcp_servers here.
    profile_config.write_text(json.dumps({**config, "tools": {"tool_search": {"enabled": "auto"}}}), encoding="utf8")
    (profile / ".env").write_text("API_SERVER_KEY=local-fixture-profile-key\n", encoding="utf8")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    base = f"http://127.0.0.1:{port}/p/{profile_name}"
    inherited = {"PATH", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP", "NUMBER_OF_PROCESSORS",
                 "PROCESSOR_ARCHITECTURE", "LD_LIBRARY_PATH", "LANG"}
    env = {key: value for key, value in os.environ.items() if key.upper() in inherited}
    env.update(HOME=str(root.parent), USERPROFILE=str(root.parent), HERMES_HOME=str(root), PYTHONPATH=str(source),
               NO_PROXY="127.0.0.1,localhost", PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1",
               GATEWAY_MULTIPLEX_PROFILES="1", API_SERVER_ENABLED="true", API_SERVER_HOST="127.0.0.1",
               API_SERVER_PORT=str(port), API_SERVER_KEY="local-fixture-primary-key",
               HERMES_GATEWAY_LOCK_DIR=str(root / "locks"), HERMES_DISABLE_LAZY_INSTALLS="1")
    stage_pm_generation_without_mcp(root, source)
    probe = [sys.executable, "-c", "import hermes_cli.main; from importlib.util import find_spec; "
             "print('mcp available:', find_spec('mcp') is not None)"]
    assert "mcp available: False" in subprocess.check_output(probe, env=env, cwd=source, text=True, timeout=20)
    with gateway(source, env, root, base):
        first = run(base, "按集建子项目。")
        assert first["output"] == old_reply
        previous_requests = Model.completion_requests
        nonce = str(uuid.uuid4())
        target = f"mcp__{server_name}__oxlyc_scene_canvas"
        blocked = run(base, "每集建子项目。", first["session_id"], f"[Dopi canvas tools {nonce} {target}]")
        assert blocked["session_id"] == first["session_id"] and "画布工具尚未加载" in blocked["output"], blocked["output"]
        assert Model.completion_requests == previous_requests
        assert (profile / (".dopi-missing-catalog-" + nonce)).is_file()
    env["HERMES_INSTALL_STATE_DIR"] = str(root / "cache" / "dopi-launcher-state")
    assert "mcp available: True" in subprocess.check_output(probe, env=env, cwd=source, text=True, timeout=20)
    profile_config.write_text(json.dumps(config), encoding="utf8")
    with gateway(source, env, root, base):
        second = run(base, "请继续原请求。", blocked["session_id"], f"[Dopi canvas tools {uuid.uuid4()} {target}]")
        assert second["session_id"] == first["session_id"]
        assert second["output"] == final_reply and steps == ["old-turn", "place", "place", "final"], steps
        edited = run(base, "请留在本场，将第02集已有视频节点“入场”改为低位跟拍，再读回确认。",
                     second["session_id"], f"[Dopi canvas tools {uuid.uuid4()} {target}]")
        assert edited["session_id"] == first["session_id"] and edited["output"] == revision_reply
        assert steps[-5:] == ["locate", "read", "write", "read-back", "verified"], steps


if __name__ == "__main__":
    original_message = canvas_scene_search_turn.next_message
    def checked_message(body):
        try:
            if not steps:
                assert not body.get("tools"), "The original misconfigured profile should have no tools"
                steps.append("old-turn")
                return {"content": old_reply}
            if "final" in steps:
                return edit_existing_prompt(body)
            return original_message(body)
        except Exception:
            names = [tool["function"]["name"] for tool in body.get("tools", [])]
            prior = any(msg.get("content") == old_reply for msg in body["messages"])
            print(f"Gateway request: history={prior}, tools={names}, steps={steps}", file=sys.stderr)
            raise
    canvas_scene_search_turn.next_message = checked_message
    with ThreadingHTTPServer(("127.0.0.1", 0), Model) as mock:
        Thread(target=mock.serve_forever, daemon=True).start()
        try:
            check_gateway(mock)
        finally:
            mock.shutdown()
