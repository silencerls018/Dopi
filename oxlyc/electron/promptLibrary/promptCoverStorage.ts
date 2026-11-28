import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getSettingsRoot } from '../runtimePaths';

export function promptCoverRoot(): string {
  return path.join(getSettingsRoot(), 'prompt-library-covers');
}

export function promptCoverPath(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'oxlyc-local:' || url.hostname !== 'prompt-cover') return null;
    const name = decodeURIComponent(url.pathname.slice(1));
    if (!/^[a-f0-9-]+\.(png|jpg|jpeg|webp|gif|avif|mp4|webm|mov|m4v)$/i.test(name)) return null;
    return path.join(promptCoverRoot(), name);
  } catch { return null; }
}

export async function savePromptCover(input: { fileName: string; bytes: ArrayBuffer; promptType: 'image' | 'video' }) {
  const extension = path.extname(String(input.fileName)).toLowerCase();
  const type = /\.(png|jpe?g|webp|gif|avif)$/.test(extension) ? 'image' : /\.(mp4|webm|mov|m4v)$/.test(extension) ? 'video' : null;
  if (!type || (type === 'video' && input.promptType !== 'video')) throw new Error('所选文件不符合提示词封面类型');
  if (!(input.bytes instanceof ArrayBuffer) || !input.bytes.byteLength || input.bytes.byteLength > 512 * 1024 * 1024) throw new Error('封面文件为空或超过 512 MB');
  await fs.promises.mkdir(promptCoverRoot(), { recursive: true });
  const name = `${crypto.randomUUID()}${extension}`;
  await fs.promises.writeFile(path.join(promptCoverRoot(), name), Buffer.from(input.bytes), { flag: 'wx' });
  return { url: `oxlyc-local://prompt-cover/${name}`, type };
}
