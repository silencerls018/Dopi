import { sourceText } from '../i18n/uiText'
import { VIDEO_PROMPT_SECTION_HEADINGS as HEADINGS } from './videoPromptHeadings';
import type { CrewContractIssue } from './crewContractTypes';

const key = (line: string) => line.normalize('NFKC').trim().replace(/^#{1,6}\s*/, '')
  .replace(/^\d+[.、)．]\s*/, '').replace(/^[【[(](.*)[】\])]$/, '$1').replace(/\s+/g, '').toUpperCase();
const aliases = new Map(HEADINGS.flatMap((heading, index) => [heading, ...heading.split(' / ')].map(alias => [key(alias), index] as const)));

/** New completion only, not a reason to hide historical files on read. These
 * are observable missing instructions, not subjective quality scores. */
export function validateDeliveryPromptContent(prompt: string, issues: CrewContractIssue[], taskId: string, path: string): void {
  for (const index of [0, 3, 6, 7]) {
    const heading = HEADINGS[index];
    const start = prompt.indexOf(`${heading}\n`);
    const next = start < 0 ? -1 : prompt.indexOf(`\n\n${HEADINGS[index + 1]}\n`, start);
    const text = start < 0 ? '' : prompt.slice(start + heading.length + 1, next < 0 ? undefined : next).trim();
    if (!text || /^(?:无|略|同上|待填写|待补充|TODO|TBD)[。.!！]?$/iu.test(text)) {
      issues.push({ code: 'video_prompt_missing_content', taskId, path: `${path}.${heading.split(' / ')[1]}`,
        message: sourceText('lacksActualContentCompleteOnlyThisUnitS', { value1: heading.split(' / ')[0] }) });
    }
  }
}

/** Layout only. World-space blocking is internal continuity data, not a camera
 * projection: it cannot tell us who is visible or where they sit in the frame.
 * Never append it to the authored prompt or infer screen directions from it.
 * Existing prose (including historical exports) stays intact. */
export function formatDeliveryPrompt(input: string, speakers: string[], issues: CrewContractIssue[], taskId: string,
  path: string): string {
  const sections = HEADINGS.map(() => [] as string[]);
  let current = 0;
  for (const line of input.replace(/\r\n/g, '\n').trim().split('\n')) {
    const index = aliases.get(key(line));
    if (index !== undefined) current = index;
    else sections[current].push(line);
  }
  const content = sections.map(lines => lines.join('\n').trim());
  // A merged unit may repeat an identical reference declaration. Collapse only
  // the exact same line in ACTIVE REFERENCES; different anchors for the same tag
  // are a creative conflict, and dialogue/action repetitions may be intentional.
  const seenReferences = new Set<string>();
  content[1] = content[1].split('\n').filter(line => {
    const normalized = line.trim();
    if (!/^@[^\s：:]+\s*[：:]\s*\S/u.test(normalized)) return true;
    if (seenReferences.has(normalized)) return false;
    seenReferences.add(normalized);
    return true;
  }).join('\n');
  // This exact sentence is bookkeeping, not a visible/audible instruction.
  for (let i = 0; i < content.length; i++) content[i] = content[i]
    .replace(/(?:它|本段首帧)?与上一生成段的末帧是同一个边界瞬间[。；;]?/g, '').trim();
  const audio = content[11];
  for (const speaker of speakers) {
    if (!new RegExp(`${speaker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}音色参考\\s*[：:]\\s*@${speaker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|[，。；;]|$)`, 'u').test(audio)) {
      content[11] += `${content[11] ? '\n' : ''}${speaker}音色参考：@${speaker}`;
    }
  }
  content.forEach((text, index) => {
    if (!text) issues.push({ code: 'video_section_unspecified', severity: 'warning', autoRework: false, taskId,
      path: `${path}.${HEADINGS[index].split(' / ')[1]}`, message: sourceText('wasNotProvidedTheHeadingIsPreservedNo', { value1: HEADINGS[index].split(' / ')[0] }) });
  });
  return HEADINGS.map((heading, index) => `${heading}\n${content[index]}`).join('\n\n').trim();
}
