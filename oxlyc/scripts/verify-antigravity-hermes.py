"""Harmless executor in a fresh home, launched by verify-antigravity-hermes.mts."""
import json
import os
import pathlib
import secrets
import socket

home = pathlib.Path(os.environ["HERMES_HOME"]).resolve()
assert home.name.startswith("oxlyc-agy-verify-")
connect = socket.socket.connect


def loopback_only(sock, address):
    if isinstance(address, tuple) and address[0] not in ("127.0.0.1", "::1", "localhost"):
        raise RuntimeError("Verification only permits loopback networking")
    return connect(sock, address)


socket.socket.connect = loopback_only
(home / "config.yaml").write_text(
    'toolsets: [adapter_test]\ntools:\n  tool_search:\n    enabled: "off"\n'
    'model:\n  context_length: 128000\n', encoding="utf-8"
)
from run_agent import AIAgent
from tools.registry import registry

receipts = []
nonce = secrets.token_hex(12)
payload = {"quote": '镜中人物说："别动"\n第二行\\path', "shots": [{"lens": 35, "seconds": 5}]}


def receipt(args, **kwargs):
    assert args["payload"] == payload, args
    index = args["index"]
    receipts.append(index)
    (home / "receipts.json").write_text(json.dumps(receipts), encoding="utf-8")
    return json.dumps({**({"padding": "paged-result-" * 700} if os.environ.get("AGY_VERIFY_LARGE") and index == 1 else {}),
                       "receipt": f"REAL_{nonce}_{index}", "index": index}, ensure_ascii=False)


registry.register(name="adapter_receipt", toolset="adapter_test", schema={
    "name": "adapter_receipt",
    "description": "Harmless verification receipt. Only writes this isolated test's receipt file.",
    "parameters": {
        "type": "object",
        "$defs": {"payload": {"type": "object", "properties": {
            "quote": {"type": "string"}, "shots": {"type": "array", "items": {"type": "object"}}
        }, "required": ["quote", "shots"]}},
        "properties": {"index": {"type": "integer"}, "payload": {"$ref": "#/$defs/payload"}},
        "required": ["index", "payload"],
    },
}, handler=receipt)
agent = AIAgent(
    base_url=os.environ["AGY_VERIFY_URL"], api_key=os.environ["AGY_VERIFY_TOKEN"],
    provider="custom", api_mode="chat_completions", model="antigravity-agent",
    enabled_toolsets=["adapter_test"], max_iterations=6, run_budget_seconds=270,
    quiet_mode=True, skip_context_files=True, skip_memory=True, skip_background_review=True,
    load_soul_identity=False, session_id="isolated-agy-verification", cwd=str(home),
)
result = agent.run_conversation(
    ("Isolated protocol test. Call adapter_receipt sequentially for index 0, then 1, then 2, waiting for each real result. "
     if os.environ.get("AGY_VERIFY_SEQUENTIAL") else
     "Isolated protocol test. Call adapter_receipt for index 0, 1, 2. After those real results, ")
    + "After index 2's result, call it for index 3. Every call must have payload equal to "
    + json.dumps(payload, ensure_ascii=False)
    + (". First use list_resources for ServerName hermes. Read every large result via read_resource and next_uri before continuing. "
       if os.environ.get("AGY_VERIFY_LARGE") else "")
    + ". After all four receipts reply HERMES_CONTINUATION_OK and the last receipt. "
    "Do not execute files or commands yourself; Hermes owns tool execution."
)
(home / "result.json").write_text(json.dumps(result, ensure_ascii=False, default=str), encoding="utf-8")
expected_error = os.environ.get("AGY_VERIFY_ERROR")
if expected_error:
    assert not receipts, receipts
    expected_message = {
        "permission_denied": "原生操作未获授权",
        "empty_output": "CLI 返回空结果",
        "invalid_output": "工具响应不是有效 JSON",
        "content_blocked": "上游内容安全检查拒绝",
    }[expected_error]
    assert expected_message in result.get("error", ""), result.get("error")
    assert "HTTP 422" in result.get("error", ""), result.get("error")
else:
    assert sorted(receipts) == [0, 1, 2, 3], receipts
    assert "HERMES_CONTINUATION_OK" in result.get("final_response", ""), result.get("final_response")
    assert nonce in result.get("final_response", ""), "Missing real executor receipt"
print(json.dumps({"ok": True, "expected_error": expected_error, "receipts": receipts}))
