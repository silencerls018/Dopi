import { describe, expect, it } from 'vitest';
import { canvasCreativeSkillGuidance } from '../../shared/canvasCreativeSkills';
import { canvasQuestionGuidance, crossCanvasPromptGuidance } from '../../shared/canvasOperatingGuidance';
import { hermesCanvasReadGuidance } from '../hermes/canvasMcpInstructions';
import { feedbackInstructionsFor } from './canvasToolPolicy';
import { DRAMA_ANALYSIS_TOOL, dramaAnalysisGuidance } from '../../shared/dramaAnalysisTool';
import { WRITING_SELECTION_PATH } from '../../shared/assetPromptRewriteTool';
import { canvasGuideInstructions, canvasGuideTopics, readCanvasGuide } from './canvasGuide';
import { CANVAS_INTENT_TOOL } from '../../shared/canvasRequestIntent';
import { ORGANIZE_CANVAS_TOOL } from '../../shared/organizeCanvasTool';
import { nativeCanvasTaskGuidance } from './taskGuidance';

describe('on-demand canvas operating guidance', () => {
  it('keeps clarification tied to unresolved decisions in normal and read-only conversations', () => {
    for (const guide of [canvasGuideInstructions, nativeCanvasTaskGuidance, hermesCanvasReadGuidance, feedbackInstructionsFor('readOnly')]) {
      expect(guide).toContain(canvasQuestionGuidance);
      expect(guide).toContain('用户用文字回答');
      expect(guide).toContain('不重复问');
      expect(guide).toContain('即使 Skill 或旧按钮要求追问，也不要主动询问是否配站位图');
    }
    for (const guide of [canvasGuideInstructions, nativeCanvasTaskGuidance]) {
      expect(guide).toContain('按当前作品和任务拟定');
      expect(guide).toContain('在已授权范围内自行纠正');
      expect(guide).toContain('不扩大权限');
    }
  });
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

  it('defaults to immediate card delivery and limits writer selection to writing requests', () => {
    for (const entry of [canvasGuideInstructions, nativeCanvasTaskGuidance, readCanvasGuide('assets'), readCanvasGuide('drama')]) {
      expect(entry).toContain('拆资产');
      expect(entry).toContain('全剧资产库');
      expect(entry).toContain(DRAMA_ANALYSIS_TOOL);
      expect(entry).toContain('省略 mode、promptSkill 和 rules');
      for (const detail of ['校验完成后自动入库', '不问写词 Skill', '不要入库时保留草稿', '不重做拆解', '带场号的剧本'])
        expect(entry).toContain(detail);
    }
    expect(canvasGuideInstructions).not.toContain('写词选择卡');
    expect(readCanvasGuide('drama')).toContain('项目 BOT 仅交稿');
    expect(readCanvasGuide('drama')).toContain('普通已入库任务不重复发布');
    expect(readCanvasGuide('drama')).toContain('只拆清单，暂不写词');
    for (const topic of ['drama', 'assetWriting']) {
      expect(readCanvasGuide(topic)).toContain('writing_skill_required');
      expect(readCanvasGuide(topic)).toContain('不复述选项、内部参数或重试过程');
      expect(readCanvasGuide(topic)).toContain('仅在没有选择卡时逐行列出');
      expect(readCanvasGuide(topic)).toContain(WRITING_SELECTION_PATH);
    }
  });

  it.each(['drama', 'assets', 'assetWriting'])('ends paged reads when %s has no remaining text', topic => {
    const guide = readCanvasGuide(topic);
    expect(guide).toContain('complete=true、空页或偏移不再前进时立即停止');
    expect(guide).toContain('仅在 complete=false 且 nextOffset 大于当前 offset 时续读');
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
