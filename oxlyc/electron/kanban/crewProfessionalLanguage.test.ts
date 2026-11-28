import { describe, expect, it } from 'vitest';
import { professionalHandoffIssues } from './crewProfessionalLanguage';

const body = 'professional_language: zh-CN+en';
const camera = () => ({
  status: 'complete',
  camera: {
    aspect_ratio: '画幅比例/aspect ratio：16:9', aspect_ratio_basis: '用户已锁定横版，保留左右两人距离',
    composition: '构图/composition：左侧人物，右侧保留视线空间',
    movement: '固定机位/locked-off：让演员的退步改变两人的距离',
  },
  optics: { diagonal_fov: '对角视场角/diagonal field of view：46°，保留门框' },
  focus_depth: '焦点/focus：眼睛；景深/depth of field：门框仍可辨认',
  cuts: [{ camera: { framing: '中景/medium shot：人物居左，门框占右侧', movement: '固定机位/locked-off：保持门框位置' },
    movement_rationale: '关键戏剧节拍/key dramatic beat：人物退后，空间距离显露疏离' }],
});
const lighting = () => ({
  status: 'complete', motivation: '光源动机/lighting motivation：左侧窗户自然光',
  key_direction: '光向/light direction：左侧45度', quality_contrast: '柔光/soft light，光比/lighting ratio：2:1',
  exposure: '曝光/exposure：保留脸部层次和窗外高光', color_temperature: '色温/color temperature：5600K',
  cuts: [{ key_direction: '光向/light direction：左侧', exposure: '曝光/exposure：保持面部亮度' }],
  dramatic_change_assessments: [{ recommendation: 'hold', reason: '保持稳定/hold：让退步成为唯一变化',
    motivated_source: '窗光/window light：窗外天气未变化', visible_change: '保持稳定/hold：面部亮度与阴影边缘不变' }],
});

describe('bilingual professional handoffs', () => {
  it('accepts concrete locked-off camera and hold-lighting answers without changing enums', () => {
    expect(professionalHandoffIssues(body, 'cinematographer', camera())).toEqual([]);
    const result = lighting();
    expect(professionalHandoffIssues(body, 'gaffer', result)).toEqual([]);
    expect(result.dramatic_change_assessments[0].recommendation).toBe('hold');
  });
  it('identifies the exact missing composition and aspect-ratio source fields', () => {
    const result = camera();
    result.camera.composition = '';
    result.camera.aspect_ratio_basis = '';
    expect(professionalHandoffIssues(body, 'cinematographer', result).map(x => x.path))
      .toEqual(['camera.composition', 'camera.aspect_ratio_basis']);
  });
  it('rejects placeholder answers, not missing bilingual punctuation', () => {
    const result = lighting();
    result.cuts[0].exposure = '待补充';
    result.dramatic_change_assessments[0].motivated_source = 'TBD';
    expect(professionalHandoffIssues(body, 'gaffer', result).map(x => x.path))
      .toEqual(['cuts[0].exposure', 'dramatic_change_assessments[0].motivated_source']);
  });
  it('does not reject a hold instruction merely for being short', () => {
    const result = lighting();
    result.cuts[0].exposure = '保持不变';
    expect(professionalHandoffIssues(body, 'gaffer', result)).toEqual([]);
  });
  it('accepts concrete Chinese prose, alternate separators and harmless prose typos unchanged', () => {
    const result = camera();
    result.camera.composition = '人物位于左侧，右侧预留视线空问';
    result.camera.movement = '固定机位（locked-off），让演员退步改变两人距离';
    result.camera.aspect_ratio = '16:9';
    result.cuts[0].camera.framing = '中景：保留人物双手与门框';
    const original = JSON.stringify(result);
    expect(professionalHandoffIssues(body, 'cinematographer', result)).toEqual([]);
    expect(JSON.stringify(result)).toBe(original);
  });
  it('keeps historical cards and requests for a director decision usable', () => {
    expect(professionalHandoffIssues('', 'gaffer', { status: 'complete' })).toEqual([]);
    expect(professionalHandoffIssues(body, 'gaffer', { status: 'needs_director_decision' })).toEqual([]);
  });
});
