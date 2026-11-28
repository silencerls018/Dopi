"""Isolated official Hermes executor; launched only by the companion .mts file."""
import json
import os
import pathlib
import secrets
import socket
import base64

home = pathlib.Path(os.environ['HERMES_HOME']).resolve()
assert home.name.startswith('oxlyc-qoder-continuation-')
# This verification must never use an inherited remote model or production MCP.
connect = socket.socket.connect
def loopback_only(sock, address):
    if isinstance(address, tuple) and address[0] not in ('127.0.0.1', '::1', 'localhost'):
        raise RuntimeError('Verification only permits loopback networking')
    return connect(sock, address)
socket.socket.connect = loopback_only
# The production plugin supplies this same route through official middleware.
# This isolated ephemeral-port fixture uses native default_headers.
route = base64.urlsafe_b64encode(json.dumps({'home': str(home), 'session': 'isolated-continuation-test'}).encode()).decode().rstrip('=')
(home / 'config.yaml').write_text('toolsets: [adapter_test]\ntools:\n  tool_search:\n    enabled: "off"\nmodel:\n  context_length: 128000\n  default_headers:\n    x-oxlyc-provider-route: ' + route + '\n', encoding='utf-8')

from run_agent import AIAgent
from tools.registry import registry

receipts = []
reasoning = []
nonce = secrets.token_hex(12)
def receipt(args, **kwargs):
    assert args['text'] == '中文', args
    index = args['index']
    receipts.append(index)
    (home / 'receipts.json').write_text(json.dumps(receipts), encoding='utf-8')
    return json.dumps({'receipt': f'REAL_{nonce}_{index}', 'index': index}, ensure_ascii=False)

registry.register(name='adapter_receipt', toolset='adapter_test', schema={
    'name': 'adapter_receipt', 'description': 'Harmless test tool returning a unique receipt. No files or tasks are changed.',
    'parameters': {'type': 'object', 'properties': {'index': {'type': 'integer'}, 'text': {'type': 'string'}},
                   'required': ['index', 'text']},
}, handler=receipt)
agent = AIAgent(base_url=os.environ['QODER_BRIDGE_URL'], api_key=os.environ['QODER_BRIDGE_TOKEN'],
    provider='custom', api_mode='chat_completions', model='qoder-agent', enabled_toolsets=['adapter_test'],
    max_iterations=5, run_budget_seconds=int(os.environ.get("QODER_VERIFY_BUDGET", "150")), quiet_mode=True, skip_context_files=True,
    skip_memory=True, skip_background_review=True, load_soul_identity=False,
    session_id='isolated-continuation-test', cwd=str(home),
    stream_delta_callback=lambda text: None, reasoning_callback=lambda text: reasoning.append(text))
result = agent.run_conversation(
    'Isolated protocol test. Call adapter_receipt three times with index 0, 1, 2 and text 中文. '
    'Then call it once with index 3 and text 中文. After receiving all four actual receipts, '
    'reply HERMES_CONTINUATION_OK and include the last receipt. Do not use any other tools.')
(home / 'result.json').write_text(json.dumps(result, ensure_ascii=False, default=str), encoding='utf-8')
assert sorted(receipts) == [0, 1, 2, 3], receipts
assert 'HERMES_CONTINUATION_OK' in result.get('final_response', ''), result.get('final_response')
assert nonce in result.get('final_response', ''), 'Final response did not receive the real executor receipt'
(home / 'reasoning.json').write_text(json.dumps(reasoning, ensure_ascii=False), encoding='utf-8')
if os.environ.get('QODER_VERIFY_LIVE') != '1':
    assert reasoning == ['PUBLIC_REASONING_0', 'PUBLIC_REASONING_3', 'PUBLIC_REASONING_FINAL'], reasoning
print(json.dumps({'ok': True, 'receipts': receipts, 'reasoning_chars': sum(map(len, reasoning)), 'tool_results': sum(m.get('role') == 'tool' for m in result.get('messages', []))}))
