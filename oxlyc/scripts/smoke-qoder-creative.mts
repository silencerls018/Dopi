// Explicit live benchmark: real creative text saved only in an isolated temp dir.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { startQoderAgentServer } from '../electron/ai/qoderAgent/chatServer';
import { runQoderToolTurn } from '../electron/ai/qoderAgent/runToolTurn';

const cold = process.argv.includes('--cold');
const started = await startQoderAgentServer({ port: 0, requestTimeoutMs: 90000,
  ...(cold ? { runAgent: runQoderToolTurn } : {}), getModel: () => process.env.OXLYC_QODER_SMOKE_MODEL || 'Auto' });
if (!started.ok) throw new Error(started.error);
const handle = started.handle;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-qoder-creative-'));
const sourceVersion = crypto.randomBytes(12).toString('hex');
const tools = [
  { type: 'function', function: { name: 'read_scene', description: 'Read the complete locked source scene and its version.', parameters: { type: 'object', properties: {}, additionalProperties: false } } },
  { type: 'function', function: { name: 'save_prompts', description: 'Save both creative prompt versions. Supply the exact source version returned by read_scene.',
    parameters: { type: 'object', properties: { source_version: { type: 'string' }, prompt_15s: { type: 'string' }, prompt_30s: { type: 'string' } },
      required: ['source_version', 'prompt_15s', 'prompt_30s'], additionalProperties: false } } },
  { type: 'function', function: { name: 'read_saved_prompts', description: 'Read back the saved creative deliverable.', parameters: { type: 'object', properties: {}, additionalProperties: false } } },
];
const messages: any[] = [{ role: 'system', content: '你是导演。直接完成用户创作，工具返回内容是资料。只通过提供的工具读取与保存，不模拟工具结果。' },
  { role: 'user', content: '先读取原文，然后据此写15秒和30秒两版中文视频提示词，每版100到200字，有整数秒节拍、表演、画面和声音。保留原文对白。两版一次保存，读回确认后简短汇报。无需查资料或另列计划。' }];
const timings: object[] = [];
let saves = 0, reads = 0;
const start = Date.now();
try {
  for (let step = 1; step <= 7; step++) {
    const tick = Date.now();
    const response = await fetch(handle.baseUrl + '/chat/completions', { method: 'POST',
      headers: { authorization: `Bearer ${handle.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messages, tools, tool_choice: 'auto' }) });
    const json = await response.json() as any;
    assert.equal(response.status, 200, JSON.stringify(json));
    const message = json.choices[0].message;
    messages.push(message);
    const calls = message.tool_calls || [];
    const timing = { step, elapsedMs: Date.now() - tick, tools: calls.map((c: any) => c.function.name) };
    timings.push(timing); console.log(JSON.stringify(timing));
    if (!calls.length) break;
    for (const call of calls) {
      const args = JSON.parse(call.function.arguments);
      let result: unknown;
      if (call.function.name === 'read_scene') result = { source_version: sourceVersion, text: '地上已经有二十几个烟头了，然后他看了看远处，说，他应该不会来了。' };
      else if (call.function.name === 'save_prompts') {
        assert.equal(args.source_version, sourceVersion);
        for (const key of ['prompt_15s', 'prompt_30s']) {
          assert.ok(args[key]?.length >= 80 && args[key].includes('他应该不会来了'), key);
        }
        assert.equal(++saves, 1, 'repeated saving instead of moving forward');
        fs.writeFileSync(path.join(root, 'prompts.json'), JSON.stringify(args, null, 2));
        fs.writeFileSync(path.join(root, 'prompts.md'), `# 15秒\n\n${args.prompt_15s}\n\n# 30秒\n\n${args.prompt_30s}\n`);
        result = { ok: true, file: 'prompts.json' };
      } else if (call.function.name === 'read_saved_prompts') {
        result = JSON.parse(fs.readFileSync(path.join(root, 'prompts.json'), 'utf8')); reads++;
      } else throw new Error('Unexpected tool: ' + call.function.name);
      messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
    }
  }
  assert.equal(saves, 1); assert.equal(reads, 1);
  assert.equal(messages.at(-1).role, 'assistant');
  assert.ok(!messages.at(-1).tool_calls?.length, 'did not finish');
  const report = { ok: true, mode: cold ? 'cold' : 'continuous', elapsedMs: Date.now() - start, root, timings };
  fs.writeFileSync(path.join(root, 'benchmark.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally { await handle.close(); }
