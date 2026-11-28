import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { writeJsonFileAtomic } from '../jsonFile';
import type { WorkflowLibrary } from './workflowLibrary';

export async function readBody(req: IncomingMessage, maxBytes = 16 * 1024 * 1024): Promise<Buffer> {
  const parts: Buffer[] = []; let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > maxBytes) throw new Error('请求内容过大');
    parts.push(Buffer.from(chunk));
  }
  return Buffer.concat(parts);
}
export function replyJson(res: ServerResponse, value: unknown, status = 200): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}
function localPath(root: string, name: string): string {
  const decoded = decodeURIComponent(name).replace(/\\/g, '/');
  if (decoded.includes('\0') || decoded.split('/').some(part => part === '..') || /^[a-z]:/i.test(decoded))
    throw new Error('无效工作流文件路径');
  const result = path.resolve(root, decoded);
  if (result !== root && !result.startsWith(root + path.sep)) throw new Error('工作流文件超出项目范围');
  // Do not follow symlinks/junctions out of this project's isolated data directory.
  let current = result;
  while (current.startsWith(root) && current !== path.dirname(root)) {
    if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) throw new Error('工作流目录不允许符号链接');
    if (current === root) break;
    current = path.dirname(current);
  }
  return result;
}
function fileInfo(file: string, base: string) {
  const stat = fs.statSync(file);
  return { path: path.relative(base, file).replace(/\\/g, '/'), size: stat.size, modified: stat.mtimeMs, created: stat.birthtimeMs };
}
/** Mirror ComfyUI's user-data protocol locally, so editor saves/settings never touch MiniMax's user directory. */
export async function handleWorkflowUserData(root: string, req: IncomingMessage, res: ServerResponse, library?: WorkflowLibrary): Promise<boolean> {
  const url = new URL(req.url || '/', 'http://localhost');
  const route = url.pathname.replace(/^\/api(?=\/)/, '');
  if (!/^\/(?:users|settings|userdata|v2\/userdata)(?:\/|$)/.test(route)) return false;
  fs.mkdirSync(root, { recursive: true });
  if (route === '/users') { replyJson(res, { storage: 'server', migrated: true }); return true; }
  if (route === '/settings' || route.startsWith('/settings/')) {
    const file = path.join(root, 'comfy.settings.json');
    const settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { 'Comfy.TutorialCompleted': true };
    const key = decodeURIComponent(route.slice('/settings/'.length));
    if (req.method === 'POST') {
      const value = JSON.parse((await readBody(req)).toString());
      if (route === '/settings') Object.assign(settings, value); else settings[key] = value;
      writeJsonFileAtomic(file, settings);
      replyJson(res, null);
    } else replyJson(res, route === '/settings' ? settings : settings[key] ?? null);
    return true;
  }
  if (route === '/userdata' || route === '/v2/userdata') {
    const v2 = route === '/v2/userdata';
    const dir = localPath(root, url.searchParams.get(v2 ? 'path' : 'dir') || '');
    const directory = path.relative(root, dir).replace(/\\/g, '/');
    const entries = new Map<string, ReturnType<typeof fileInfo> & { type: 'file' | 'directory' }>();
    const fromLibrary = library && (!directory || directory === 'workflows' || directory.startsWith('workflows/')) ? await library.files(true) : new Map();
    for (const item of fromLibrary.values()) {
      const relative = path.posix.relative(directory, item.path);
      if (!relative || relative.startsWith('../') || relative === '..') continue;
      if (v2) {
        const name = relative.split('/')[0], full = [directory, name].filter(Boolean).join('/');
        entries.set(full, { path: full, size: item.size, modified: item.modified, created: item.created, type: relative.includes('/') ? 'directory' : 'file' });
      } else if (url.searchParams.get('recurse') === 'true' || !relative.includes('/'))
        entries.set(item.path, { path: item.path, size: item.size, modified: item.modified, created: item.created, type: 'file' });
    }
    const walk = (folder: string) => {
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) continue;
        const file = path.join(folder, entry.name);
        if (v2 || entry.isFile()) { const info = fileInfo(file, root); entries.set(info.path, { ...info, type: entry.isDirectory() ? 'directory' : 'file' }); }
        if (entry.isDirectory() && !v2 && url.searchParams.get('recurse') === 'true') walk(file);
      }
    };
    if (fs.existsSync(dir)) walk(dir);
    const files = [...entries.values()].sort((a, b) => a.type.localeCompare(b.type) || a.path.localeCompare(b.path, 'zh-CN', { numeric: true })).map(item => {
      if (v2) return { ...item, name: path.posix.basename(item.path), modified: item.modified / 1000 };
      const info = { path: path.posix.relative(directory, item.path), size: item.size, modified: item.modified, created: item.created };
      return url.searchParams.get('full_info') === 'true' ? info : url.searchParams.get('split') === 'true' ? [info.path, ...info.path.split('/')] : info.path;
    });
    replyJson(res, files); return true;
  }
  const names = route.slice('/userdata/'.length).split('/move/');
  const file = localPath(root, names[0]);
  const exists = fs.existsSync(file);
  const name = path.relative(root, file).replace(/\\/g, '/');
  const moveName = names[1] ? path.relative(root, localPath(root, names[1])).replace(/\\/g, '/') : '';
  const sourceFiles = library && [name, moveName].some(item => /^workflows\/(?:环境工作流|我的工作流)\//.test(item)) ? await library.files() : new Map();
  const source = sourceFiles.get(name);
  if (req.method === 'GET') {
    if ((!exists || !fs.statSync(file).isFile()) && !source) { res.writeHead(404).end(); return true; }
    const content = !exists && source ? await source.read() : null;
    res.writeHead(200, { 'content-type': file.endsWith('.css') ? 'text/css' : 'application/octet-stream',
      'x-content-type-options': 'nosniff', 'content-disposition': file.endsWith('.css') ? 'inline' : 'attachment' });
    if (content) res.end(content); else fs.createReadStream(file).pipe(res);
  } else if (req.method === 'DELETE') {
    if (source) library!.hide(name);
    if (exists && fs.statSync(file).isFile()) fs.unlinkSync(file);
    res.writeHead(204).end();
  } else if (req.method === 'POST') {
    const destination = names[1] ? localPath(root, names[1]) : file;
    const destinationName = path.relative(root, destination).replace(/\\/g, '/');
    if ((fs.existsSync(destination) || sourceFiles.has(destinationName)) && url.searchParams.get('overwrite') === 'false') { res.writeHead(409).end(); return true; }
    if (names[1] && !exists && !source) { res.writeHead(404).end(); return true; }
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    if (names[1] && exists) fs.renameSync(file, destination);
    else {
      const body = names[1] ? await source!.read() : await readBody(req);
      const temp = destination + '.' + crypto.randomUUID() + '.tmp';
      fs.writeFileSync(temp, body); fs.renameSync(temp, destination);
    }
    if (names[1] && source && name !== destinationName) library!.hide(name);
    replyJson(res, url.searchParams.get('full_info') === 'true' ? fileInfo(destination, root) : fileInfo(destination, root).path);
  } else res.writeHead(405).end();
  return true;
}
