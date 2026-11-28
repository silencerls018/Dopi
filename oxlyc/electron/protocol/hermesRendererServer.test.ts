import { afterEach, expect, it, vi } from 'vitest';
import http from 'node:http';
import { startHermesRendererServer } from './hermesRendererServer';
import { contentSecurityPolicyForUrl } from '../contentSecurityPolicy';
let host: Awaited<ReturnType<typeof startHermesRendererServer>> | undefined;
afterEach(() => { host?.close(); host = undefined; });

it('serves only bundled assets on its private loopback path with the Hermes document policy', async () => {
  const read = vi.fn(async (request: Request) => new Response(request.url, { headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'text/html' } }));
  host = await startHermesRendererServer(read);
  const response = await fetch(`${host.url}?embed=bots`);
  expect(await response.text()).toBe('oxlyc-local://hermes/index.html?embed=bots');
  expect(response.headers.get('content-security-policy')).toContain('https://hermes-agent.nousresearch.com');
  expect(response.headers.get('access-control-allow-origin')).toBeNull();
  expect(contentSecurityPolicyForUrl('file:///app/index.html', false, host.url)).toContain(`frame-src oxlyc-local://hermes ${host.url}`);
  expect(contentSecurityPolicyForUrl('https://hermes-agent.nousresearch.com/docs/skills', false, host.url)).toBeNull();
  for (const url of [new URL('/index.html', host.url).href, new URL('../private.txt', host.url).href, host.url.replace('index.html', '%2e%2e/secret')]) {
    expect((await fetch(url)).status).toBe(404);
  }
  expect((await fetch(host.url, { method: 'POST' })).status).toBe(404);
  const wrongHost = await new Promise<number | undefined>(resolve => {
    http.get(host!.url, { headers: { Host: 'untrusted.example' } }, response => { response.resume(); resolve(response.statusCode); });
  });
  expect(wrongHost).toBe(404);
  expect(read).toHaveBeenCalledTimes(1);
});
