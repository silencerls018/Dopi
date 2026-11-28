import http from 'node:http';
import https from 'node:https';
import type { Socket } from 'node:net';
import path from 'node:path';
import type { WorkflowScope } from './workflowContract';
import type { WorkflowStore } from './workflowStore';
import { scopeKey } from './workflowStore';
import { comfyJson, WorkflowRuns } from './workflowRuns';
import type { ComfyQueue } from './workflowProtocol';
import { handleWorkflowUserData, readBody, replyJson } from './workflowUserData';
import { WorkflowLibrary, type WorkflowLibrarySource } from './workflowLibrary';
import type { WorkflowServiceAccess } from './workflowService';

export async function createWorkflowProxy(scope: WorkflowScope, store: WorkflowStore, runs: WorkflowRuns, sources?: WorkflowLibrarySource[] | Promise<WorkflowLibrarySource[]>, canSubmit: () => boolean = () => true, service?: WorkflowServiceAccess) {
  const base = store.read(scope).baseUrl;
  const library = Promise.resolve(sources).then(value => value ? new WorkflowLibrary(store.directory(scope), value, base) : undefined);
  // Static frontend assets never wait for the environment workflow library.
  void library.catch(() => {});
  const target = new URL(base);
  const transport = target.protocol === 'https:' ? https : http;
  const sockets = new Set<Socket>();
  let origin = '';
  const ownIds = () => new Set(store.read(scope).runs.map(run => run.promptId).filter(Boolean));
  const validOrigin = (req: http.IncomingMessage) => req.headers.host === new URL(origin).host &&
    (!req.headers.origin || req.headers.origin === origin);
  const server = http.createServer((req, res) => {
    void (async () => {
      if (!validOrigin(req)) { res.writeHead(403).end(); return; }
      const requestUrl = new URL(req.url || '/', origin);
      if (requestUrl.origin !== origin || requestUrl.pathname.startsWith('//')) { res.writeHead(403).end(); return; }
      const route = requestUrl.pathname.replace(/^\/api(?=\/)/, '');
      if (route === '/oxlyc/session-checkpoint' && req.method === 'POST') {
        // Local draft checkpoints must work while a cached editor cannot submit GPU jobs.
        store.archiveSession(scope, JSON.parse((await readBody(req, 64 * 1024 * 1024)).toString()));
        replyJson(res, {}); return;
      }
      if (route === '/oxlyc/start-service' && req.method === 'POST' && service) { replyJson(res, await service.start()); return; }
      if (await handleWorkflowUserData(path.join(store.directory(scope), 'userdata'), req, res,
        /^\/(?:userdata|v2\/userdata)(?:\/|$)/.test(route) ? await library : undefined)) return;
      if (route === '/prompt' && req.method === 'POST') {
        if (!canSubmit()) { replyJson(res, { error: '页面正在恢复或关闭，请待页面就绪后运行' }, 409); return; }
        if (service && !(await service.read(true)).online) { replyJson(res, { error: '服务已停止或连接不可用，请先点击“启动服务”或回到节点的环境设置。任务未提交。' }, 503); return; }
        const result = await runs.submit(scope, JSON.parse((await readBody(req)).toString()));
        const status = result.oxlyc_http_status || 200; delete result.oxlyc_http_status;
        replyJson(res, result, Number(status)); return;
      }
      if (route === '/queue' && req.method === 'GET') {
        const queue = await comfyJson<ComfyQueue>(base, '/queue'); const ids = ownIds();
        replyJson(res, { queue_running: (queue.queue_running || []).filter(item => ids.has(item[1])),
          queue_pending: (queue.queue_pending || []).filter(item => ids.has(item[1])) }); return;
      }
      if (route === '/history' || route.startsWith('/history/')) {
        if (req.method !== 'GET') { replyJson(res, { error: '共享服务的运行历史由原服务管理' }, 403); return; }
        const ids = ownIds();
        const results = await Promise.all([...ids].slice(0, 100).map(id => comfyJson(base, '/history/' + encodeURIComponent(id!))));
        replyJson(res, Object.assign({}, ...results)); return;
      }
      if (route === '/jobs' || route.startsWith('/jobs/')) {
        const ids = ownIds(), parts = route.split('/').filter(Boolean);
        if (req.method === 'GET' && parts.length === 1) {
          const results = await Promise.all([...ids].map(id => comfyJson(base, '/api/jobs/' + encodeURIComponent(id!)).catch(() => null)));
          let jobs = results.filter((job): job is Record<string, unknown> => Boolean(job));
          const statuses = requestUrl.searchParams.get('status')?.split(',');
          const workflow = requestUrl.searchParams.get('workflow_id');
          if (statuses) jobs = jobs.filter(job => statuses.includes(String(job.status)));
          if (workflow) jobs = jobs.filter(job => job.workflow_id === workflow);
          const duration = requestUrl.searchParams.get('sort_by') === 'execution_duration';
          const order = requestUrl.searchParams.get('sort_order') === 'asc' ? 1 : -1;
          const score = (job: Record<string, unknown>) => duration ? Number(job.execution_end_time || 0) - Number(job.execution_start_time || 0) : Number(job.create_time || 0);
          jobs.sort((a, b) => order * (score(a) - score(b)));
          const offset = Math.max(0, Number(requestUrl.searchParams.get('offset')) || 0);
          const limit = Math.min(1000, Math.max(1, Number(requestUrl.searchParams.get('limit')) || 100));
          replyJson(res, { jobs: jobs.slice(offset, offset + limit), pagination: { offset, limit, total: jobs.length, has_more: offset + limit < jobs.length } }); return;
        }
        if (req.method === 'GET' && parts.length === 2) {
          if (!ids.has(parts[1])) { res.writeHead(404).end(); return; }
          replyJson(res, await comfyJson(base, '/api/jobs/' + encodeURIComponent(parts[1]))); return;
        }
        if (req.method === 'POST' && (parts[1] === 'cancel' || parts[2] === 'cancel')) {
          const body = JSON.parse((await readBody(req)).toString() || '{}');
          const selected: unknown = parts[1] === 'cancel' ? body.job_ids : [parts[1]];
          if (!Array.isArray(selected) || selected.some(id => !ids.has(id))) { res.writeHead(403).end(); return; }
          for (const id of selected) {
            const run = store.read(scope).runs.find(item => item.promptId === id);
            if (run) await runs.cancel(scope, run.id);
          }
          replyJson(res, { cancelled: selected.length > 0 }); return;
        }
        res.writeHead(405).end(); return;
      }
      if ((route === '/queue' || route === '/interrupt') && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)).toString() || '{}');
        const document = store.read(scope);
        const selected = route === '/interrupt'
          ? document.runs.filter(run => body.prompt_id ? run.promptId === body.prompt_id : run.state === 'running')
          : document.runs.filter(run => (body.delete || []).includes(run.promptId));
        if (body.clear || !selected.length) { replyJson(res, { error: '只能取消此工作流拥有的任务' }, 403); return; }
        for (const run of selected) await runs.cancel(scope, run.id);
        replyJson(res, {}); return;
      }
      if (/^\/upload\/(?:image|mask)$/.test(route) && req.method === 'POST') {
        const body = await readBody(req, 256 * 1024 * 1024);
        const form = await new Response(new Uint8Array(body), { headers: { 'content-type': req.headers['content-type'] || '' } }).formData();
        form.set('subfolder', 'oxlyc/' + scopeKey(scope)); form.set('overwrite', 'false'); form.set('type', 'input');
        const response = await fetch(base + route, { method: 'POST', body: form, signal: AbortSignal.timeout(120_000), redirect: 'error' });
        replyJson(res, await response.json(), response.status); return;
      }
      // This is a borrowed runtime. Installing extensions, restarting, freeing another client's models,
      // or clearing its global history must remain an explicit action in the owning application.
      if (!['GET', 'HEAD'].includes(req.method || 'GET') && !/^\/upload\/(?:image|mask)$/.test(route)) {
        replyJson(res, { error: '当前复用 MiniMax 服务，环境管理请在 MiniMax 中操作；工作流保存已独立到本项目。' }, 403); return;
      }
      const headers = { ...req.headers, host: target.host, origin: target.origin, referer: target.origin + '/' };
      delete headers.cookie;
      const upstreamUrl = new URL(base); upstreamUrl.pathname = requestUrl.pathname; upstreamUrl.search = requestUrl.search;
      const upstream = transport.request(upstreamUrl, { method: req.method, headers }, response => {
        const forwarded = { ...response.headers }; delete forwarded['set-cookie'];
        res.writeHead(response.statusCode || 502, forwarded); response.pipe(res);
      });
      upstream.setTimeout(60_000, () => upstream.destroy(new Error('ComfyUI 请求超时')));
      upstream.on('error', error => { if (!res.headersSent) replyJson(res, { error: error.message }, 502); else res.destroy(); });
      res.on('close', () => upstream.destroy()); req.pipe(upstream);
    })().catch(error => { if (!res.headersSent) replyJson(res, { error: String(error.message || error) }, 500); else res.destroy(); });
  });
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  server.on('upgrade', (req, socket, head) => {
    if (!validOrigin(req) || !/^\/(?:api\/)?ws(?:\?|$)/.test(req.url || '')) { socket.destroy(); return; }
    // A new local proxy port must not create a new backend execution client on every reopen.
    // This matches WorkflowRuns.submit, so the native websocket reconnects to the original job.
    const websocketUrl = new URL(req.url || '/', base);
    websocketUrl.searchParams.set('clientId', scopeKey(scope));
    const upstream = transport.request(websocketUrl, { headers: { ...req.headers, host: target.host, origin: base } });
    upstream.on('upgrade', (response, peer, data) => {
      sockets.add(peer); peer.on('close', () => sockets.delete(peer));
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(response.headers).map(([key, value]) => `${key}: ${value}`).join('\r\n')}\r\n\r\n`);
      if (head.length) peer.write(head); if (data.length) socket.write(data);
      socket.pipe(peer); peer.pipe(socket);
      socket.on('error', () => peer.destroy()); peer.on('error', () => socket.destroy());
      socket.on('close', () => peer.destroy()); peer.on('close', () => socket.destroy());
    });
    upstream.on('error', () => socket.destroy()); upstream.end();
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { origin, close() { for (const socket of sockets) socket.destroy(); server.close(); } };
}
