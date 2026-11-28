import fs from 'node:fs';
import path from 'node:path';
import { nativeParameterMismatch, type NativeParameterValues } from '../ai/nativeMedia/parameters';
import { createHash } from 'node:crypto';

/** Native code mode records the call and returned pixels rather than image_generation_end.
 * Accept only one straight-line awaited native call with literal arguments; never eval model code. */
export function codexImageCodeArguments(code: string): Record<string, unknown> | null {
  const match = /^(?:\s*\/\/ @exec:[^\r\n]*\r?\n)?\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*await\s+tools\.image_gen__imagegen\(\s*(\{[\s\S]*\})\s*\)\s*;?\s*generatedImage\(\s*\1\s*\)\s*;?\s*$/.exec(code);
  if (!match) return null;
  try {
    // Quote bare property names while leaving JSON string literals (including prompt text) untouched.
    const json = match[2].replace(/("(?:\\.|[^"\\])*")|([A-Za-z_$][\w$]*)(?=\s*:)/g, (all, quoted, key) => quoted || JSON.stringify(key));
    const args = JSON.parse(json);
    return args && typeof args === 'object' && !Array.isArray(args) ? args : null;
  } catch { return null; }
}

/** Read only this job's native image-generation receipt. Never trust an assistant's prose. */
export function codexImageParameterReceipt(home: string, threadId: string, startedAt: number, expected: NativeParameterValues, imagePath: string): NativeParameterValues | null {
  if (!Object.keys(expected).length) return {};
  if (!/^[a-f0-9-]{36}$/i.test(threadId)) return null;
  const files = new Set<string>();
  // Session directories use the session start date. Include UTC/local midnight boundaries.
  for (const offset of [-86400000, 0, 86400000]) {
    const date = new Date(startedAt + offset), dir = path.join(home, 'sessions', String(date.getUTCFullYear()), String(date.getUTCMonth() + 1).padStart(2, '0'), String(date.getUTCDate()).padStart(2, '0'));
    try { for (const name of fs.readdirSync(dir)) if (name.endsWith(`${threadId}.jsonl`)) files.add(path.join(dir, name)); } catch { /* Session not yet flushed. */ }
  }
  for (const file of files) {
    try {
      if (fs.statSync(file).size > 64 * 1024 * 1024) continue;
      const calls = new Map<string, Record<string, unknown>>();
      let fileHash = '';
      for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
        let row; try { row = JSON.parse(line); } catch { continue; }
        const item = row.type === 'response_item' ? row.payload : null;
        if (item?.type === 'custom_tool_call' && ['exec', 'functions.exec'].includes(item.name) && typeof item.input === 'string') {
          const args = codexImageCodeArguments(item.input);
          if (args && !nativeParameterMismatch(expected, args)) calls.set(item.call_id, args);
        }
        if (item?.type === 'function_call' && /^(?:image_gen[._]|image_gen__)imagegen$/.test(item.name || '')) {
          try { const args = JSON.parse(item.arguments); if (!nativeParameterMismatch(expected, args)) calls.set(item.call_id, args); } catch { /* Incomplete args. */ }
        }
        if (['custom_tool_call_output', 'function_call_output'].includes(item?.type) && calls.has(item.call_id) && Array.isArray(item.output)) {
          for (const block of item.output) if (block.type === 'input_image' && typeof block.image_url === 'string') {
            const encoded = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(block.image_url);
            if (!encoded) continue;
            fileHash ||= createHash('sha256').update(fs.readFileSync(imagePath)).digest('hex');
            if (createHash('sha256').update(Buffer.from(encoded[1], 'base64')).digest('hex') === fileHash) return { ...expected };
          }
        }
        const event = row.type === 'event_msg' ? row.payload : null;
        if (event?.type !== 'image_generation_end' || event.success === false || event.failure) continue;
        const saved = event.saved_path || event.savedPath;
        if (!saved || path.resolve(saved) !== path.resolve(imagePath)) continue;
        if (!nativeParameterMismatch(expected, { transparent_background: event.transparent_background })) return { ...expected };
      }
    } catch { /* An incomplete receipt is not evidence of applied parameters. */ }
  }
  return null;
}
