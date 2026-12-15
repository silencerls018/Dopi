import { c0Control } from '../shared/textCharacters'
import { uiText } from '../i18n/uiText'
import { app, dialog, net, shell, type OpenDialogOptions } from 'electron';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { contentTypeFromPath, extensionFromMime } from '../assets/assetPaths';
import { sanitizeDownloadName } from '../assets/downloadAsset';
import { getLastDownloadDir, pickDownloadDir, rememberDownloadDir } from '../assets/downloadPrefs';
import { getMainWindow } from '../mainWindowRegistry';

const TEXT_LIMIT = 512 * 1024;
const DATA_URL_LIMIT = 16 * 1024 * 1024;
const LANGUAGES: Record<string, string> = {
  '.md': 'markdown', '.txt': 'text', '.log': 'text', '.json': 'json', '.csv': 'csv',
  '.html': 'html', '.htm': 'html', '.css': 'css', '.js': 'javascript', '.mjs': 'javascript',
  '.ts': 'typescript', '.tsx': 'tsx', '.jsx': 'jsx', '.py': 'python', '.yaml': 'yaml',
  '.yml': 'yaml', '.toml': 'toml', '.xml': 'xml', '.svg': 'xml', '.sh': 'shell',
};

/** Local BOT files belong to the native shell, not an ambient profile gateway. */
export function resolveBotFilePath(raw: unknown, projectRoot: string, cwd?: unknown): string {
  let value = String(raw || '').trim().replace(/^`|`$/g, '');
  if (!value || c0Control.test(value)) throw new Error('文件路径无效');
  if (/^file:/i.test(value)) value = fileURLToPath(value);
  // Hermes media links may decode file:///C:/... to /C:/... in the renderer.
  if (process.platform === 'win32' && /^\/[a-z]:[\\/]/i.test(value)) value = value.slice(1);
  if (/^~[\\/]/.test(value)) value = path.join(os.homedir(), value.slice(2));
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^[a-z]:[\\/]/i.test(value)) throw new Error('不支持的文件地址');
  const base = typeof cwd === 'string' && path.isAbsolute(cwd) ? cwd : projectRoot;
  return path.resolve(base, value);
}

async function fileInfo(file: string) {
  const stat = await fs.stat(file);
  if (!stat.isFile()) throw new Error('请选择文件，文件夹不能下载或预览');
  return stat;
}

async function readText(file: string) {
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error('请选择文件，文件夹不能预览');
    const buffer = Buffer.alloc(Math.min(stat.size, TEXT_LIMIT));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const bytes = buffer.subarray(0, bytesRead);
    const binary = bytes.includes(0);
    return { path: file, byteSize: stat.size, binary, truncated: stat.size > bytesRead,
      language: LANGUAGES[path.extname(file).toLowerCase()] || 'text',
      mimeType: contentTypeFromPath(file), text: binary ? '' : bytes.toString('utf8') };
  } finally { await handle.close(); }
}

async function saveDestination(name: string): Promise<string | null> {
  const preferred = getLastDownloadDir();
  const preferredExists = preferred ? await fs.stat(preferred).then(stat => stat.isDirectory(), () => false) : false;
  const directory = pickDownloadDir(preferred, app.getPath('downloads'), () => preferredExists);
  const options = { defaultPath: path.join(directory, name) };
  const parent = getMainWindow();
  const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
  return result.canceled || !result.filePath ? null : path.resolve(result.filePath);
}

