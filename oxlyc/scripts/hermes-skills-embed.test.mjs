import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { adaptHubPicker, skillsHubEmbedPlan } from './hermes-skills-embed.mjs';

const roots = [];
const bots = 'src/plugins/hermes-bots/skills-hub.tsx';
const picker = `function Picker() {
  const sectionRef = useRef<HTMLElement>(null)
  function receive(event) { if (event.origin !== HUB_ORIGIN) return; install(event.data) }
  return <iframe
    src={HUB_PICKER_URL}
    onLoad={loaded}
  />
}`;
function write(root, relative, content) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-skills-adapter-'));
  roots.push(root);
  write(root, bots, picker);
  return root;
}
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

it.each(['src/app/capabilities/skills/embedded-hub-picker.tsx', 'src/app/skills/embedded-hub-picker.tsx'])(
  'adapts the official legacy picker at %s and preserves the install handler', relative => {
    const root = fixture();
    write(root, relative, picker);
    const plan = skillsHubEmbedPlan(root);
    expect(plan.layout).toBe('iframe-picker');
    const edited = plan.edits.find(edit => edit.relative === relative).source;
    expect(edited).toContain('event.source !== frameRef.current?.contentWindow');
    expect(edited).toContain('install(event.data)');
    expect(edited).toContain('ref={frameRef}');
    expect(edited).toContain('onLoad={loaded}');
    expect(adaptHubPicker(edited, true)).toBe(edited);
    expect(fs.readFileSync(path.join(root, relative), 'utf8')).toBe(picker);
  });

it('uses the official native catalog without rewriting it and still adapts the BOT hub', () => {
  const root = fixture();
  const tab = "import { SkillCatalog } from '../catalog/skill-catalog'\nexport function SkillsTab() { return <SkillCatalog profile={profile} /> }";
  write(root, 'src/app/capabilities/skills/skills-tab.tsx', tab);
  write(root, 'src/app/capabilities/catalog/skill-catalog.tsx', 'export function SkillCatalog(props) { return <Catalog profile={props.profile} /> }');
  const plan = skillsHubEmbedPlan(root);
  expect(plan.layout).toBe('native-catalog');
  expect(plan.edits.map(edit => edit.relative)).toEqual([bots]);
  expect(plan.edits[0].source).toContain('<SkillHubFrame');
  expect(fs.readFileSync(path.join(root, 'src/app/capabilities/skills/skills-tab.tsx'), 'utf8')).toBe(tab);
});

it('fails closed for a missing legacy picker without an actual native catalog consumer', () => {
  const root = fixture();
  write(root, 'src/app/capabilities/catalog/skill-catalog.tsx', 'export function SkillCatalog() {}');
  expect(() => skillsHubEmbedPlan(root)).toThrow('Skills layout is unsupported');
  expect(fs.readFileSync(path.join(root, bots), 'utf8')).toBe(picker);
});

it('does not silently remove BOT discovery when its upstream entry disappears', () => {
  const root = fixture();
  fs.unlinkSync(path.join(root, bots));
  expect(() => skillsHubEmbedPlan(root)).toThrow('BOT Skills Hub entry changed');
});

it('accepts the shared native catalog only while both BOT dialogs retain a profile scope', () => {
  const root = fixture();
  fs.unlinkSync(path.join(root, bots));
  const create = 'src/plugins/hermes-bots/create-dialog.tsx';
  write(root, 'src/plugins/hermes-bots/profile-config.tsx',
    'const CapabilitiesView = sdk.CapabilitiesView; const view = <CapabilitiesView embedded fixedProfile={backendProfile} />');
  write(root, create, 'const view = <CapabilitiesView embedded fixedProfile={draft} />');
  write(root, 'src/app/capabilities/skills/skills-tab.tsx',
    "import { SkillCatalog } from '../catalog/skill-catalog'\nconst skills = <SkillCatalog />");
  write(root, 'src/app/capabilities/catalog/skill-catalog.tsx', 'export function SkillCatalog() {}');
  expect(skillsHubEmbedPlan(root)).toEqual({ layout: 'native-catalog', edits: [] });
  write(root, create, 'const view = <StagedCapabilities caps={caps} onToggle={toggleCap} />');
  expect(skillsHubEmbedPlan(root)).toEqual({ layout: 'native-catalog', edits: [] });
  write(root, create, 'const view = <CapabilitiesView embedded />');
  expect(() => skillsHubEmbedPlan(root)).toThrow('BOT Skills Hub entry changed');
});

it('rejects an incompatible frame contract even after a previous partial build', () => {
  const edited = adaptHubPicker(picker, true);
  expect(() => adaptHubPicker(edited.replace('src={HUB_PICKER_URL}', 'src={unverifiedUrl}'), true)).toThrow('contract changed');
  expect(() => adaptHubPicker(picker.replace('if (event.origin !== HUB_ORIGIN)', 'if (differentOriginCheck(event))'), true)).toThrow('source check');
});
