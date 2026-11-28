import { sourceText } from '../i18n/uiText'
import fs from 'node:fs';
import { validateCrewSubmission, type CrewSubmission } from './crewSubmissionGate';
import { validateVideoPromptUnit } from './videoPromptPackage';

try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8')) as Record<string, unknown>;
  if (input?.mode === 'validate_prompt_unit') {
    const issues = validateVideoPromptUnit({
      prompt: typeof input.prompt === 'string' ? input.prompt : '',
      schema: input.schema === 'final-video-prompts/v2' ? 'final-video-prompts/v2' : 'final-video-prompts/v3',
      durationSeconds: Number(input.durationSeconds) || 0,
      ...(input.targetDurationSeconds !== undefined ? { targetDurationSeconds: input.targetDurationSeconds as number } : {}),
      shotIds: Array.isArray(input.shotIds) ? input.shotIds.filter((id): id is string => typeof id === 'string') : [],
      audibleSpeakers: Array.isArray(input.audibleSpeakers)
        ? input.audibleSpeakers.filter((id): id is string => typeof id === 'string')
        : [],
      referenceAssets: Array.isArray(input.referenceAssets) && input.referenceAssets.length > 0 ? input.referenceAssets as never : undefined,
      taskId: typeof input.taskId === 'string' ? input.taskId : 'save-unit',
      structuredTiming: input.structuredTiming === true,
    });
    const blocking = issues.filter(i => i.severity !== 'warning' && i.code !== 'video_unit_context_leak' && i.code !== 'video_prompt_context_required');
    process.stdout.write(JSON.stringify({ ok: blocking.length === 0, issues: blocking }));
  } else {
    process.stdout.write(JSON.stringify(validateCrewSubmission(input as unknown as CrewSubmission)));
  }
} catch (error) {
  process.stdout.write(JSON.stringify({ ok: false, issues: [{ code: 'submission_system', category: 'system',
    path: 'submission', message: error instanceof Error ? error.message : sourceText('deliveryChecksUnavailable') }] }));
  process.exitCode = 1;
}
