import { describe, expect, it } from 'vitest';
import { planVideoUnitPartitions, validateUnitPerformanceCoverage } from './videoUnitPlanning';
import { parseFinalVideoPromptPackage, type VideoPromptPackageIssue } from './videoPromptPackage';
import { normalizeCrewDelivery } from './crewDeliveryNormalization';
import { plannedVideoFixture } from './videoUnitPlanningFixtures';
import { videoTemplatePrompt } from './videoPromptTemplateFixtures';
import { parseFinalPromptResult, finalPromptArtifacts } from './promptExport';

function fixture(durations = [8, 7, 10, 6], groups = [[0, 1, 2], [3]]) {
  const shots = plannedVideoFixture(durations, groups, groups).shots;
  return { schema: 'final-video-prompts/v3', script_title: '暗巷', first_actor: '', shots,
    variants: { '30s': groups.map((indices, i) => {
      const selected = indices.map(index => shots[index]);
      return { unit_id: 'unit-' + i, shot_ids: selected.map(shot => shot.shot_id),
        duration_seconds: selected.reduce((sum, shot) => sum + shot.duration_seconds, 0),
        audible_speakers: [...new Set(selected.map(shot => shot.audible_speaker).filter(Boolean))],
        prompt: videoTemplatePrompt(selected.map(shot => shot.duration_seconds)) };
    }) } };
}
const parse = (value: unknown) => {
  const issues: VideoPromptPackageIssue[] = [];
  const result = parseFinalVideoPromptPackage(JSON.stringify(value), issues, 'test-final');
  return { result, codes: issues.map(i => i.code), errors: issues.filter(i => i.severity !== 'warning'), issues };
};

