import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  crewAcceptanceEnabled,
  crewAcceptanceSettingsPath,
  getCrewAcceptanceState,
  readCrewAcceptanceSettings,
  writeCrewAcceptanceSettings,
} from './crewAcceptance';
import { graph } from './crewContractTestFixtures';
import { validateCrewSubmission } from './crewSubmissionGate';
import { finalPromptArtifacts, parseFinalPromptResult } from './promptExport';


afterEach(() => vi.unstubAllEnvs());
describe('temporary acceptance switch', () => {
  it('reads the shared switch for both root and role profiles and supports restoring it', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-acceptance-'));
    try {
      const env = { HERMES_HOME: root };
      expect(crewAcceptanceEnabled(env)).toBe(true);
      fs.writeFileSync(path.join(root, 'crew-acceptance.json'), '{"enabled":false}');
      expect(crewAcceptanceEnabled(env)).toBe(false);
      expect(crewAcceptanceEnabled({ HERMES_HOME: path.join(root, 'profiles', 'film-director') })).toBe(false);
      fs.writeFileSync(path.join(root, 'crew-acceptance.json'), '{"enabled":true}');
      expect(crewAcceptanceEnabled(env)).toBe(true);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
  it('skips rejected content without altering the prompt and restores strict submission', () => {
    const input = graph();
    for (const task of input.tasks) task.parents = input.links.filter(link => link.child_id === task.id).map(link => link.parent_id!);
    const task = input.tasks.find(task => task.id === 't_final')!;
    task.body += '\ngeneration_policy: performance-first/v1';
    const invalid = JSON.parse(task.result!); invalid.variants['30s'][0].prompt = '待补充'; task.result = JSON.stringify(invalid);
    const proposal = { taskId: task.id, tasks: input.tasks, result: JSON.parse(task.result!),
      metadata: structuredClone(task.runs!.at(-1)!.metadata) as Record<string, unknown>, workerSessionId: 'test-worker' };
    vi.stubEnv('OXLYC_CREW_ACCEPTANCE_ENABLED', '1');
    expect(validateCrewSubmission(structuredClone(proposal)).ok).toBe(false);
    vi.stubEnv('OXLYC_CREW_ACCEPTANCE_ENABLED', '0');
    const checked = validateCrewSubmission(structuredClone(proposal));
    expect(checked.ok).toBe(true);
    if (checked.ok) expect(checked.metadata.acceptance_disabled).toBe(true);
    expect(validateCrewSubmission({ ...proposal, workerSessionId: '' }).ok).toBe(false);
  });
  it('rechecks the same historical result using the current scoped acceptance switch', () => {
    const result = JSON.stringify({ schema: 'final-prompt/v1', script_title: '原文', first_actor: '他', prompt: '不改写正文', notes: '非正文附注' });
    expect(parseFinalPromptResult(result, { OXLYC_CREW_ACCEPTANCE_ENABLED: '1' })).toBeNull();
    const parsed = parseFinalPromptResult(result, { OXLYC_CREW_ACCEPTANCE_ENABLED: '0' });
    expect(parsed).not.toBeNull();
    expect(finalPromptArtifacts(parsed!)[0].content).toContain('不改写正文');
  });
  it('exports content without editorial checks but still requires readable nonempty units', () => {
    vi.stubEnv('OXLYC_CREW_ACCEPTANCE_ENABLED', '0');
    const unit = { unit_id: 'u1', shot_ids: ['unknown'], duration_seconds: 19, prompt: '原样保留的正文。' };
    const result = { schema: 'final-video-prompts/v3', script_title: '测试', first_actor: '他',
      variants: { '30s': [unit] } };
    const parsed = parseFinalPromptResult(JSON.stringify(result));
    expect(parsed).not.toBeNull();
    expect(finalPromptArtifacts(parsed!)[0].content).toContain(unit.prompt);
    expect(parseFinalPromptResult(JSON.stringify({ ...result, variants: { '30s': [] } }))).toBeNull();
    vi.stubEnv('OXLYC_CREW_ACCEPTANCE_ENABLED', '1');
    expect(parseFinalPromptResult(JSON.stringify(result))).toBeNull();
  });
});


describe('crew acceptance settings read/write', () => {
  it('atomically writes Hermes shared-root crew-acceptance.json and reports env override', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-acceptance-settings-'));
    try {
      const env = { HERMES_HOME: root };
      expect(readCrewAcceptanceSettings(env)).toEqual({ enabled: true });
      expect(crewAcceptanceSettingsPath(env)).toBe(path.join(root, 'crew-acceptance.json'));
      expect(writeCrewAcceptanceSettings({ enabled: false }, env)).toEqual({ enabled: false });
      expect(JSON.parse(fs.readFileSync(path.join(root, 'crew-acceptance.json'), 'utf8'))).toEqual({ enabled: false });
      expect(getCrewAcceptanceState(env)).toEqual({ enabled: false, effectiveEnabled: false, envOverride: null });
      expect(getCrewAcceptanceState({ ...env, OXLYC_CREW_ACCEPTANCE_ENABLED: '1' })).toEqual({
        enabled: false,
        effectiveEnabled: true,
        envOverride: true,
      });
      expect(crewAcceptanceEnabled({ ...env, OXLYC_CREW_ACCEPTANCE_ENABLED: '1' })).toBe(true);
      expect(writeCrewAcceptanceSettings({ enabled: true }, env)).toEqual({ enabled: true });
      expect(crewAcceptanceEnabled(env)).toBe(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
