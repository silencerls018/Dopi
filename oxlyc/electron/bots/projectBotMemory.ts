import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isSeq, parseDocument } from 'yaml';

/** Only native Hermes configuration. The profile still owns its memories and state.db. */
export function nativeBotMemoryConfig(text: string): string {
  const doc = parseDocument(text);
  if (doc.errors.length) throw new Error('BOT 记忆配置无法解析，原配置已保留');
  let changed = false;
  for (const key of ['memory_enabled', 'user_profile_enabled']) {
    if (doc.getIn(['memory', key]) !== true) {
      doc.setIn(['memory', key], true);
      changed = true;
    }
  }
  // An absent platform list means Hermes' full default. Do not replace it with
  // a two-tool allowlist. Desktop uses cli; the native HTTP surface uses api_server.
  for (const platform of ['cli', 'api_server']) {
    const key = ['platform_toolsets', platform];
    const node = doc.getIn(key);
    if (node === undefined) continue;
    if (!isSeq(node) || !node.toJSON().every((item: unknown) => typeof item === 'string')) {
      throw new Error(`BOT ${platform} 工具配置无法解析，原配置已保留`);
    }
    const tools = node.toJSON() as string[];
    for (const tool of ['memory', 'session_search']) if (!tools.includes(tool)) {
      node.add(tool);
      changed = true;
    }
  }
  const disabled = doc.getIn(['agent', 'disabled_toolsets']);
  if (disabled !== undefined) {
    if (!isSeq(disabled) || !disabled.toJSON().every((item: unknown) => typeof item === 'string')) {
      throw new Error('BOT 禁用工具配置无法解析，原配置已保留');
    }
    const items = disabled.toJSON() as string[];
    const kept = items.filter(item => item !== 'memory' && item !== 'session_search');
    if (kept.length !== items.length) { doc.setIn(['agent', 'disabled_toolsets'], kept); changed = true; }
  }
  return changed ? doc.toString({ lineWidth: 0 }) : text;
}

export function ensureProjectBotMemory(home: string): void {
  const file = path.join(home, 'config.yaml');
  if (!fs.existsSync(file)) return;
  const before = fs.readFileSync(file, 'utf8');
  const after = nativeBotMemoryConfig(before);
  if (after === before) return;
  const backup = path.join(home, 'backups', 'native-memory-v1', `${createHash('sha256').update(before).digest('hex')}.yaml`);
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  if (!fs.existsSync(backup)) fs.writeFileSync(backup, before, { flag: 'wx' });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try { fs.writeFileSync(temporary, after); fs.renameSync(temporary, file); }
  finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}
