import { once } from 'node:events';
import type { Server } from 'node:http';

// Non-privileged ports blocked by Fetch (https://fetch.spec.whatwg.org/#port-blocking).
// A machine's configured ephemeral range can overlap these ports, even on loopback.
const blocked = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000,
  6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);

export async function listenCanvasRelay(server: Server, signal: AbortSignal): Promise<number> {
  for (let attempt = 0; attempt < 16; attempt++) {
    signal.throwIfAborted();
    const listening = once(server, 'listening', { signal });
    server.listen({ port: 0, host: '127.0.0.1', signal });
    await listening;
    signal.throwIfAborted();
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('无法读取画布工具连接端口');
    if (address.port >= 1024 && !blocked.has(address.port)) return address.port;
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
  throw new Error('无法为画布工具分配可用 HTTP 端口');
}
