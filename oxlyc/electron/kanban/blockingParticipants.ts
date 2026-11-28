import { sourceText } from '../i18n/uiText'
import type { CrewBriefContract, CrewContractIssue } from './crewContractTypes';

// Voice-source labels, not arbitrary character-name substring matches.
const NARRATION = /^(旁白|画外旁白|画外音|解说|解说员|narrator|narration|voice[ -]?over|v\.?o\.?)(?:\s*[（(](?:o\.?v\.?|v\.?o\.?|画外音)[）)])?$/i;

export const isNarrationVoice = (name: string): boolean => NARRATION.test(name.trim());

/** Voices still participate in dialogue validation, but need no invented body.
 * A named character off camera is NOT automatically an audio-only source. */
export function blockingParticipants(brief: CrewBriefContract, issues: CrewContractIssue[], taskId: string): string[] {
  const declared = brief.audio_only_speakers ?? [];
  if (!Array.isArray(declared) || declared.some(name => typeof name !== 'string' || !name.trim())) {
    issues.push({ code: 'actor_blocking', path: 'brief.audio_only_speakers', taskId,
      message: sourceText('audioOnlySourcesMustBeAnArrayOf') });
  }
  const audioOnly = new Set(Array.isArray(declared) ? declared.filter(name => typeof name === 'string').map(name => name.trim()) : []);
  const physical = new Set([...brief.performance_blocks.filter(block => block.kind !== 'dialogue').flatMap(block => block.participants),
    ...brief.coverage_plan.flatMap(coverage => coverage.visual_subjects)]);
  for (const name of audioOnly) if (physical.has(name)) {
    issues.push({ code: 'actor_blocking', path: 'brief.audio_only_speakers', taskId,
      message: sourceText('isListedAsBothAudioOnlyAndPhysically', { value1: name }) });
  }
  const candidates = new Set([...brief.performance_blocks.flatMap(block => block.participants),
    ...(brief.acting_direction?.characters.map(actor => actor.name) ?? []),
    ...brief.cut_plan.map(cut => cut.audible_speaker || '')].filter(Boolean));
  return [...candidates].filter(name => physical.has(name) || (!audioOnly.has(name) && !isNarrationVoice(name)));
}
