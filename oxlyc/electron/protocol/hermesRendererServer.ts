import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { contentSecurityPolicyForUrl } from '../contentSecurityPolicy';

/** Serve the unchanged official renderer on a loopback origin supported by
 * Hermes' Skills Hub. Only bundled renderer assets are exposed, never APIs or
 * project files. The existing local-protocol reader retains path validation. */
export async function startHermesRendererServer(read: (request: Request) => Promise<Response>): Promise<{
  url: string; close: () => void;
}> {
  const prefix = `/${randomBytes(24).toString('hex')}/`;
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
  return { url: `${origin}${prefix}index.html`, close: () => { server.closeAllConnections(); server.close(); } };
}
