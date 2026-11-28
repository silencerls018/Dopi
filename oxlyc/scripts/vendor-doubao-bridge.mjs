// Reproduce the pinned, MIT-licensed desktop protocol subset; no install hooks.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const commit = '98c0411cabe28d19b36127c94cfab6e92c6ba54a';
const version = '0.23.2';
const integrity = 'sha512-Fk1L41buBCml8PUTAa7ZG2UYl6uS1yxaAXOhKsouzE9bf0QFfE8H8gI4UMzB4us8/FdVCjmTgiYwkdB9yAgTyg==';
const source = path.resolve(process.argv[2] || '.artifacts/doubao-validation/upstream');
let checkout = source, temporary;
if (source.endsWith('.tgz')) {
  const actual = 'sha512-' + createHash('sha512').update(fs.readFileSync(source)).digest('base64');
  if (actual !== integrity) throw new Error('Unexpected doubao-cli archive integrity');
  temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-doubao-vendor-'));
  execFileSync('tar', ['-xf', source, '-C', temporary]);
  checkout = path.join(temporary, 'package');
} else if (execFileSync('git', ['rev-parse', 'HEAD'], {cwd:checkout, encoding:'utf8'}).trim() !== commit) {
  throw new Error('Unexpected doubao-cli revision');
}
if (JSON.parse(fs.readFileSync(path.join(checkout, 'package.json'), 'utf8')).version !== version) throw new Error('Unexpected doubao-cli version');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../resources/doubao-bridge');
fs.mkdirSync(path.join(root, 'upstream'), {recursive:true});
const manifest = {repository:'https://github.com/Fullstop000/doubao-cli', version, commit, integrity, files:{}};
for (const name of ['app','app-modules','cdp','config','models','sessions','session-runtime','session-metadata','desktop-list-client','list-services','storage','protocol','permissions','turns']) {
  let text=fs.readFileSync(path.join(checkout,'src',`${name}.mjs`),'utf8');
  text=text.replace(/\r\n/g,'\n');
  manifest.files[`${name}.mjs`]=createHash('sha256').update(text).digest('hex');
  if(name==='cdp') {
    // The adapter owns transport only. Never install a skin or decorate the user's app.
    text=text.replace("import { startConnectionBadge } from './connection-badge.mjs';\n",'')
      .replace("import { applyDesktopSkin } from './skin/index.mjs';\n",'');
    const begin=text.indexOf('  let stopBadge;');
    const end=text.indexOf('\nexport async function withBackgroundClient',begin);
    if(begin<0||end<0) throw new Error('Unknown upstream transport layout');
    text=text.slice(0,begin)+'  try { return await callback(client, target); } finally { client.close(); }\n}\n'+text.slice(end);
  }
  if(name==='protocol') {
    // Use the native chat mode from this revision's headless-completion.mjs
    // while retaining renderer authentication/stream handling. Work mode may
    // execute native tools even when the prompt asks for a JSON proposal only.
    const replacements = [
      ["    agent_mode: '1',", "    agent_mode: options.mode === 'chat' ? '2' : '1',"],
      ['        agent_mode: 1,', "        agent_mode: args.mode === 'chat' ? 2 : 1,"],
      ["reasoning_effort: args.reasoningEffort || '5', mode_id: '3',", "reasoning_effort: args.reasoningEffort || '5', mode_id: args.mode === 'chat' ? '1' : '3',"],
      ["mode_id: '3', agent_mode: '1', conversation_mode:", "mode_id: args.mode === 'chat' ? '1' : '3', agent_mode: args.mode === 'chat' ? '2' : '1', conversation_mode:"],
      ['taskContext, attachmentBlocks, goalId }) {', "taskContext, attachmentBlocks, goalId, mode = 'work' }) {"],
      ['    receiptBinding, resumeRequest, runId,', '    receiptBinding, resumeRequest, runId, mode,'],
      ['{ taskContext, goalId, existingConversation:', '{ taskContext, goalId, mode, existingConversation:'],
      ['debug, withExt, onReceipt, resumeRequest,', 'debug, withExt, onReceipt, onDispatch, resumeRequest,'],
      ['  try { result = await evaluateWithWatchdog(client, expression, Math.max(10_000, timeoutMs || 120_000) + 30_000); }',
        '  try {\n    // The canvas host records an uncertain submission before handing the fetch\n    // expression to CDP. A lost ACK must never make a dispatched turn retryable.\n    // Existing callers omit this hook and retain their original behavior.\n    onDispatch?.({ conversationId: conversationId || undefined, localMessageId });\n    result = await evaluateWithWatchdog(client, expression, Math.max(10_000, timeoutMs || 120_000) + 30_000);\n  }'],
    ];
    for (const [before, after] of replacements) {
      if (text.split(before).length !== 2) throw new Error('Unknown upstream chat-mode layout: ' + before);
      text = text.replace(before, after);
    }
  }
  fs.writeFileSync(path.join(root,'upstream',`${name}.mjs`),text);
}
fs.copyFileSync(path.join(checkout,'LICENSE'),path.join(root,'LICENSE.doubao-cli'));
fs.writeFileSync(path.join(root,'upstream.json'),JSON.stringify(manifest,null,2)+'\n');
console.log('Vendored pinned Doubao desktop protocol subset.');
if (temporary && path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith('oxlyc-doubao-vendor-')) fs.rmSync(temporary, {recursive:true,force:true});
