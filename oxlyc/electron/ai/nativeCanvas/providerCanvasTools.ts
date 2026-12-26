import { CANVAS_PROCESS_VIDEO_TOOL, CANVAS_DELIVER_FILE_TOOL } from '../../shared/assistantFiles';
import { asksForCanvasFile } from '../../shared/canvasFileRequest';
import { WORKSPACE_TOOL, workspaceTask } from '../../shared/canvasWorkspace';
import { isDramaAssetWritingTurn, isDramaDraftThread } from '../../shared/dramaSkill';
import { assetPreviewTools, assetPreviewGuidance } from './assetPreviewTools';
import { feedbackInstructionsFor } from './canvasToolPolicy';
import { withCanvasDirectory } from './canvasDirectory';
import { canvasGuideInstructions } from './canvasGuide';
import type { CanvasMcpClient, CanvasMcpTool } from './mcpClient';
import { withNativeModelCatalog } from './modelCatalog';
import type { NativeCanvasTurnInput } from './runtime';
import { canvasSelectionContext, nativeCanvasTaskGuidance } from './taskGuidance';
import { isCreativeSkillCatalogUpgrade, nativeCanvasToolsHash } from './toolCatalogCompatibility';
import { CANVAS_CREATIVE_SKILL_TOOL, CANVAS_SKILL_PAGE_CHARS } from '../../shared/canvasCreativeSkills';
import type { PreparedNativeCanvasSkill } from './skillWorkspace';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { workBuddyDramaContinuationTarget } from '../../shared/dramaContinuation';
import { DRAMA_ANALYSIS_TOOL } from '../../shared/dramaAnalysisTool';

export function acpSkillAttachments(skills: PreparedNativeCanvasSkill[], pagedInstruction?: string, restricted = false) {
  if (pagedInstruction) return [{ type: 'text', text: pagedInstruction }];
  return skills.map((skill, index) => ({ type: 'resource', resource: {
    uri: restricted ? `oxlyc://canvas/selected-skill/${index}/SKILL.md` : pathToFileURL(skill.path).href,
    mimeType: 'text/markdown', text: skill.content,
  } }));
}

/** These transports install fresh host tools every turn, including when resuming a native chat. */
export function providerCanvasTools(input: NativeCanvasTurnInput, createClient: () => CanvasMcpClient) {
  const ordinary = !input.execution && !input.scope && !isDramaDraftThread(input.threadId);
  const independent = ordinary && input.assetFeedback === 'independent';
  const plainChat = independent && !input.skills.length && !input.attachments?.length && !input.priorDocuments?.length && !asksForCanvasFile(input.message) && !workspaceTask(input.message);
  const preview = !input.execution && !input.scope && isDramaAssetWritingTurn(input);
  const previewInstructions = preview ? assetPreviewGuidance(input) : undefined;
  let underlying = input.execution?.mcpClient;
  const getClient = () => underlying ??= withNativeModelCatalog(createClient());
  let catalog: Promise<CanvasMcpTool[]> | undefined;
  let pendingSkill: string | undefined;
  let readThrough = 0;
  let readVersion: string | undefined;
  let entryPageCount = 0;
  const scoped: CanvasMcpClient = ordinary ? {
    listTools: () => plainChat ? Promise.resolve([]) : catalog ??= getClient().listTools().catch(error => { catalog = undefined; throw error; }),
    async callTool(name, args) {
      const result = await getClient().callTool(name, args);
      if (pendingSkill && name === CANVAS_CREATIVE_SKILL_TOOL && !result.isError && result.content?.[0]?.text) {
        let page;
        try { page = JSON.parse(result.content[0].text); } catch { return result; }
        if (page?.name === pendingSkill && page.resource === 'SKILL.md' && typeof page.content === 'string') {
          if (page.version !== readVersion) { readVersion = page.version; readThrough = 0; }
          if (page.offset > readThrough) return result;
          if (page.offset === readThrough && page.content.length) entryPageCount++;
          readThrough = Math.max(readThrough, page.offset + page.content.length);
          if (page.complete) {
            input.onEvent({ type: 'skill-loaded', skillId: pendingSkill });
            pendingSkill = undefined;
          }
        }
      }
      return result;
    },
  } : preview ? assetPreviewTools(input, getClient) : getClient();
  return {
    client: ordinary ? withCanvasDirectory(scoped, {
      selectedNodeIds: input.selectedNodeIds,
      onStalled: activity => input.onEvent({ type: 'canvas-activity', activity }),
      feedback: input.assetFeedback,
      ...(input.agent === 'workbuddy' && { argumentFormat: 'object-or-json' as const,
        continuationTaskId: !input.assetFeedback ? workBuddyDramaContinuationTarget(input.message, input.assetReference) : undefined }),
      onRejected(toolName, reason) {
        if (input.signal.aborted) return;
        input.onEvent({ type: 'canvas-activity', activity: { id: randomUUID(), toolName, label: toolName === DRAMA_ANALYSIS_TOOL ? '全剧资产分析' : '画布操作',
          status: 'error', finishedAt: Date.now(), message: '未提交。' + reason } });
      },
    }) : scoped,
    scoped, plainChat,
    get selection() { return independent ? '' : canvasSelectionContext(input.selectedNodeIds); },
    instructions: ordinary ? input.assetFeedback ? feedbackInstructionsFor(input.assetFeedback, asksForCanvasFile(input.message), !plainChat) : canvasGuideInstructions
      : previewInstructions ?? nativeCanvasTaskGuidance,
    previewInstructions,
    get entryPageCount() { return entryPageCount; },
    async pagedSkillInstruction(skills: PreparedNativeCanvasSkill[]) {
      const skill = skills[0];
      if (!ordinary || input.assetFeedback === 'history' || skills.length !== 1 || !skill.id.startsWith('user:') || skill.content.length <= CANVAS_SKILL_PAGE_CHARS
        || !(await scoped.listTools()).some(tool => tool.name === CANVAS_CREATIVE_SKILL_TOOL)) return undefined;
      pendingSkill = skill.id;
      const call = JSON.stringify({ name: CANVAS_CREATIVE_SKILL_TOOL, arguments: { name: skill.id } });
      return `用户本轮选中 Skill「${skill.name}」。请调用 oxlyc_canvas_run ${call} 读取 SKILL.md。返回 nextOffset 时用相同 name 和 resource，把 nextOffset 作为 offset 继续读到 complete=true。按入口指导读取需要的包内参考文件，每个文件从 offset=0 开始。包内相对路径以所选 Skill 目录为基准。`;
    },
    async acceptsLegacyHash(hash: string, format: 'json' | 'canonical') {
      if (preview) return true; // Each provider here replaces the previous tool registration on resume.
      if (!ordinary) return false;
      const tools = (plainChat ? await getClient().listTools() : await scoped.listTools()).filter(tool => tool.name !== WORKSPACE_TOOL && tool.name !== CANVAS_PROCESS_VIDEO_TOOL && tool.name !== CANVAS_DELIVER_FILE_TOOL);
      return nativeCanvasToolsHash(tools, format) === hash || isCreativeSkillCatalogUpgrade(tools, hash, format);
    },
  };
}
