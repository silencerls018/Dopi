import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Only iframe-based official pickers need the loopback frame adapter. The
// newer native catalog already uses the normal profile-scoped API bridge.
export function skillsHubEmbedPlan(desktopRoot) {
  const read = relative => readFileSync(resolve(desktopRoot, relative), 'utf8').replace(/\r\n/g, '\n');
  const exists = relative => existsSync(resolve(desktopRoot, relative));
  const bots = 'src/plugins/hermes-bots/skills-hub.tsx';
  const hasBotFrame = exists(bots);
  const edits = hasBotFrame ? [{ relative: bots, source: adaptHubPicker(read(bots), false) }] : [];
  if (!hasBotFrame) {
    // 0.23.3 embeds the same scoped capabilities view in both BOT dialogs.
    const config = 'src/plugins/hermes-bots/profile-config.tsx';
    const create = 'src/plugins/hermes-bots/create-dialog.tsx';
    const dialog = exists(create) ? read(create) : '';
    // 1.0 stages choices locally until the new profile is created.
    const staged = /<StagedCapabilities\b[^>]*\bcaps=\{caps\}[^>]*\bonToggle=\{toggleCap\}/.test(dialog);
    if (!exists(config)
      || !read(config).includes('sdk.CapabilitiesView')
      || !/<CapabilitiesView\s+embedded\s+fixedProfile=\{backendProfile\}/.test(read(config))
      || !(staged || /<CapabilitiesView\s+embedded\s+fixedProfile=\{draft\}/.test(dialog))) {
      throw new Error('Hermes BOT Skills Hub entry changed; update the Dopi embed adapter.');
    }
  }
  const legacy = ['src/app/capabilities/skills/embedded-hub-picker.tsx', 'src/app/skills/embedded-hub-picker.tsx'].filter(exists);
  if (hasBotFrame && legacy.length) {
    for (const relative of legacy) edits.push({ relative, source: adaptHubPicker(read(relative), true) });
    return { layout: 'iframe-picker', edits };
  }
  const tab = 'src/app/capabilities/skills/skills-tab.tsx';
  const catalog = 'src/app/capabilities/catalog/skill-catalog.tsx';
  if (exists(tab) && exists(catalog)
    && /import\s*\{\s*SkillCatalog\s*\}\s*from\s*['"]\.\.\/catalog\/skill-catalog['"]/.test(read(tab))
    && /<SkillCatalog\b/.test(read(tab))
    && /export function SkillCatalog\b/.test(read(catalog))) {
    return { layout: 'native-catalog', edits };
  }
  throw new Error('Hermes Skills layout is unsupported: expected the official iframe picker or native SkillCatalog. Update the Dopi embed adapter; the current runtime and UI are retained.');
}

export function adaptHubPicker(source, needsSourceGuard) {
  let result = source.replace(/\r\n/g, '\n');
  const imported = result.includes("from '@/embed/skill-hub-frame'");
  const tag = imported ? 'SkillHubFrame' : 'iframe';
  if ((result.match(new RegExp('<' + tag + '\\b', 'g')) || []).length !== 1
    || !/src=\{(?:HUB_PICKER_URL|hubPickerUrl)\}/.test(result)) {
    throw new Error('Hermes Skills Hub picker contract changed; update the Dopi frame adapter before building.');
  }
  if (!imported) result = "import { SkillHubFrame } from '@/embed/skill-hub-frame'\n" + result.replace('<iframe', '<SkillHubFrame');
  if (needsSourceGuard && !result.includes('event.source !== frameRef.current?.contentWindow')) {
    const changes = [
      ['  const sectionRef = useRef<HTMLElement>(null)', '  const sectionRef = useRef<HTMLElement>(null)\n  const frameRef = useRef<HTMLIFrameElement>(null)'],
      ['if (event.origin !== HUB_ORIGIN)', 'if (event.origin !== HUB_ORIGIN || event.source !== frameRef.current?.contentWindow)'],
      ['<SkillHubFrame\n', '<SkillHubFrame\n              ref={frameRef}\n'],
    ];
    for (const [before, after] of changes) {
      if (result.split(before).length !== 2) throw new Error('Hermes Skills picker message handler changed; review its source check before building.');
      result = result.replace(before, after);
    }
  }
  return result;
}
