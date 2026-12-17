import { describe, expect, it } from 'vitest';
import { canvasCreativeSkillGuidance } from '../../shared/canvasCreativeSkills';
import { crossCanvasPromptGuidance } from '../../shared/canvasOperatingGuidance';
import { DRAMA_ANALYSIS_TOOL, dramaAnalysisGuidance } from '../../shared/dramaAnalysisTool';
import { WRITING_SELECTION_PATH } from '../../shared/assetPromptRewriteTool';
import { canvasGuideInstructions, canvasGuideTopics, readCanvasGuide } from './canvasGuide';
import { CANVAS_INTENT_TOOL } from '../../shared/canvasRequestIntent';
import { ORGANIZE_CANVAS_TOOL } from '../../shared/organizeCanvasTool';
import { nativeCanvasTaskGuidance } from './taskGuidance';

describe('on-demand canvas operating guidance', () => {
  it('reviews whole-canvas scope first and defaults to workflow order in both catalog paths', () => {
    for (const guide of [canvasGuideInstructions, nativeCanvasTaskGuidance, readCanvasGuide('layout')]) {
      expect(guide.indexOf(CANVAS_INTENT_TOOL)).toBeGreaterThanOrEqual(0);
      expect(guide.indexOf(ORGANIZE_CANVAS_TOOL)).toBeGreaterThan(guide.indexOf(CANVAS_INTENT_TOOL));
      for (const rule of ['省略 nodeIds', '默认按制作流程', '{"mode":"type"}', '保留空节点', '一两行', '禁止改为整图整理'])
        expect(guide).toContain(rule);
    }
  });
  it('keeps specialist instructions discoverable by topic without sending them on ordinary questions', () => {
    for (const topic of Object.keys(canvasGuideTopics)) expect(readCanvasGuide(topic)).toBeTruthy();
    for (const [topic, instructions] of Object.entries({
      scenes: crossCanvasPromptGuidance, creative: canvasCreativeSkillGuidance, drama: dramaAnalysisGuidance,
    })) {
      expect(readCanvasGuide(topic)).toContain(instructions);
      expect(canvasGuideInstructions).not.toContain(instructions);
    }
    expect(readCanvasGuide('layout')).toContain('undo');
    expect(readCanvasGuide('media')).toContain('delivery_pending');
    expect(readCanvasGuide('assets')).toContain('oxlyc_video_asset_catalog');
  });

  it('routes an unqualified breakdown through the project library and waits for an actual writing choice', () => {
    for (const entry of [canvasGuideInstructions, readCanvasGuide('assets')]) {
      expect(entry).toContain('拆资产');
      expect(entry).toContain('全剧资产库');
      expect(entry).toContain(DRAMA_ANALYSIS_TOOL);
      expect(entry).toContain('省略 mode、promptSkill 和 rules');
      expect(entry).toContain('已显示写词选择卡时结束本轮');
    }
    expect(readCanvasGuide('drama')).toContain('只拆清单，暂不写词');
    for (const topic of ['drama', 'assetWriting']) {
      expect(readCanvasGuide(topic)).toContain('writing_skill_required');
      expect(readCanvasGuide(topic)).toContain('不复述选项、内部参数或重试过程');
      expect(readCanvasGuide(topic)).toContain('仅在没有选择卡时逐行列出');
      expect(readCanvasGuide(topic)).toContain(WRITING_SELECTION_PATH);
    }
  });

  it.each(['', 'all', 'toString', '__proto__'])('rejects unknown topic %j', topic => {
    expect(() => readCanvasGuide(topic)).toThrow('未知的画布说明主题');
  });

  it('resumes the same breakdown and repairs the identified submitted unit before requesting a new one', () => {
    expect(canvasGuideInstructions).toContain('原 taskId 的 status');
    for (const topic of ['drama', 'assets']) {
      const guide = readCanvasGuide(topic);
      for (const detail of ['匹配 collecting', '请用户选择', 'status.recovery 优先于 next', 'draftPath、sourcePath', '原 unitId']) {
        expect(guide).toContain(detail);
      }
    }
  });
});