async function saveImage(raw: string, projectRoot: string, request: Record<string, unknown>) {
  // Local files keep the byte-for-byte copy path, including selecting themselves.
  if (!/^(data:|https?:\/\/)/i.test(raw)) return handleDesktopBotFile(projectRoot, { ...request, action: 'save' });
  let bytes: Buffer;
  let mime: string;
  let name = '';
  if (/^data:/i.test(raw)) {
    const match = /^data:(image\/[-+.\w]+)(;base64)?,([\s\S]*)$/i.exec(raw);
    if (!match) throw new Error('图片数据地址无效');
    mime = match[1].toLowerCase();
    if (match[2] && !/^[a-z0-9+/\s]*={0,2}$/i.test(match[3])) throw new Error('图片数据无效');
    bytes = match[2] ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]), 'utf8');
  } else {
    // Native fetch avoids renderer CORS/CSP download failures for displayed URLs.
    const response = await net.fetch(raw);
    if (!response.ok) throw new Error(`图片下载失败（${response.status}）`);
    const urlName = path.basename(decodeURIComponent(new URL(raw).pathname));
    mime = (response.headers.get('content-type') || contentTypeFromPath(urlName)).split(';')[0].trim().toLowerCase();
    if (!mime.startsWith('image/')) throw new Error('下载地址没有返回图片');
    bytes = Buffer.from(await response.arrayBuffer());
    name = urlName;
  }
  if (!bytes.length) throw new Error('图片内容为空');
  name = sanitizeDownloadName(String(request.suggestedName || name)) || `image.${extensionFromMime(mime)}`;
  if (!path.extname(name)) name += `.${extensionFromMime(mime)}`;
  const destination = await saveDestination(name);
  if (!destination) return { canceled: true, saved: false };
  await fs.writeFile(destination, bytes);
  rememberDownloadDir(path.dirname(destination));
  return { saved: true, path: destination };
}

export async function handleDesktopBotFile(projectRoot: string, request: Record<string, unknown>): Promise<unknown> {
  const action = String(request.action || '');
  if (action === 'pick-folders') {
    const options: OpenDialogOptions = { title: uiText('selectAReferenceFolder'), defaultPath: projectRoot, properties: ['openDirectory', 'multiSelections'] };
    const window = getMainWindow();
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    return result.canceled ? [] : result.filePaths;
  }
  const raw = String(request.path || '').trim();
  if (action === 'save-image') return saveImage(raw, projectRoot, request);
  if (action === 'normalize-preview' && /^https?:\/\//i.test(raw)) {
    const url = new URL(raw);
    return { kind: 'url', label: url.hostname, source: raw, url: url.href };
  }
  const file = resolveBotFilePath(raw, projectRoot, request.cwd);
  if (action === 'reveal') {
    // Electron silently ignores missing paths; return the native Hermes result
    // so its file card can show the translated missing-file notification.
    try { await fs.stat(file); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
    shell.showItemInFolder(file);
    return true;
  }
  if (action === 'open') {
    await fileInfo(file);
    const error = await shell.openPath(file);
    if (error) throw new Error(error);
    return { opened: true, path: file };
  }
  if (action === 'read-text') return readText(file);
  if (action === 'read-data-url') {
    const handle = await fs.open(file, 'r');
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) throw new Error('请选择文件，文件夹不能预览');
      if (stat.size > DATA_URL_LIMIT) throw new Error('文件超过 16 MB，请下载后打开');
      const buffer = Buffer.alloc(Math.min(stat.size + 1, DATA_URL_LIMIT + 1));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead > DATA_URL_LIMIT) throw new Error('文件超过 16 MB，请下载后打开');
      const bytes = buffer.subarray(0, bytesRead);
      return `data:${contentTypeFromPath(file)};base64,${bytes.toString('base64')}`;
    } finally { await handle.close(); }
  }
  if (action === 'normalize-preview') {
    const stat = await fileInfo(file);
    const mimeType = contentTypeFromPath(file);
    const ext = path.extname(file).toLowerCase();
    const previewKind = mimeType.startsWith('image/') ? 'image' : ext === '.pdf' ? 'pdf'
      : ext === '.html' || ext === '.htm' ? 'html' : 'text';
    return { kind: 'file', label: path.basename(file), path: file, source: raw,
      url: pathToFileURL(file).href, previewKind, byteSize: stat.size,
      mimeType, language: LANGUAGES[ext] || 'text' };
  }
  if (action !== 'save') throw new Error('Unsupported BOT file action');
  await fileInfo(file);
  const name = sanitizeDownloadName(path.basename(String(request.suggestedName || ''))) || path.basename(file);
  const destination = await saveDestination(name);
  if (!destination) return { canceled: true, saved: false };
  // Selecting the source itself is a successful no-op; never truncate it.
  const same = process.platform === 'win32' ? file.toLowerCase() === destination.toLowerCase() : file === destination;
  if (!same) await fs.copyFile(file, destination);
  rememberDownloadDir(path.dirname(destination));
  return { saved: true, path: destination };
}
