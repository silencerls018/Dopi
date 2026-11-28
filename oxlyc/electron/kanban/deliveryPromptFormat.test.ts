import { describe, expect, it } from 'vitest';
import { formatDeliveryPrompt } from './deliveryPromptFormat';
import { validVideoPrompt, legacyVideoPrompt } from './crewContractTestFixtures';
import { parseFinalVideoPromptPackage, type VideoPromptReferenceAsset } from './videoPromptPackage';
import { finalPromptArtifacts, parseFinalPromptResult } from './promptExport';
import { parseFinalVideoPromptsPayload } from '../../src/workbench/creation/directorPromptCanvasDelivery';
import { VIDEO_PROMPT_SECTION_HEADINGS as headings } from './videoPromptHeadings';
import type { ActorBlockingPlan } from './actorBlocking';

const plan: ActorBlockingPlan = {
  schema: 'actor-blocking/v1',
  scenes: [{ scene_id: '房间', geography: '沙发靠窗，房门在沙发对面', actors: [
    { actor: '林夏', position: '沙发旁', facing: '朝门口', gaze: '手中照片' },
    { actor: '阿明', position: '门口', facing: '朝沙发', gaze: '林夏' },
    { actor: '小陈', position: '门外走廊', facing: '朝房门', gaze: '手机' },
  ] }], changes: [{ cut_id: 'CUT_2', moves: [
    { actor: '阿明', action: '从门口走到沙发旁', position: '沙发旁' },
  ] }],
};
const section = (prompt: string, index: number, value: string) => prompt.replace(
  new RegExp(`${headings[index]}\\n[\\s\\S]*?(?=\\n\\n${headings[index + 1]}|$)`, 'u'),
  () => `${headings[index]}\n${value}`,
);
function currentSection(prompt: string, index: number, value: string): string {
  if (index === 1) return prompt.replace(/(当前有效参考素材 \/ ACTIVE REFERENCES\n)[\s\S]*?(?=\n\n环境氛围)/u, (_, title) => title + value);
  const prefix = index === 3 ? '  - 景别与构图：' : index === 7 ? '- 人物动作与表演 / Character Action & Performance：' : '- 跨镜头贯穿声 / Continuous Ambience：';
  return prompt.replace(new RegExp('^' + prefix + '.*$', 'mu'), () => prefix + value);
}
function payload(prompts: string[] = [validVideoPrompt, validVideoPrompt]) {
  return { schema: 'final-video-prompts/v3', script_title: '画面与内部空间分离', first_actor: '林夏',
    shots: ['CUT_1', 'CUT_2'].map(shot_id => ({ shot_id, duration_seconds: 10, audible_speaker: '' })),
    variants: { '30s': prompts.map((prompt, i) => ({ unit_id: 'unit-' + i, shot_ids: ['CUT_' + (i + 1)],
      duration_seconds: 10, audible_speaker: '', prompt })) }, staging_assets: [] };
}
const parse = (value: ReturnType<typeof payload>, references?: VideoPromptReferenceAsset[]) => {
  const issues: Parameters<typeof parseFinalVideoPromptPackage>[1] = [];
  const parsed = parseFinalVideoPromptPackage(JSON.stringify(value), issues, 'spatial-test', references);
  expect(parsed, JSON.stringify(issues)).not.toBeNull(); return parsed!;
};
describe('authored screen-space delivery, no inferred world-to-camera projection', () => {
  it('does not pull off-camera people, movements or world positions into the selected variant', () => {
    const value = payload();
    const before = JSON.stringify(value);
    const parsed = parse(value);
    expect(parsed.blocking_plan).toBeUndefined();
    for (const units of Object.values(parsed.variants)) for (const unit of units) {
      expect(unit.prompt).toBe(validVideoPrompt);
      for (const text of ['阿明', '小陈', '从门口走到沙发旁', '人物起始站位（场景坐标）', '人物结束站位']) {
        expect(unit.prompt).not.toContain(text);
      }
    }
    expect(JSON.stringify(value)).toBe(before);
  });

  it('preserves a reverse angle, face direction, eyeline and local movement without moving actors', () => {
    const first = currentSection(validVideoPrompt, 3, '林夏在画左中景、沙发旁，身体朝房门，脸低垂，视线落在照片。前景：窗帘；中景：林夏；后景：门口。');
    const second = currentSection(validVideoPrompt, 3, '反打：林夏在画右中景、沙发旁，身体仍朝房门，面部侧对镜头，看着照片。前景：门框；中景：林夏；后景：窗帘。');
    const parsed = parse(payload([first, second]));
    expect(parsed.variants['30s'].map(unit => unit.prompt)).toEqual([first, second]);
    expect(parsed.blocking_plan).toBeUndefined();
  });

  it('preserves intentional off-screen relations and later entrance instead of filling the first frame', () => {
    const first = currentSection(validVideoPrompt, 3, '首帧只见林夏在画左前景；门在画右后景。阿明位于门外，全程不入画。前景：林夏；中景：沙发；后景：门。');
    const later = currentSection(currentSection(validVideoPrompt, 3, '首帧只见林夏。门口在画面右侧后景，暂时无人。前景：窗帘；中景：林夏；后景：门。'), 7,
      '0—4秒，林夏低头看照片。4—10秒，阿明从画右后景门口入画，走到沙发旁，在林夏身后停下。');
    const parsed = parse(payload([first, later]));
    expect(parsed.variants['30s'].map(unit => unit.prompt)).toEqual([first, later]);
    expect(parsed.variants['30s'][1].prompt.indexOf('阿明')).toBeGreaterThan(parsed.variants['30s'][1].prompt.indexOf('人物动作与表演 / Character Action & Performance'));
  });

  it('keeps narration audible without inventing its body or a visual reference', () => {
    const value = payload();
    value.shots[0].audible_speaker = '旁白';
    for (const units of Object.values(value.variants)) for (const unit of units) {
      if (unit.shot_ids.includes('CUT_1')) { unit.audible_speaker = '旁白'; unit.prompt = currentSection(unit.prompt, 11, '旁白：“夜色降临。”'); }
    }
    const parsed = parse(value);
    expect(parsed.variants['30s'][0].prompt).toContain('旁白：“夜色降临。”');
    expect(parsed.variants['30s'][0].prompt).not.toContain('旁白：位置');
    expect(parsed.variants['30s'][1].prompt).not.toContain('旁白');
    expect(parsed.variants['30s'].map(unit => unit.duration_seconds)).toEqual([10, 10]);
  });

  it('retains planned references for later entrances and their original Chinese asset names', () => {
    const value = payload();
    const scene = '@雨夜月台场景：锁定当前场景空间、月台地标与湿地材质，不覆盖本镜头机位、构图或人物站位。';
    const character = '@阿明人物图：身份与服装保持参考一致，当前从门口入画。';
    const references: VideoPromptReferenceAsset[] = [
      { asset_id: 'scene', name: '雨夜月台场景', reference_tag: '@雨夜月台场景', asset_type: 'scene', shot_ids: ['CUT_1', 'CUT_2'] },
      { asset_id: 'aming', name: '阿明人物图', reference_tag: '@阿明人物图', asset_type: 'character', shot_ids: ['CUT_2'] },
    ];
    value.variants['30s'][1].prompt = currentSection(value.variants['30s'][1].prompt, 1, `- ${scene}\n- ${character}`);
    const parsed = parse(value, references);
    expect(parsed.variants['30s'][0].prompt).not.toContain('@阿明人物图');
    expect(parsed.variants['30s'][1].prompt).toContain(character);
  });

  it('produces identical prompt text across submission parsing, export, canvas and repeated reads', () => {
    const parsed = parse(payload());
    const stored = JSON.stringify(parsed);
    const exported = parseFinalPromptResult(stored);
    const canvas = parseFinalVideoPromptsPayload(stored);
    expect(exported).toEqual(parsed);
    expect(canvas?.variants).toEqual(parsed.variants);
    expect(parseFinalVideoPromptPackage(stored, [], 'read-again')).toEqual(parsed);
    expect(finalPromptArtifacts(parsed)).toHaveLength(1);
    for (const artifact of finalPromptArtifacts(parsed)) {
      expect(artifact.content).toContain(validVideoPrompt);
      expect(artifact.content).not.toContain('小陈');
    }
  });

  it('does not erase previously authored/legacy coordinate paragraphs on read', () => {
    const original = `${validVideoPrompt}\n\n人物结束站位（场景坐标）：\n林夏：位置=北墙旁；身体朝向=朝门；视线=照片。`;
    const parsed = parse(payload([original, validVideoPrompt]));
    expect(parsed.variants['30s'][0].prompt).toBe(original);
    expect(parseFinalVideoPromptPackage(JSON.stringify(parsed), [], 'read')?.variants['30s'][0].prompt).toBe(original);
  });
});
describe('zero-model formatting repairs', () => {
  it('collapses only byte-equivalent reference declarations, including merged section headings', () => {
    const line = '@林夏人物图：保持参考身份与服装，当前坐在沙发旁。';
    const original = section(legacyVideoPrompt, 1, `${line}\n${headings[1]}\n${line}`);
    const formatted = formatDeliveryPrompt(original, [], [], 't', 'prompt');
    expect(formatted.match(/@林夏人物图/g)).toHaveLength(1);
    expect(formatDeliveryPrompt(formatted, [], [], 't', 'prompt')).toBe(formatted);
    expect(formatted).toBe(section(legacyVideoPrompt, 1, line));
  });

  it('does not merge contradictory anchors, rename assets, or remove intentional repeated dialogue/actions', () => {
    const original = section(section(legacyVideoPrompt, 1,
      '@林夏人物图：保持参考服装，当前站在门口。\n@林夏人物图：保持参考服装，当前坐在沙发旁。'), 11,
    '林夏：“不要走。”\n林夏：“不要走。”');
    const formatted = formatDeliveryPrompt(original, [], [], 't', 'prompt');
    expect(formatted).toBe(original);
    expect(formatted.match(/@林夏人物图/g)).toHaveLength(2);
    expect(formatted.match(/不要走/g)).toHaveLength(2);
  });

  it('reports a blank historical composition without inventing it from world coordinates', () => {
    const original = section(legacyVideoPrompt, 3, '');
    const issues: Parameters<typeof parseFinalVideoPromptPackage>[1] = [];
    const formatted = formatDeliveryPrompt(original, [], issues, 'missing-framing', 'prompt');
    expect(issues).toContainEqual(expect.objectContaining({ code: 'video_section_unspecified', severity: 'warning', path: expect.stringContaining('FIRST FRAME') }));
    expect(formatted).not.toContain('位置=');
  });
  it('rejects a blank current composition without inferring it from internal continuity', () => {
    const value = payload([currentSection(validVideoPrompt, 3, ''), validVideoPrompt]);
    expect(parseFinalVideoPromptPackage(JSON.stringify(value), [], 'missing-framing')).toBeNull();
    expect(JSON.stringify(value)).not.toContain('位置=');
  });
});


it('keeps saved historical world coordinates and prose readable without modifying them', () => {
  const current = payload([legacyVideoPrompt, legacyVideoPrompt]);
  const old = { ...current, schema: 'final-video-prompts/v2', blocking_plan: plan };
  const raw = JSON.stringify(old);
  expect(parseFinalPromptResult(raw)).toMatchObject(old);
  expect(JSON.stringify(old)).toBe(raw);
  expect(parseFinalVideoPromptsPayload(raw)).toBeNull();
});
