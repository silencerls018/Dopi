import { afterEach, expect, it, vi } from 'vitest';
import http from 'node:http';
import { createHermesRenderer, startHermesRendererServer } from './hermesRendererServer';
import { contentSecurityPolicyForUrl } from '../contentSecurityPolicy';
let host: Awaited<ReturnType<typeof startHermesRendererServer>> | undefined;
afterEach(() => { host?.close(); host = undefined; });

it('opens only when needed, coalesces callers, retries a failed bind and accepts only the live frame', async () => {
  const read = vi.fn(async () => new Response('ok'));
  const origin = vi.fn();
  const start = vi.fn(startHermesRendererServer).mockRejectedValueOnce(new Error('port unavailable'));
  const renderer = createHermesRenderer(read, origin, start);
  const policy = contentSecurityPolicyForUrl('file:///app/index.html', false, renderer.frameSource);
  expect(policy).toContain(`frame-src oxlyc-local://hermes ${renderer.frameSource}`);
  expect(start).not.toHaveBeenCalled();
  expect(renderer.allowLoopbackFrame(renderer.frameSource.replace(':*', ':1234'))).toBe(false);
  await expect(renderer.url()).rejects.toThrow('port unavailable');
  expect(origin).not.toHaveBeenCalled();
  try {
    const [url, same] = await Promise.all([renderer.url(), renderer.url()]);
    expect(same).toBe(url);
    expect(await renderer.url()).toBe(url);
    expect(start).toHaveBeenCalledTimes(2);
    expect(origin).toHaveBeenCalledWith(url);
    expect(renderer.frameSource.replace(':*', `:${new URL(url).port}`)).toBe(url);
    expect(renderer.allowLoopbackFrame(`${url}?embed=bots#test`)).toBe(true);
    expect(renderer.allowLoopbackFrame(url.replace('http:', 'https:'))).toBe(false);
    expect(renderer.allowLoopbackFrame(url.replace(new URL(url).origin, 'http://127.0.0.1:1'))).toBe(false);
    expect(renderer.allowLoopbackFrame(url.replace('index.html', 'main.js'))).toBe(false);
    renderer.close();
    expect(origin).toHaveBeenLastCalledWith('');
    expect(renderer.allowLoopbackFrame(url)).toBe(false);
    await expect(renderer.url()).rejects.toThrow('closed');
  } finally { renderer.close(); }
  expect(origin).toHaveBeenCalledTimes(2);
});

it('closes a listener that finishes binding during quit without exposing its origin', async () => {
  const close = vi.fn();
  const origin = vi.fn();
  const renderer = createHermesRenderer(vi.fn(), origin, async () => ({ url: 'http://127.0.0.1:1234/', close }));
  const opening = renderer.url();
  renderer.close();
  await expect(opening).rejects.toThrow('closed');
  expect(close).toHaveBeenCalledOnce();
  expect(origin).not.toHaveBeenCalled();
});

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
