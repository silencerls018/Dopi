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
  // Record the original digest above. Apply local maintenance fixes only to the pinned layout.
  const adapt = (before, after) => {
    if (text.split(before).length !== 2) throw new Error('Unexpected upstream layout in ' + name + ': ' + before);
    text = text.replace(before, () => after);
  };
  if (name === 'app') {
    adapt("    } catch {}",
      "    } catch { return 'Default'; }");
  }
  if (name === 'list-services') {
    adapt("  do {",
      "  for (;;) {");
    adapt("  } while (true);",
      "  }");
  }
  if (name === 'storage') {
    adapt("throw new Error(`cannot read Doubao profile metadata at ${localStatePath}: ${error.message}`);",
      "throw new Error(`cannot read Doubao profile metadata at ${localStatePath}: ${error.message}`, { cause: error });");
    adapt("  if (!title || title.length > 240 || /[\\u0001-\\u0008\\u000b\\u000c\\u000e-\\u001f]/u.test(title)) return null;",
      "  if (!title || title.length > 240) return null;\n  for (const char of title) {\n    if (char.charCodeAt(0) < 32 && !'\\t\\n\\r'.includes(char)) return null;\n  }");
    adapt("throw new Error(`cannot read Doubao session cache at ${directory}: ${error.message}`);",
      "throw new Error(`cannot read Doubao session cache at ${directory}: ${error.message}`, { cause: error });");
  }
  if (name === 'turns') {
    // Observers must not resume a request. Bound each stream read even during open-ended polling.
    adapt('let snapshot = options.snapshot, lastError, resumed = false;',
      'let snapshot = options.snapshot, lastError, resumed = options.observeOnly === true;');
    adapt('            timeoutMs: Math.max(1, deadline - Date.now()), waitForReply: true,', [
      '            // Bound this single stream read. Polling the same run continues if the read expires.',
      '            timeoutMs: Number.isFinite(deadline) ? Math.max(1, deadline - Date.now()) : 120000,',
      '            waitForReply: true,',
    ].join('\n'));
    adapt("the task was not cancelled. ' + lastError?.message);",
      "the task was not cancelled. ' + lastError?.message, { cause: lastError });");
  }
  if (name === 'cdp') {
    adapt('import { currentApp, resolveApp, isAppTarget, activeProfile }',
      'import { currentApp, resolveApp, isAppTarget }');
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
      ["    .replace('%ARGS%', JSON.stringify(args));", "    .replace('%ARGS%', () => JSON.stringify(args));"],
      ['    requestBody = args.resumeRequest || body;', [
        '    if (args.mediaAbility) {',
        '      body.chat_ability = args.mediaAbility;',
        '      body.option.action_bar_skill_id = args.mediaAbility.ability_type;',
        '      body.ext.action_bar_skill_id = String(args.mediaAbility.ability_type);',
        "      body.ext.answer_with_suggest = '0';",
        '    }',
        '    requestBody = args.resumeRequest || body;',
      ].join('\n')],
      ['// The create-conversation handshake', [
        '// Creation, model changes and follow-ups must agree. Only explicit work requests may opt out of chat.',
        'function conversationMode(mode) {',
        "  return mode === 'work' ? { id: '3', agent: 1, chat: false } : { id: '1', agent: 2, chat: true };",
        '}',
        '',
        '// The create-conversation handshake',
      ].join('\n')],
      ['  const context = options.taskContext;', "  const context = options.taskContext ?? (options.mode === 'work' ? undefined : { runtime: 'cloud' });"],
      ["    agent_mode: '1',", "    agent_mode: String(conversationMode(options.mode).agent),"],
      ['        agent_mode: 1,', '        agent_mode: args.mode.agent,'],
      // The upstream Desktop Auto sentinel (9) is for Work. Follow the cloud
      // chat builder: no forced model, reasoning level or local task at creation.
      ['  const createNew = !conversationId;', [
        '  const createNew = !conversationId;',
        '  if (conversationMode(mode).chat && model.key === AUTOMATIC_MODEL_PROTOCOL.key && model.ndt === AUTOMATIC_MODEL_PROTOCOL.ndt)',
        '    model = { ndt: 0 };',
      ].join('\n')],
      ["          ? { model_item_key: args.model.key, reasoning_effort: args.reasoningEffort || '5', mode_id: '3',", [
        '          ? args.mode.chat',
        '            ? { mode_id: args.mode.id, ...(args.model.key ? { model_item_key: args.model.key } : {}),',
        '                ...(args.reasoningEffort ? { reasoning_effort: args.reasoningEffort } : {}) }',
        "            : { model_item_key: args.model.key, reasoning_effort: args.reasoningEffort || '5', mode_id: args.mode.id,",
      ].join('\n')],
      ["mode_id: '3', agent_mode: '1', conversation_mode:", 'mode_id: args.mode.id, agent_mode: String(args.mode.agent), conversation_mode:'],
      ['          : (args.model.provider || args.reasoningEffort)', [
        '          : args.mode.chat && !args.model.key',
        '            ? { mode_id: args.mode.id, agent_mode: String(args.mode.agent) }',
        '            : (args.model.provider || args.reasoningEffort)',
      ].join('\n')],
      ["          mode_id: '3',", '          mode_id: args.mode.id,'],
      ['switchConversationModel(client, conversationId, modelKey, reasoningEffort) {', "switchConversationModel(client, conversationId, modelKey, reasoningEffort, mode = 'chat') {"],
      ['    modelKey,\n    reasoningEffort:', '    modelKey,\n    mode: conversationMode(mode),\n    reasoningEffort:'],
      ['taskContext, attachmentBlocks, goalId }) {', "taskContext, attachmentBlocks, goalId, mode = 'chat' }) {"],
      ['    receiptBinding, resumeRequest, runId,', "    receiptBinding, resumeRequest, runId, mode: conversationMode(mode),\n    mediaAbility: mode !== 'work' && !resumeRequest && taskContext?.runtime === 'cloud' ? taskContext.mediaAbility : undefined,"],
      ['{ taskContext, goalId, existingConversation:', '{ taskContext, goalId, mode, existingConversation:'],
      ['debug, withExt, onReceipt, resumeRequest,', 'debug, withExt, onReceipt, onDispatch, resumeRequest,'],
      ['  try { result = await evaluateWithWatchdog(client, expression, Math.max(10_000, timeoutMs || 120_000) + 30_000); }',
        '  try {\n    // The canvas host records an uncertain submission before handing the fetch\n    // expression to CDP. A lost ACK must never make a dispatched turn retryable.\n    // Existing callers omit this hook and retain their original behavior.\n    onDispatch?.({ conversationId: conversationId || undefined, localMessageId });\n    result = await evaluateWithWatchdog(client, expression, Math.max(10_000, timeoutMs || 120_000) + 30_000);\n  }'],
    ];
    for (const [before, after] of replacements) adapt(before, after);
  }
  fs.writeFileSync(path.join(root,'upstream',`${name}.mjs`),text);
}
fs.copyFileSync(path.join(checkout,'LICENSE'),path.join(root,'LICENSE.doubao-cli'));
fs.writeFileSync(path.join(root,'upstream.json'),JSON.stringify(manifest,null,2)+'\n');
console.log('Vendored pinned Doubao desktop protocol subset.');
if (temporary && path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith('oxlyc-doubao-vendor-')) fs.rmSync(temporary, {recursive:true,force:true});
