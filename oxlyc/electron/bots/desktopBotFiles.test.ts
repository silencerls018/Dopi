import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { openDialog, saveDialog, rememberDir, nativeFetch, openPath, showItemInFolder } = vi.hoisted(() => ({ openDialog: vi.fn(), saveDialog: vi.fn(), rememberDir: vi.fn(), nativeFetch: vi.fn(), openPath: vi.fn(), showItemInFolder: vi.fn() }));
vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() }, dialog: { showOpenDialog: openDialog, showSaveDialog: saveDialog }, net: { fetch: nativeFetch }, shell: { openPath, showItemInFolder } }));
vi.mock('../assets/downloadPrefs', () => ({ getLastDownloadDir: () => '', pickDownloadDir: (_last: string, fallback: string) => fallback, rememberDownloadDir: rememberDir }));
vi.mock('../mainWindowRegistry', () => ({ getMainWindow: () => null }));
import { handleDesktopBotFile, resolveBotFilePath } from './desktopBotFiles';

let root: string;
let file: string;
const text = '# 深眸成品\n\n不要出现音乐，不要配乐。\n';
it('selects folder references without enumerating files and preserves cancellation', async () => {
  const folders = [path.join(root, '参考 目录'), path.join(root, '第二目录')];
  openDialog.mockResolvedValueOnce({ canceled: false, filePaths: folders });
  expect(await handleDesktopBotFile(root, { action: 'pick-folders' })).toEqual(folders);
  expect(openDialog).toHaveBeenLastCalledWith(expect.objectContaining({ defaultPath: root, properties: ['openDirectory', 'multiSelections'] }));
  openDialog.mockResolvedValueOnce({ canceled: true, filePaths: folders });
  expect(await handleDesktopBotFile(root, { action: 'pick-folders' })).toEqual([]);
});
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-bot-files-'));
  fs.mkdirSync(path.join(root, 'delivery'));
  file = path.join(root, 'delivery', '深眸-四单元提示词.md');
  fs.writeFileSync(file, text, 'utf8');
  openDialog.mockReset(); saveDialog.mockReset(); rememberDir.mockReset();
  nativeFetch.mockReset(); openPath.mockReset(); showItemInFolder.mockReset();
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

