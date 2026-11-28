import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** agy returns a native image-generator child log URI instead of forwarding its
 * tool events. Read only that session's structured media receipts, not prose. */
export function antigravityImageEvidence(children: Array<{ conversation_id?: string; log_uri?: string }>): { files: string[]; inputs: Record<string, unknown>[] } {
  const files: string[] = [];
  const inputs: Record<string, unknown>[] = [];
  for (const child of children) {
    if (!/^[a-f0-9-]{36}$/i.test(child.conversation_id || '') || !child.log_uri) continue;
    try {
      const expected = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain', child.conversation_id!, '.system_generated', 'logs', 'transcript.jsonl');
      if (path.resolve(fileURLToPath(child.log_uri)) !== path.resolve(expected) || fs.statSync(expected).size > 8 * 1024 * 1024) continue;
      let generated = false;
      for (const line of fs.readFileSync(expected, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        const receipt = JSON.parse(line);
        for (const call of receipt.tool_calls || []) if (call.name === 'generate_image') {
          generated = true;
          // Native transcript args contain individually JSON-encoded scalar values.
          inputs.push(Object.fromEntries(Object.entries(call.args || {}).map(([key, value]) => {
            try { return [key, typeof value === 'string' ? JSON.parse(value) : value]; } catch { return [key, value]; }
          })));
        }
        if (generated && receipt.type === 'GENERIC' && receipt.status === 'DONE' && Array.isArray(receipt.media)) {
          for (const media of receipt.media) if (/^image\//.test(media.mime_type) && typeof media.uri === 'string' && media.uri.startsWith('file:')) files.push(fileURLToPath(media.uri));
        }
      }
    } catch { /* Missing/incomplete native receipt is not proof of generation. */ }
  }
  return { files, inputs };
}
export function antigravityImageReceipts(children: Array<{ conversation_id?: string; log_uri?: string }>): string[] {
  return antigravityImageEvidence(children).files;
}
