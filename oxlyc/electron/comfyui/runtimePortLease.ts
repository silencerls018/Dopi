import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { freePort } from './runtimeProcess';

// Python can take minutes before binding. Reserve the choice across Oxlyc processes during that gap.
export async function reserveRuntimePort(preferred: number, directory = path.join(os.tmpdir(), 'oxlyc-comfyui-port-leases')): Promise<{ port: number; release: () => void }> {
  fs.mkdirSync(directory, { recursive: true });
  for (let port = preferred; port < Math.min(65536, preferred + 80); port++) {
    const file = path.join(directory, port + '.json'), token = crypto.randomUUID();
    try {
      const fd = fs.openSync(file, 'wx'); fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token })); fs.closeSync(fd);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      try {
        const owner = JSON.parse(fs.readFileSync(file, 'utf8')) as { pid?: number };
        if (Number.isInteger(owner.pid) && owner.pid! > 0) {
          try { process.kill(owner.pid!, 0); } catch (reason) {
            if ((reason as NodeJS.ErrnoException).code === 'ESRCH') { fs.unlinkSync(file); port--; }
          }
        }
      } catch { /* An incomplete live lease is left intact; another port remains available. */ }
      continue;
    }
    const release = () => {
      try { if (JSON.parse(fs.readFileSync(file, 'utf8')).token === token) fs.unlinkSync(file); } catch { /* Best effort; stale leases can be recovered after exit. */ }
    };
    try { if (await freePort(port) === port) return { port, release }; }
    catch (error) { release(); throw error; }
    release();
  }
  throw new Error('没有可用的 ComfyUI 启动端口，请稍后重试');
}
