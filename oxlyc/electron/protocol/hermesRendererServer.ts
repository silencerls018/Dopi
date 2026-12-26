import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { contentSecurityPolicyForUrl } from '../contentSecurityPolicy';

/** Serve the unchanged official renderer on a loopback origin supported by
 * Hermes' Skills Hub. Only bundled renderer assets are exposed, never APIs or
 * project files. The existing local-protocol reader retains path validation. */
export async function startHermesRendererServer(read: (request: Request) => Promise<Response>, key = randomBytes(24).toString('hex')): Promise<{
  url: string; close: () => void;
}> {
  if (!/^[0-9a-f]{48}$/.test(key)) throw new Error('Invalid Hermes renderer key');
  const prefix = `/${key}/`;
  let origin = '';
  const server = http.createServer((request, response) => {
    void (async () => {
      if (request.headers.host !== new URL(origin).host
        || !['GET', 'HEAD'].includes(request.method || '')
        || !request.url?.startsWith(prefix)) {
        response.writeHead(404).end(); return;
      }
      const url = new URL(request.url, origin);
      if (!url.pathname.startsWith(prefix)) { response.writeHead(404).end(); return; }
      const local = `oxlyc-local://hermes/${url.pathname.slice(prefix.length)}${url.search}`;
      const result = await read(new Request(local, { method: request.method,
        headers: request.headers.range ? { Range: request.headers.range } : {} }));
      const headers = Object.fromEntries(result.headers.entries());
      // Cross-origin pages cannot read the local bundle via fetch.
      delete headers['access-control-allow-origin'];
      headers['content-security-policy'] = contentSecurityPolicyForUrl(local)!;
      headers['x-content-type-options'] = 'nosniff';
      response.writeHead(result.status, headers);
      response.end(request.method === 'HEAD' ? undefined : Buffer.from(await result.arrayBuffer()));
    })().catch(() => { if (!response.headersSent) response.writeHead(500); response.end(); });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); });
  });
  const address = server.address();
  if (!address || typeof address === 'string') { server.close(); throw new Error('Hermes renderer address unavailable'); }
  origin = `http://127.0.0.1:${address.port}`;
  server.unref();
  return { url: `${origin}${prefix}index.html`, close: () => { server.close(); server.closeAllConnections(); } };
}

/**
 * The workbench receives its CSP before a user opens Hermes. Pin the private
 * path in that policy and verify the exact live port at request time. No
 * listener, bundled files or media origin are needed to open Dopi itself.
 */
export function createHermesRenderer(
  read: Parameters<typeof startHermesRendererServer>[0],
  setOrigin: (url: string) => void,
  start = startHermesRendererServer,
) {
  const key = randomBytes(24).toString('hex');
  const entry = `/${key}/index.html`;
  let current: Awaited<ReturnType<typeof startHermesRendererServer>> | undefined;
  let opening: Promise<string> | undefined;
  let stopped = false;

  async function open() {
    const server = await start(read, key);
    try {
      if (stopped) throw new Error('Hermes renderer closed');
      setOrigin(server.url);
      current = server;
      return server.url;
    } catch (error) {
      server.close();
      throw error;
    }
  }

  return {
    frameSource: `http://127.0.0.1:*${entry}`,
    allowLoopbackFrame(url: string) {
      return !!current && url.split(/[?#]/, 1)[0] === current.url;
    },
    async url() {
      if (stopped) throw new Error('Hermes renderer closed');
      if (current) return current.url;
      return opening ??= open().finally(() => { opening = undefined; });
    },
    close() {
      stopped = true;
      if (!current) return;
      const server = current;
      current = undefined;
      setOrigin('');
      server.close();
    },
  };
}
