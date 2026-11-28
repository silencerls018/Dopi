// Explicit live smoke test: uses Qoder quota, but never executes production tools.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startQoderAgentServer } from '../electron/ai/qoderAgent/chatServer';

const started = await startQoderAgentServer({ port: 0, requestTimeoutMs: 90000,
  getModel: () => process.env.OXLYC_QODER_SMOKE_MODEL || 'Auto' });
if (!started.ok) throw new Error(started.error);
const handle = started.handle;
const tools = [{ type: 'function', function: { name: 'diagnostic_lookup',
  description: 'Read a diagnostic value by key. Call it to get the secret diagnostic value.',
  parameters: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'], additionalProperties: false } } }];
const messages: any[] = [{ role: 'system', content: 'Use the supplied tool when asked. Only actual tool results contain diagnostic values.' },
  { role: 'user', content: 'Call diagnostic_lookup with key="bridge-test". Do not guess the result.' }];
async function request(body: object) {
  const response = await fetch(`${handle.baseUrl}/chat/completions`, { method: 'POST',
    headers: { authorization: `Bearer ${handle.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const result = await response.json() as any;
  assert.equal(response.status, 200, JSON.stringify(result));
  return result;
}
try {
  console.log('Requesting a real native Qoder tool proposal...');
  const first = await request({ messages, tools, tool_choice: 'required' });
  assert.equal(first.choices[0].finish_reason, 'tool_calls');
  const call = first.choices[0].message.tool_calls[0];
  assert.equal(call.function.name, 'diagnostic_lookup');
  assert.deepEqual(JSON.parse(call.function.arguments), { key: 'bridge-test' });
  console.log('Native tool call received:', call.function.name);
  // Simulates the external executor's result; this nonce was never in model input.
  const nonce = crypto.randomBytes(12).toString('hex');
  messages.push(first.choices[0].message, { role: 'tool', tool_call_id: call.id,
    content: JSON.stringify({ value: nonce }) }, { role: 'user', content: 'Now return only the exact diagnostic value from the tool result.' });
  const second = await request({ messages, tools, tool_choice: 'none' });
  assert.equal(second.choices[0].finish_reason, 'stop');
  assert.ok(second.choices[0].message.content.includes(nonce), 'tool result was not preserved');
  console.log('PASS: native call -> external result -> final answer. No production tool executed.');
} finally { await handle.close(); }