describe('current independently authored units', () => {
  it.each(['灯光在0–20秒保持稳定。', '18秒硬切后机位保持固定。', 'LIGHTING 0s–20s hold.', '灯光00:00–00:20保持稳定。'])('identifies leaked timing: %s', text => {
    const value = fixture([7], [[0]]); value.variants['30s'][0].prompt += '\n' + text;
    expect(parse(value).codes).toContain('video_unit_section_timing_not_local');
  });
  it('distinguishes quotes and physical measurements from local event timings', () => {
    const value = fixture([7], [[0]]), unit = value.variants['30s'][0];
    unit.prompt += '\n人物说：“给我20秒时间。” 色温5400–5600K，偏暖200–400K；光比1.2:1–1.5:1；机位75–85°，距离2.4–1.8m；快门1/50–1/100秒。';
    expect(parse(value).result).not.toBeNull(); expect(parse(value).errors).toEqual([]);
    unit.prompt += '\n灯光12–16秒保持稳定。';
    const issue = parse(value).issues.find(i => i.code === 'video_unit_section_timing_not_local');
    expect(issue?.message).toContain('12–16秒'); expect(issue?.message).not.toContain('5600');
  });
  it.each([[[0, 1, 2], [3]], [[0, 1], [2, 3]], [[0], [1], [2], [3]], [[0, 1, 2, 3]]])('preserves authored grouping and actual duration: %j', (...groups) => {
    const value = fixture([8, 7, 10, 6], groups), checked = parse(value);
    expect(checked.errors).toEqual([]);
    expect(checked.result?.variants['30s']).toEqual(value.variants['30s']);
    expect(checked.result?.shots).toEqual(value.shots);
    expect(checked.codes).toContain('video_unit_target_duration');
  });
  it('does not pad short complete input or cut a one-second tail', () => {
    for (const value of [fixture([2], [[0]]), fixture([10, 10, 9, 1], [[0, 1, 2], [3]])]) {
      expect(parse(value).errors).toEqual([]);
      expect(parse(value).result?.variants['30s']).toEqual(value.variants['30s']);
    }
  });
  it.each(['omitted', 'reordered'])('rejects %s source shots', change => {
    const value = fixture();
    if (change === 'omitted') value.variants['30s'].pop(); else value.variants['30s'].reverse();
    expect(parse(value).codes).toContain('video_unit_grouping'); expect(parse(value).result).toBeNull();
  });
  it('rejects an actual duration mismatch without silently correcting it', () => {
    const value = fixture(); value.variants['30s'][0].duration_seconds = 24;
    expect(parse(value).codes).toContain('video_unit_duration');
    expect(value.variants['30s'][0].duration_seconds).toBe(24);
  });
  it.each(['10s–15s（5秒）', '0s–25s（25秒）', '8s–15s（8秒）'])('rejects gaps, overlap or mismatched shot duration: %s', replacement => {
    const value = fixture(); value.variants['30s'][0].prompt = value.variants['30s'][0].prompt.replace('8s–15s（7秒）', replacement);
    expect(parse(value).result).toBeNull();
    expect(parse(value).codes.some(code => code.startsWith('video_unit_timing'))).toBe(true);
  });
  it.each(['start_frame', 'end_frame', 'end_reason', 'reuse_prompt_from'])('rejects retired unit bookkeeping: %s', field => {
    const value = fixture(); Object.assign(value.variants['30s'][0], { [field]: 'retired' });
    expect(parse(value).codes).toContain('video_unit_keys');
  });
  it.each([['阿强'], ['阿珍', '阿强'], ['阿强', '阿珍', '路人']])('rejects missing, reordered or invented voices: %j', (...voices) => {
    const value = fixture(); value.variants['30s'][0].audible_speakers = voices;
    expect(parse(value).codes).toContain('video_unit_speaker');
  });
  it('preserves historical boundary fields on read without accepting them as a new submission', () => {
    const value = plannedVideoFixture([8], [[0]], [[0]]), before = structuredClone(value);
    expect(normalizeCrewDelivery(value)).toEqual(before);
    expect(parse(value).codes).toContain('video_result_schema');
    expect(parseFinalPromptResult(JSON.stringify(value))).toMatchObject(before);
    expect(value).toEqual(before);
  });
  it('exports exactly one selected version with both authored units and retains historical export access', () => {
    const value = fixture(), parsed = parseFinalPromptResult(JSON.stringify(value));
    expect(parsed).not.toBeNull();
    const artifacts = finalPromptArtifacts(parsed!);
    expect(artifacts).toHaveLength(1); expect(artifacts[0].key).toBe('30s');
    expect(artifacts[0].content.match(/```text/g)).toHaveLength(2);
    for (const unit of value.variants['30s']) expect(artifacts[0].content).toContain(unit.prompt);
    const historical = parseFinalPromptResult(JSON.stringify(plannedVideoFixture()));
    expect(historical).not.toBeNull(); expect(finalPromptArtifacts(historical!)).toHaveLength(1);
  });
});

describe('legacy planning helpers retained for history', () => {
  it('looks ahead through the complete sequence instead of stranding a 1-second tail', () => {
    const shots = plannedVideoFixture([10, 10, 9, 1], [[0], [1], [2, 3]], [[0], [1, 2, 3]]).shots;
    expect(planVideoUnitPartitions(shots, 30)[0].durations).toEqual([30]);
    expect(planVideoUnitPartitions(shots, 15)[0].durations).toEqual([10, 10, 10]);
    const long = [14, 14, 5, 10].map((duration_seconds, i) => ({ shot_id: `${i}`, duration_seconds, audible_speaker: '' }));
    expect(planVideoUnitPartitions(long, 30).some(p => p.durations.join('+') === '28+15')).toBe(true);
    for (const choice of planVideoUnitPartitions(long, 30)) {
      expect(choice.durations.reduce((a, b) => a + b, 0)).toBe(43);
      expect(choice.durations.every(d => d >= 3 && d <= 30)).toBe(true);
    }
  });
  it('excludes protected performance boundaries while considering the entire remainder', () => {
    const source = [8, 7, 10, 6].map((duration_seconds, i) => ({ shot_id: `${i}`, duration_seconds, audible_speaker: '' }));
    const choices = planVideoUnitPartitions(source, 30, new Set([15]));
    expect(choices.some(p => p.durations.join('+') === '25+6')).toBe(true);
    expect(choices.some(p => p.durations.join('+') === '15+16')).toBe(false);
    expect(planVideoUnitPartitions(source, 15, new Set([8, 15]))).toEqual([]);
  });
  it('checks actual dialogue text and cannot split an indivisible reaction just to fit a unit', () => {
    const value = plannedVideoFixture();
    const blocks = [{ block_id: 'dialogue-1', kind: 'dialogue', start_seconds: 2, end_seconds: 7, text: '你一个人也要坚强地活下去。' },
      { block_id: 'reaction-1', kind: 'listener_reaction', start_seconds: 14, end_seconds: 17, cut_forbidden: true }];
    const issues: VideoPromptPackageIssue[] = [];
    validateUnitPerformanceCoverage(value.variants, blocks, issues, 'test');
    expect(issues.map(i => i.code)).toContain('video_unit_dialogue_missing');
    expect(issues.map(i => i.code)).toContain('video_unit_splits_performance');
    blocks[1].cut_forbidden = false;
    for (const variant of ['15s', '30s'] as const) value.variants[variant][0].prompt = value.variants[variant][0].prompt.replace('人物按各自时段说出台词', '阿强说「你一个人也要坚强地活下去。」');
    const fixed: VideoPromptPackageIssue[] = [];
    validateUnitPerformanceCoverage(value.variants, blocks, fixed, 'test');
    expect(fixed).toEqual([]);
  });
});
