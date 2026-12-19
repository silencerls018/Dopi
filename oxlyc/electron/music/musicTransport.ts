import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { getSettingsRoot } from "../settings/settingsRoot";
import type { MusicImport, MusicSettingsUpdate } from "./musicContract";
type MusicEndpoint = 'host' | 'window' | 'player'
export type PlayerCommand = { action: 'open' | 'file' | 'folder' | 'toggle' | 'pause' | 'stop'; path?: string; language?: 'zh' | 'en' }
type MusicMessage = { action: "focus" | "refresh-credentials" | "shutdown" | "host-status" | "target" | "analysis-runtime" | "music-models-refresh" }
  | { action: 'player-theme'; colorScheme: 'light' | 'dark' | 'system' }
  | { action: 'player'; command: PlayerCommand }
  | { action: 'analysis-hermes'; prompt: string }
  | { action: 'analysis-settings'; refreshSource?: string }
  | { action: 'analysis-save'; input: Partial<MusicSettingsUpdate> }
  | { action: 'favorite-links-target-save'; remote: string; expectedRemote: string }
  | { action: "import"; item: MusicImport };

function connectionInfo() {
  const root = getSettingsRoot();
  fs.mkdirSync(root, { recursive: true });
  const file = path.join(root, "music-bridge-token");
  try {
    fs.writeFileSync(file, randomUUID(), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  return {
    token: fs.readFileSync(file, "utf8"),
    hash: createHash("sha256").update(path.resolve(root)).digest("hex").slice(0, 24),
  };
}
export function musicPipe(kind: MusicEndpoint): string {
  const id = `oxlyc-music-${connectionInfo().hash}-${kind}`;
  return process.platform === "win32" ? `\\\\.\\pipe\\${id}` : path.join(os.tmpdir(), `${id}.sock`);
}
export function requestMusicPipe<T = unknown>(
  kind: MusicEndpoint,
  payload: MusicMessage,
  timeout = 15000,
  options?: { signal?: AbortSignal; onEvent?: (event: unknown) => void },
): Promise<T> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(musicPipe(kind));
    const abort = () => socket.destroy(new Error('已取消音乐分析'));
    options?.signal?.addEventListener('abort', abort, { once: true });
    if (options?.signal?.aborted) abort();
    socket.once('close', () => options?.signal?.removeEventListener('abort', abort));
    let buffer = "";
    let completed = false;
    socket.setEncoding("utf8");
    socket.setTimeout(timeout, () => socket.destroy(new Error("音乐窗口连接超时")));
    socket.on("error", reject);
    socket.on("connect", () => socket.write(JSON.stringify({ token: connectionInfo().token, payload }) + "\n"));
    socket.on("data", (data) => {
      buffer += data;
      if (buffer.length > 2_000_000) return socket.destroy(new Error("音乐消息过大"));
      while (buffer.includes('\n')) {
        const index = buffer.indexOf('\n'), line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        try {
          const result = JSON.parse(line);
          if (result.event) { options?.onEvent?.(result.event); continue; }
          completed = true; socket.end();
          if (result.ok) resolve(result.value);
          else reject(new Error(result.error));
          return;
        } catch (error) { socket.destroy(); reject(error); return; }
      }
    });
    socket.on("end", () => {
      if (!completed) reject(new Error("音乐连接已关闭"));
    });
  });
}
export async function serveMusicPipe(
  kind: MusicEndpoint,
  handler: (payload: MusicMessage, context: { signal: AbortSignal; emit: (event: unknown) => void }) => Promise<unknown>,
): Promise<net.Server> {
  const address = musicPipe(kind);
  if (process.platform !== "win32" && fs.existsSync(address)) {
    // The application's single-instance lock is acquired before this function.
    fs.unlinkSync(address);
  }
  const server = net.createServer((socket) => {
    const controller = new AbortController();
    socket.once('close', () => controller.abort());
    let buffer = "";
    let received = false;
    socket.setEncoding("utf8");
    socket.setTimeout(20000, () => socket.destroy());
    socket.on("error", () => undefined);
    socket.on("data", (data) => {
      if (received) return;
      buffer += data;
      if (buffer.length > 2_000_000) {
        socket.destroy();
        return;
      }
      if (!buffer.includes("\n")) return;
      received = true;
      void (async () => {
        try {
          const request = JSON.parse(buffer.split("\n")[0]);
          if (request.token !== connectionInfo().token) throw new Error("音乐连接未授权");
          if (['analysis-settings', 'analysis-save', 'analysis-runtime', 'music-models-refresh'].includes(request.payload?.action)) socket.setTimeout(90000);
          if (request.payload?.action === 'analysis-hermes') socket.setTimeout(600000);
          const value = await handler(request.payload, { signal: controller.signal, emit: event => {
            if (!socket.destroyed) socket.write(JSON.stringify({ event }) + '\n');
          } });
          socket.end(JSON.stringify({ ok: true, value }) + "\n");
        } catch (error) {
          socket.end(
            JSON.stringify({ ok: false, error: error instanceof Error ? error.message : "音乐操作失败" }) + "\n",
          );
        }
      })();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(address, resolve);
  });
  return server;
}
