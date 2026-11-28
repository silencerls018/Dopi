import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { capabilitiesEntry, modelPickerEntry, modelPickerEmbedSource, canonicalGroupEmbedPlan, embeddedDesktopBootPlan, desktopSourceParser } from './hermes-desktop-build.mjs';
import { skillsHubEmbedPlan } from './hermes-skills-embed.mjs';

// This helper only adapts the candidate's source tree. The main process owns
// npm/Vite child lifetimes, timeouts and cancellation; no nested subprocesses.
const request = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const root = resolve(request.root || '');
const hermesRoot = resolve(root, request.repo || '');
const inside = relative(root, hermesRoot);
if (!inside || inside.startsWith('..') || isAbsolute(inside) || !/^[a-f0-9]{40}$/.test(request.sha || '')
  || !/^\d+\.\d+\.\d+$/.test(request.version || '')) throw Error('Invalid official desktop candidate');
const desktopRoot = resolve(hermesRoot, 'apps/desktop');
const sourceParser = desktopSourceParser(hermesRoot);
const overlayRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../hermes-embed');
function write(file, contents) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, contents, 'utf8'); }
const skills = skillsHubEmbedPlan(desktopRoot);
const entry = capabilitiesEntry(desktopRoot, sourceParser);
const pickerEntry = modelPickerEntry(desktopRoot, sourceParser);
const groupPlan = canonicalGroupEmbedPlan(desktopRoot, sourceParser);
const pickerFile = resolve(desktopRoot, 'src/components/model-picker.tsx');
write(pickerFile, modelPickerEmbedSource(readFileSync(pickerFile, 'utf8')));
write(resolve(desktopRoot, 'src/embed/capabilities-entry.ts'), entry);
write(resolve(desktopRoot, 'src/embed/upstream-model-picker.ts'), pickerEntry);
for (const file of ['bootstrap.ts', 'embed/parent-bridge.ts', 'embed/kanban-root.tsx', 'embed/bots-root.tsx', 'embed/bot-capability-gateway.ts', 'embed/bot-session-open.ts',
  'embed/native-chat.tsx', 'embed/provider-activity.tsx', 'embed/provider-activity-types.d.ts', 'embed/chat-snapshot.ts', 'embed/agent-reply.tsx',
  'embed/agent-reply-context.ts', 'embed/bot-model-controls.tsx', 'embed/bot-model-setup-notice.ts', 'embed/bot-defaults.tsx', 'embed/group-actions.tsx', 'embed/turn-failure-notice.ts',
  'embed/skill-hub-frame.tsx', 'embed/file-preview.tsx']) write(resolve(desktopRoot, 'src', file), readFileSync(resolve(overlayRoot, file), 'utf8'));
for (const edit of groupPlan.edits) write(edit.path, edit.source);
const editorFile = resolve(desktopRoot, 'src/plugins/hermes-bots/edit-profile-dialog.tsx');
let editor = readFileSync(editorFile, 'utf8');
if (!editor.includes("from '@/embed/bot-defaults'")) {
  if (editor.split('<DialogFooter>').length !== 2) throw Error('Official profile editor changed; current runtime retained');
  editor = "import { BundledBotDefaults } from '@/embed/bot-defaults'\n" + editor.replace('<DialogFooter>',
    '<DialogFooter>\n          <BundledBotDefaults profile={bot.name} disabled={busy} onBusy={setBusy} onRestored={onClose} />');
  write(editorFile, editor);
}
const threadFile = resolve(desktopRoot, 'src/components/assistant-ui/thread/index.tsx');
const originalSystem = "import { SystemMessage } from '@/components/assistant-ui/thread/system-message'";
const embeddedSystem = "import { EmbeddedSystemMessage as SystemMessage } from '@/embed/agent-reply'";
const thread = readFileSync(threadFile, 'utf8');
if (!thread.includes(embeddedSystem)) {
  if (thread.split(originalSystem).length !== 2) throw Error('Official reply adapter changed; current runtime retained');
  write(threadFile, thread.replace(originalSystem, embeddedSystem));
}
for (const { relative: file, source } of skills.edits) write(resolve(desktopRoot, file), source);
const indexFile = resolve(desktopRoot, 'index.html');
const nativeEntryFile = resolve(desktopRoot, 'src/entry.ts');
const boot = embeddedDesktopBootPlan(readFileSync(indexFile, 'utf8'), existsSync(nativeEntryFile) ? readFileSync(nativeEntryFile, 'utf8') : undefined);
if (boot.entry) write(nativeEntryFile, boot.entry);
let index = boot.index;
const scripts = [...index.matchAll(/<script>([\s\S]*?)<\/script>/g)];
if (scripts.length) {
  if (scripts.length !== 1 || !scripts[0][1].includes('hermes-boot-background')) throw Error('Official boot script changed; current runtime retained');
  write(resolve(desktopRoot, 'public/oxlyc-boot-theme.js'), scripts[0][1]);
  index = index.replace(scripts[0][0], '<script src="/oxlyc-boot-theme.js"></script>');
}
write(indexFile, index);
write(resolve(root, '.official-build/desktop-stamp.json'), JSON.stringify({ version: request.version, sha: request.sha, entry, skillsLayout: skills.layout }));
console.log('Prepared matching official Hermes embedded desktop source.');