it('resolves absolute, relative and encoded file URLs without repeating the project path', async () => {
  for (const raw of [file, pathToFileURL(file).href, 'delivery/深眸-四单元提示词.md']) {
    expect(resolveBotFilePath(raw, root, root)).toBe(file);
    expect(await handleDesktopBotFile(root, { action: 'normalize-preview', path: raw, cwd: root }))
      .toMatchObject({ path: file, label: path.basename(file), language: 'markdown', previewKind: 'text' });
  }
  if (process.platform === 'win32') expect(resolveBotFilePath(`/${file.replace(/\\/g, '/')}`, root)).toBe(file);
});
it('reads real UTF-8 contents and reports missing files and directories', async () => {
  expect(await handleDesktopBotFile(root, { action: 'read-text', path: file })).toMatchObject({ text, binary: false, truncated: false });
  await expect(handleDesktopBotFile(root, { action: 'read-text', path: path.join(root, 'missing.md') })).rejects.toThrow('ENOENT');
  await expect(handleDesktopBotFile(root, { action: 'normalize-preview', path: root })).rejects.toThrow('文件夹');
  expect(() => resolveBotFilePath('https://example.com/a.md', root)).toThrow('不支持');
});
it('caps preview reads while downloads preserve every source byte', async () => {
  const contents = Buffer.alloc(600 * 1024, 'x');
  fs.writeFileSync(file, contents);
  expect(await handleDesktopBotFile(root, { action: 'read-text', path: file })).toMatchObject({ byteSize: contents.length, truncated: true, text: 'x'.repeat(512 * 1024) });
  const destination = path.join(root, '下载副本.md');
  saveDialog.mockResolvedValue({ canceled: false, filePath: destination });
  expect(await handleDesktopBotFile(root, { action: 'save', path: file })).toEqual({ saved: true, path: destination });
  expect(fs.readFileSync(destination).equals(contents)).toBe(true);
  expect(fs.readFileSync(file).equals(contents)).toBe(true);
});
it('keeps source intact on cancellation, selecting itself and save failures', async () => {
  saveDialog.mockResolvedValueOnce({ canceled: true });
  expect(await handleDesktopBotFile(root, { action: 'save', path: file })).toEqual({ canceled: true, saved: false });
  expect(rememberDir).not.toHaveBeenCalled();
  saveDialog.mockResolvedValueOnce({ canceled: false, filePath: file });
  expect(await handleDesktopBotFile(root, { action: 'save', path: pathToFileURL(file).href })).toEqual({ saved: true, path: file });
  saveDialog.mockResolvedValueOnce({ canceled: false, filePath: path.join(root, 'missing-directory', 'copy.md') });
  await expect(handleDesktopBotFile(root, { action: 'save', path: file })).rejects.toThrow();
  expect(fs.readFileSync(file, 'utf8')).toBe(text);
});
it('reads bounded image data URLs and rejects oversized ones', async () => {
  const image = path.join(root, 'image.png');
  const bytes = Buffer.from([137, 80, 78, 71, 0, 1, 2]);
  fs.writeFileSync(image, bytes);
  expect(await handleDesktopBotFile(root, { action: 'read-data-url', path: image })).toBe(`data:image/png;base64,${bytes.toString('base64')}`);
  fs.writeFileSync(image, Buffer.alloc(16 * 1024 * 1024 + 1));
  await expect(handleDesktopBotFile(root, { action: 'read-data-url', path: image })).rejects.toThrow('16 MB');
});
it('saves displayed data images natively and preserves bytes on cancellation', async () => {
  const bytes = Buffer.from([137, 80, 78, 71, 0, 1, 2]);
  const destination = path.join(root, '图片副本.png');
  const source = `data:image/png;base64,${bytes.toString('base64')}`;
  saveDialog.mockResolvedValueOnce({ canceled: false, filePath: destination });
  expect(await handleDesktopBotFile(root, { action: 'save-image', path: source })).toEqual({ saved: true, path: destination });
  expect(fs.readFileSync(destination)).toEqual(bytes);
  expect(saveDialog.mock.calls[0][0].defaultPath).toMatch(/image\.png$/);
  saveDialog.mockResolvedValueOnce({ canceled: true });
  expect(await handleDesktopBotFile(root, { action: 'save-image', path: source })).toEqual({ saved: false, canceled: true });
  expect(fs.readFileSync(destination)).toEqual(bytes);
  expect(nativeFetch).not.toHaveBeenCalled();
});
it('downloads remote images through native fetch and rejects failed or non-image responses', async () => {
  const bytes = Buffer.from('image-original-bytes');
  const destination = path.join(root, 'remote.webp');
  saveDialog.mockResolvedValue({ canceled: false, filePath: destination });
  nativeFetch.mockResolvedValueOnce(new Response(bytes, { headers: { 'Content-Type': 'image/webp' } }));
  await handleDesktopBotFile(root, { action: 'save-image', path: 'https://example.com/remote.webp' });
  expect(fs.readFileSync(destination)).toEqual(bytes);
  nativeFetch.mockResolvedValueOnce(new Response('expired', { status: 403 }));
  await expect(handleDesktopBotFile(root, { action: 'save-image', path: 'https://example.com/expired.png' })).rejects.toThrow('403');
  nativeFetch.mockResolvedValueOnce(new Response('<html>', { headers: { 'Content-Type': 'text/html' } }));
  await expect(handleDesktopBotFile(root, { action: 'save-image', path: 'https://example.com/not-an-image' })).rejects.toThrow('没有返回图片');
  await expect(handleDesktopBotFile(root, { action: 'save-image', path: 'data:text/html;base64,PGh0bWw+' })).rejects.toThrow('无效');
  expect(saveDialog).toHaveBeenCalledTimes(1);
});
it('opens existing local files and surfaces the native opener error', async () => {
  openPath.mockResolvedValueOnce('');
  expect(await handleDesktopBotFile(root, { action: 'open', path: pathToFileURL(file).href })).toEqual({ opened: true, path: file });
  openPath.mockResolvedValueOnce('No app can open this file');
  await expect(handleDesktopBotFile(root, { action: 'open', path: file })).rejects.toThrow('No app');
  await expect(handleDesktopBotFile(root, { action: 'open', path: path.join(root, 'missing.mp4') })).rejects.toThrow('ENOENT');
  expect(openPath).toHaveBeenCalledTimes(2);
});
it('reveals the exact existing local path for absolute, encoded and relative links', async () => {
  for (const raw of [file, pathToFileURL(file).href, 'delivery/深眸-四单元提示词.md']) {
    expect(await handleDesktopBotFile(root, { action: 'reveal', path: raw })).toBe(true);
    expect(showItemInFolder).toHaveBeenLastCalledWith(file);
  }
  expect(showItemInFolder).toHaveBeenCalledTimes(3);
  expect(openPath).not.toHaveBeenCalled();
  expect(fs.readFileSync(file, 'utf8')).toBe(text);
});
it('reports a moved or deleted file instead of silently invoking the native reveal', async () => {
  fs.unlinkSync(file);
  expect(await handleDesktopBotFile(root, { action: 'reveal', path: file })).toBe(false);
  expect(showItemInFolder).not.toHaveBeenCalled();
});
it('propagates native reveal errors to the BOT notification', async () => {
  showItemInFolder.mockImplementationOnce(() => { throw new Error('Native reveal failed'); });
  await expect(handleDesktopBotFile(root, { action: 'reveal', path: file })).rejects.toThrow('Native reveal failed');
});
