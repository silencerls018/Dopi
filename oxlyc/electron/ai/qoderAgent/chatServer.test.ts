import { describe, expect, it, vi } from "vitest";
import { HERMES_PLACEHOLDER_API_KEY, startQoderAgentServer, type QoderAgentServerOptions } from "./chatServer";
import { providerActivities, PROVIDER_ROUTE_HEADER } from '../providerActivity';
import type { ChatMessage } from './continuousSession';
import path from 'node:path';
import { randomInt } from 'node:crypto';

const ENTRY = { hostExe: "/x/Qoder.exe", runtimeScript: "/x/runtime.mjs", installDir: "/x" };

async function withServer(options: Partial<QoderAgentServerOptions> = {}) {
  // Keep this loopback fixture outside Fetch's blocked ports on Windows.
  // Retry only bind collisions, never a failed HTTP request or assertion.
  for (let attempt = 0; ; attempt++) {
    const started = await startQoderAgentServer({
      port: randomInt(20_000, 60_000),
      resolveEntry: () => ENTRY,
      ...options,
    });
    if (started.ok) return started.handle;
    if (options.port !== undefined || !started.error.includes('已被占用') || attempt >= 15) throw new Error(started.error);
  }
}

describe("Qoder 回环 OpenAI 兼容端点", () => {
  it('rejects both model listing and generation immediately when runtime compatibility is disabled', async () => {
    let enabled = true;
    const runAgent = vi.fn(async () => undefined);
    const handle = await withServer({ isAvailable: () => enabled, runAgent });
    const headers = { Authorization: `Bearer ${handle.token}`, 'content-type': 'application/json' };
    try {
      expect((await fetch(handle.baseUrl + '/models', { headers })).status).toBe(200);
      enabled = false;
      expect((await fetch(handle.baseUrl + '/models', { headers })).status).toBe(503);
      expect((await fetch(handle.baseUrl + '/chat/completions', { method: 'POST', headers, body: JSON.stringify({ messages: [{ role: 'user', content: 'fixture' }] }) })).status).toBe(503);
      expect(runAgent).not.toHaveBeenCalled();
    } finally { await handle.close(); }
  });

  it('closes the listening port before waiting for a slow worker cleanup', async () => {
    let release!: () => void;
    const cleanup = new Promise<void>(resolve => { release = resolve; });
    const handle = await withServer({ onClose: () => cleanup });
    const closing = handle.close();
    try {
      await expect(fetch(handle.baseUrl + '/models')).rejects.toThrow();
    } finally { release(); await closing; }
  });
  it('streams opt-in progress without exposing reasoning or changing other callers inactivity policy', async () => {
    const timeouts: number[] = [];
    const handle = await withServer({ requestTimeoutMs: 123,
      runAgent: async (_e, _p, _s, onText, _a, timeout, _tools, _m, _ms, _effort, observer) => {
        timeouts.push(timeout); observer?.onActivity?.({ phase: 'reasoning' }); onText('{"ok":true}');
      } });
    const send = (wait: boolean) => fetch(`${handle.baseUrl}/chat/completions`, { method: 'POST',
      headers: { authorization: `Bearer ${handle.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ stream: true, oxlyc_wait_for_completion: wait, messages: [{ role: 'user', content: 'task' }] }) });
    try {
      const optedIn = await (await send(true)).text();
      expect(optedIn).toContain('event: oxlyc-progress');
      expect(optedIn).toContain('"phase":"reasoning"');
      expect(optedIn).toContain('data: [DONE]');
      expect(await (await send(false)).text()).not.toContain('event: oxlyc-progress');
      expect(timeouts).toEqual([0, 123]);
    } finally { await handle.close(); }
  });
  it('isolates concurrent request models and leaves the account default and other callers unchanged', async () => {
    const received: { prompt: string; model?: string; effort?: string }[] = [];
    const handle = await withServer({ getModel: () => 'account-default', getModels: () => ['account-default', 'music-only'], getReasoningEffort: () => 'high',
      runAgent: async (_e, prompt, _s, onText, _a, _t, _ts, model, _ms, effort) => { received.push({ prompt, model, effort }); onText('{"ok":true}'); } });
    const send = (prompt: string, model?: unknown) => fetch(`${handle.baseUrl}/chat/completions`, { method: 'POST',
      headers: { authorization: `Bearer ${handle.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], ...(model === undefined ? {} : { oxlyc_model: model }) }) });
    try {
      const results = await Promise.all([send('music', 'music-only'), send('bot')]);
      expect(results.map(result => result.status)).toEqual([200, 200]);
      expect(received).toEqual(expect.arrayContaining([{ prompt: 'music', model: 'music-only', effort: undefined }, { prompt: 'bot', model: 'account-default', effort: 'high' }]));
      expect((await send('invalid', 'removed-model')).status).toBe(502);
      expect((await send('invalid', {})).status).toBe(400);
      expect(received).toHaveLength(2);
      expect((await send('after')).status).toBe(200);
      expect(received.at(-1)?.model).toBe('account-default');
    } finally { await handle.close(); }
  });
  it.each(['Qoder', 'WorkBuddy', 'Codex'])('reports %s endpoint lifecycle consistently without credentials or department claims', async backendName => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    let handle: Awaited<ReturnType<typeof withServer>> | undefined;
    try {
      handle = await withServer({ backendName });
      expect(log.mock.calls).toEqual([[`[oxlyc:account] ${backendName} 本机文本端点已监听：${handle.baseUrl}`]]);
      expect((await fetch(handle.baseUrl + '/models', { headers: { Authorization: `Bearer ${handle.token}` } })).ok).toBe(true);
      const token = handle.token, baseUrl = handle.baseUrl;
      await handle.close(); handle = undefined;
      expect(log.mock.calls[1]).toEqual([`[oxlyc:account] ${backendName} 本机文本端点已关闭：${baseUrl}`]);
      expect(JSON.stringify(log.mock.calls)).not.toContain(token);
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/部门|Profile|登录成功/);
    } finally { await handle?.close(); log.mockRestore(); }
  });

  it('does not report a listening endpoint when startup fails', async () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      expect((await startQoderAgentServer({ resolveEntry: () => null })).ok).toBe(false);
      expect(log).not.toHaveBeenCalled();
    } finally { log.mockRestore(); }
  });

  it.each([true, false])('keeps provider queue metadata outside answer/reasoning and clears status on completion (stream=%s)', async stream => {
    const home = path.resolve('activity-http-fixture'), session = `session-${stream}`;
    const phases: Array<string | null> = [];
    const unsubscribe = providerActivities.onChange(event => { if (event.session === session) phases.push(event.activity?.phase || null); });
    const handle = await withServer({ runAgent: async (_e, _p, _s, onText, _a, _t, _ts, _m, _ms, _ef, observer) => {
      observer!.onActivity!({ phase: 'queued', queueCount: 42 });
      expect(providerActivities.read(home, session)?.phase).toBe('queued');
      observer!.onActivity!({ phase: 'waiting' });
      observer!.onReasoning!('public reasoning');
      onText('answer');
    } });
    try {
      const res = await fetch(`${handle.baseUrl}/chat/completions`, { method: 'POST',
        headers: { authorization: `Bearer ${handle.token}`, 'content-type': 'application/json',
          [PROVIDER_ROUTE_HEADER]: Buffer.from(JSON.stringify({ home, session })).toString('base64url') },
        body: JSON.stringify({ stream, messages: [{ role: 'user', content: 'test' }] }) });
      const output = await res.text();
      expect(output).toContain('"reasoning_content":"public reasoning"');
      expect(output).toContain('"content":"answer"');
      expect(output).not.toContain('queueCount');
      expect(providerActivities.read(home, session)).toBeNull();
      expect(phases).toEqual(['waiting', 'queued', 'waiting', 'reasoning', 'responding', null]);
    } finally { unsubscribe(); await handle.close(); }
  });
  it.each([true, false])('returns a classified HTTP error before structured output (stream=%s)', async stream => {
    const handle = await withServer({ deferStreamHeaders: true,
      formatError: error => ({ status: 422, code: 'invalid_output', message: error.message }),
      runAgent: async () => { throw new Error('malformed native result'); } });
    try {
      const res = await fetch(`${handle.baseUrl}/chat/completions`, { method: 'POST',
        headers: { authorization: `Bearer ${handle.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ stream, messages: [{ role: 'user', content: 'test' }] }) });
      expect(res.status).toBe(422);
      expect(res.headers.get('content-type')).toBe('application/json');
      expect(await res.json()).toEqual({ error: { status: 422, code: 'invalid_output', message: 'malformed native result' } });
    } finally { await handle.close(); }
  });
  it('starts a deferred stream on a validated tools-only completion', async () => {
    const handle = await withServer({ deferStreamHeaders: true, runAgent: async () => ({
      id: 'call_validated', type: 'function', function: { name: 'lookup', arguments: '{}' },
    }) });
    try {
      const res = await fetch(`${handle.baseUrl}/chat/completions`, { method: 'POST',
        headers: { authorization: `Bearer ${handle.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ stream: true, messages: [{ role: 'user', content: 'test' }] }) });
      expect(res.status).toBe(200);
      const frames = (await res.text()).split('\n\n').filter(s => s.startsWith('data: {')).map(s => JSON.parse(s.slice(6)));
      expect(frames[0].choices[0].delta).toEqual({ role: 'assistant' });
      expect(frames[1].choices[0].delta.tool_calls[0].id).toBe('call_validated');
      expect(frames[2].choices[0].finish_reason).toBe('tool_calls');
    } finally { await handle.close(); }
  });
  it('keeps already-started stream failures in SSE', async () => {
    const handle = await withServer({ deferStreamHeaders: true,
      formatError: error => ({ status: 403, code: 'permission_denied', message: error.message }),
      runAgent: async (_e, _p, _s, onText) => { onText('partial'); throw new Error('denied'); } });
    try {
      const res = await fetch(`${handle.baseUrl}/chat/completions`, { method: 'POST',
        headers: { authorization: `Bearer ${handle.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ stream: true, messages: [{ role: 'user', content: 'test' }] }) });
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('"code":"permission_denied"');
    } finally { await handle.close(); }
  });
  it('honors per-session OpenAI reasoning overrides without changing account defaults', async () => {
    const used: Array<string | undefined> = [];
    const handle = await withServer({ getReasoningEffort: () => 'medium', runAgent: async (_e, _p, _s, onText, _signal, _timeout, _tools, _model, _messages, effort) => { used.push(effort); onText('OK'); } });
    try {
      for (const override of [{}, { reasoning_effort: 'high' }, { reasoning: { effort: 'low' } }, { reasoning: { enabled: false } }, {}]) {
        const response = await fetch(`${handle.baseUrl}/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${handle.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ ...override, messages: [{ role: 'user', content: 'test' }] }) });
        expect(response.status).toBe(200); await response.text();
      }
      expect(used).toEqual(['medium', 'high', 'low', 'none', 'medium']);
    } finally { await handle.close(); }
  });
  it('reads the selected model for each new request without restarting or interrupting calls', async () => {
    let selected = 'Auto';
    const used: string[] = [];
    const handle = await withServer({ getModel: () => selected,
      runAgent: async (_e, _p, _s, onText, _signal, _timeout, _tools, model) => { used.push(model!); onText('OK'); } });
    try {
      for (const model of ['Auto', 'Qwen3.8-Flash']) {
        selected = model;
        const res = await fetch(`${handle.baseUrl}/chat/completions`, { method: 'POST',
          headers: { authorization: `Bearer ${handle.token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ model: 'qoder-agent', messages: [{ role: 'user', content: 'test' }] }) });
        expect(res.status).toBe(200); await res.text();
      }
      expect(used).toEqual(['Auto', 'Qwen3.8-Flash']);
    } finally { await handle.close(); }
  });
  it('transports native tool calls and preserves executor results on the next request', async () => {
    let count = 0;
    const call = { id: 'call_native', type: 'function' as const, function: { name: 'kanban_create', arguments: '{"title":"示例"}' } };
    const handle = await withServer({ runAgent: async (_entry, prompt, _system, onText, _signal, _timeout, selection) => {
      count++;
      if (count === 1) {
        expect(selection.tools[0].function.name).toBe('kanban_create');
        expect(selection.required).toBe(true);
        onText('正在创建。');
        return call;
      }
      expect(prompt).toContain('call_native');
      expect(prompt).toContain('t_real');
      expect(selection.tools).toHaveLength(0);
      onText('任务已创建 t_real');
    } });
    const post = (body: object) => fetch(`${handle.baseUrl}/chat/completions`, { method: 'POST',
      headers: { authorization: `Bearer ${handle.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    try {
      type Completion = { choices: { message: ChatMessage; finish_reason: string }[] };
      const messages: ChatMessage[] = [{ role: 'user', content: '创建任务' }];
      const first = await (await post({ messages, tools: [{ type: 'function', function: { name: 'kanban_create' } }], tool_choice: 'required' })).json() as Completion;
      expect(first.choices[0]).toMatchObject({ finish_reason: 'tool_calls', message: { tool_calls: [call] } });
      messages.push(first.choices[0].message, { role: 'tool', tool_call_id: call.id, content: '{"id":"t_real"}' });
      const second = await (await post({ messages, tool_choice: 'none' })).json() as Completion;
      expect(second.choices[0]).toMatchObject({ finish_reason: 'stop', message: { content: '任务已创建 t_real' } });
    } finally { await handle.close(); }
  });

  it('emits SSE tool_calls with index, id, arguments and tool_calls finish reason', async () => {
    const call = { id: 'call_sse', type: 'function' as const, function: { name: 'lookup', arguments: '{"key":"x"}' } };
    const handle = await withServer({ runAgent: async () => call });
    try {
      const res = await fetch(`${handle.baseUrl}/chat/completions`, { method: 'POST',
        headers: { authorization: `Bearer ${handle.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ stream: true, messages: [{ role: 'user', content: 'lookup' }], tools: [{ type: 'function', function: { name: 'lookup' } }] }) });
      const text = await res.text();
      const frames = text.split('\n\n').filter(s => s.startsWith('data: {')).map(s => JSON.parse(s.slice(6)));
      expect(frames.some(f => f.choices[0].delta.tool_calls?.[0].id === call.id)).toBe(true);
      expect(frames.at(-1).choices[0].finish_reason).toBe('tool_calls');
      expect(text.endsWith('data: [DONE]\n\n')).toBe(true);
    } finally { await handle.close(); }
  });

  it.each([false, true])('aborts model work when the HTTP client disconnects (deferred=%s)', async deferStreamHeaders => {
    const home = path.resolve('activity-cancel-fixture'), session = `cancel-${deferStreamHeaders}`;
    let notify!: () => void, started!: () => void;
    const cancelled = new Promise<void>(resolve => { notify = resolve; });
    const running = new Promise<void>(resolve => { started = resolve; });
    const handle = await withServer({ deferStreamHeaders, runAgent: async (_e, _p, _s, _onText, signal) => {
      started();
      await new Promise<void>(resolve => signal.addEventListener('abort', () => { notify(); resolve(); }, { once: true }));
    } });
    const controller = new AbortController();
    try {
      const pending = fetch(`${handle.baseUrl}/chat/completions`, { method: 'POST', signal: controller.signal,
        headers: { authorization: `Bearer ${handle.token}`, 'content-type': 'application/json',
          [PROVIDER_ROUTE_HEADER]: Buffer.from(JSON.stringify({ home, session })).toString('base64url') },
        body: JSON.stringify({ stream: true, messages: [{ role: 'user', content: 'hello' }] }) });
      const rejected = deferStreamHeaders ? expect(pending).rejects.toThrow() : undefined;
      if (!deferStreamHeaders) expect((await pending).status).toBe(200);
      await running;
      expect(providerActivities.read(home, session)?.phase).toBe('waiting');
      controller.abort();
      await rejected;
      await cancelled;
      expect(providerActivities.read(home, session)).toBeNull();
    } finally { await handle.close(); }
  });
  it("没装无头 Qoder 时明确失败，不起半死服务", async () => {
    const started = await startQoderAgentServer({ port: 0, resolveEntry: () => null });
    expect(started.ok).toBe(false);
    if (!started.ok) expect(started.error).toContain("没有找到 Qoder");
  });

  it("非 loopback 之外的未知端点 404", async () => {
    const handle = await withServer();
    try {
      const res = await fetch(`${handle.baseUrl.replace(/\/v1$/, "")}/nope`);
      expect(res.status).toBe(404);
    } finally {
      await handle.close();
    }
  });

  it("Bearer 不匹配一律 401：本机其它进程不能白烧用户额度", async () => {
    const handle = await withServer({ runAgent: async () => {} });
    try {
      const bad = await fetch(`${handle.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { authorization: "Bearer wrong-token-not-mine", "content-type": "application/json" },
        body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
      });
      expect(bad.status).toBe(401);
      expect((await bad.json() as { error: { message: string } }).error.message).toContain("token 不匹配");
      const models = await fetch(`${handle.baseUrl}/models`, { headers: { authorization: "Bearer wrong-token-not-mine" } });
      expect(models.status).toBe(401);
    } finally {
      await handle.close();
    }
  });

  it("Hermes 的占位 key 放行并打日志：主机门控让它发不出真 token，别把用户踢进死循环", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const handle = await withServer({ runAgent: async () => {} });
    try {
      const placeholder = await fetch(`${handle.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${HERMES_PLACEHOLDER_API_KEY}`, "content-type": "application/json" },
        body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
      });
      expect(placeholder.status).toBe(200);
      expect(warned).toHaveBeenCalledWith(expect.stringContaining("no-key-required"));
    } finally {
      await handle.close();
      warned.mockRestore();
    }
  });

  it("缺 Authorization 头单独报原话：authType 配成 none 时头会被 authHeaders() 整个丢掉", async () => {
    const handle = await withServer({ runAgent: async () => {} });
    try {
      const noHeader = await fetch(`${handle.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
      });
      expect(noHeader.status).toBe(401);
      expect((await noHeader.json() as { error: { message: string } }).error.message).toContain("缺少 Authorization 头");

      const wrongScheme = await fetch(`${handle.baseUrl}/models`, { headers: { authorization: handle.token } });
      expect(wrongScheme.status).toBe(401);
      expect((await wrongScheme.json() as { error: { message: string } }).error.message).toContain("Bearer <token>");
    } finally {
      await handle.close();
    }
  });

  it("非流式：回标准 chat.completion 形状，system 走系统提示不进 prompt", async () => {
    const runAgent = vi.fn(async (_e: unknown, prompt: string, system: string) => {
      void system;
      return prompt;
    });
    const handle = await withServer({
      runAgent: async (_entry, prompt, system, onText) => {
        runAgent(_entry, prompt, system);
        onText("第一段 ");
        onText("第二段");
      },
    });
    try {
      const res = await fetch(`${handle.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${handle.token}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: "qoder-agent",
          messages: [
            { role: "system", content: "你是导演" },
            { role: "user", content: "给我三个开场" },
          ],
        }),
      });
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        object: string;
        choices: Array<{ message: { role: string; content: string }; finish_reason: string }>;
      };
      expect(json.object).toBe("chat.completion");
      expect(json.choices[0].message.role).toBe("assistant");
      expect(json.choices[0].message.content).toBe("第一段 第二段");
      expect(json.choices[0].finish_reason).toBe("stop");
      // system 已分流成独立的角色设定参数（由 workerLaunch 落文件下发），prompt 里只剩问题
      const sentPrompt = String(runAgent.mock.calls[0]?.[1]);
      expect(sentPrompt).toBe("给我三个开场");
      expect(String(runAgent.mock.calls[0]?.[2])).toBe("你是导演");
    } finally {
      await handle.close();
    }
  });

  it("流式：SSE 逐块增量并以 [DONE] 收尾", async () => {
    const handle = await withServer({
      runAgent: async (_entry, _prompt, _system, onText) => {
        onText("abc");
        onText("def");
      },
    });
    try {
      const res = await fetch(`${handle.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${handle.token}`, "content-type": "application/json" },
        body: JSON.stringify({ stream: true, messages: [{ role: "user", content: "x" }] }),
      });
      expect(res.headers.get("content-type")).toContain("text/event-stream");
      const raw = await res.text();
      const frames = raw
        .split("\n\n")
        .filter((l) => l.startsWith("data: "))
        .map((l) => l.slice(6));
      expect(frames.at(-1)).toBe("[DONE]");
      const contents = frames
        .filter((f) => f !== "[DONE]")
        .map((f) => JSON.parse(f) as { choices: Array<{ delta: { content?: string } }> })
        .map((c) => c.choices[0].delta.content ?? "")
        .join("");
      expect(contents).toBe("abcdef");
    } finally {
      await handle.close();
    }
  });

  it("agent 报错：非流式回 502 并把上游原话放进 error.message", async () => {
    const handle = await withServer({
      runAgent: async () => {
        throw new Error("Qoder 尚未登录。");
      },
    });
    try {
      const res = await fetch(`${handle.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${handle.token}`, "content-type": "application/json" },
        body: JSON.stringify({ messages: [{ role: "user", content: "x" }] }),
      });
      expect(res.status).toBe(502);
      expect(((await res.json()) as { error: { message: string } }).error.message).toContain("尚未登录");
    } finally {
      await handle.close();
    }
  });

  it("空 messages 不发 agent（避免白起一个进程）", async () => {
    const runAgent = vi.fn(async () => {});
    const handle = await withServer({ runAgent });
    try {
      const res = await fetch(`${handle.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${handle.token}`, "content-type": "application/json" },
        body: JSON.stringify({ messages: [{ role: "user", content: "   " }] }),
      });
      expect(res.status).toBe(400);
      expect(runAgent).not.toHaveBeenCalled();
    } finally {
      await handle.close();
    }
  });
});
