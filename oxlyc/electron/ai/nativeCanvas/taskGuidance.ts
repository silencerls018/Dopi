import { canvasCreativeSkillGuidance } from '../../shared/canvasCreativeSkills';
import { largeSelection, selectionGuide } from '../../shared/canvasTurnSelection';
import { dramaAnalysisGuidance } from '../../shared/dramaAnalysisTool';
import { organizeCanvasGuidance } from '../../shared/organizeCanvasTool';
import { canvasAssistantReplyGuidance, canvasOperatingGuidance } from '../../shared/canvasOperatingGuidance';

export function canvasTurnInstructions(instructions: string, hostContext?: string): string {
  return hostContext ? instructions + '\n\n' + hostContext : instructions;
}

export function canvasSelectionContext(ids: readonly string[] = []): string {
  if (largeSelection(ids)) return selectionGuide(ids.length);
  return `Current UI selection at send time (node IDs): ${JSON.stringify(ids)}. For edits to specific nodes, read their current state. A whole-canvas layout uses the current canvas even when a node is selected.`
}

export const nativeCanvasAuthorizationGuidance = [
  'Use only the supplied canvas tools for the user’s requested result. Do not use local commands or files to bypass a missing operation. Verify the actual delivery receipt before reporting completion.',
  'For requested media generation, the canvas tool shows the cost notice before submission. Continue within the authorized scope. Quote a price only when known. This authorization does not expand the user task, cross project boundaries, override a stop, or bypass a provider safety restriction. For blocking diagrams requested for another scene, identify the image draft and its bound video node in that canvas. Other generation and layout use the originating canvas. For requested prompt edits in another scene of this project, target its canvas ID.',
].join('\n');

export const nativeCanvasLayoutGuidance = [
  organizeCanvasGuidance,
  '局部整理保留原分组和空节点，跳过已锁定、有未完成任务的节点及所在分组。若 layout 被保护规则阻止，本批未执行，只重排其余允许移动的节点，禁止用 update 绕开。完成后读回核对，报告未调整的项目及原因。',
  'For custom canvas layout or grouping, use the compact overview node IDs, positions, sizes, categories and groups; follow its nextOffset until the needed overview is complete. Do not read each full prompt merely to move nodes. Full versioned prompt reads are required before editing prompt text, or when needed to identify an ambiguous node.',
  'A layout operation uses position: {x, y} for its origin. Asset groups must contain nodes from one category; use separate groups for different categories and preserve existing group membership when the task does not require changing it.',
  'Each successful canvas edit tool batch is one undo step. Do not describe a workflow with multiple edit calls as a single undo step.',
].join('\n');

export const nativeCanvasSkillGuidance = 'Follow the selected Skill including its required reference reads and output format. Read only relevant references; when multiple independent required files are already known, read them together instead of planning a separate round for each.';

/** Give the agent canvas capabilities without turning every text request into a canvas workflow. */
export const nativeCanvasTaskGuidance = [
  canvasAssistantReplyGuidance,
  'Match the work to the user request. For writing, rewriting, explaining or drafting a prompt, deliver the requested text directly in chat.',
  nativeCanvasAuthorizationGuidance,
  'For a text-only request, answer directly. If the user asks which models are available, read the enabled catalog and list the applicable models. Listing models or explaining how to choose does not authorize creating a node or generating media.',
  'Ordinary prompt writing stays in chat. For a supplied screenplay with scene delivery, use oxlyc_scene_canvas to place each shot on its assigned board, regardless of the selected Skill. Explicit chat-only requests stay in chat. Creating drafts never implies permission to render.',
  nativeCanvasLayoutGuidance,
  nativeCanvasSkillGuidance,
  canvasCreativeSkillGuidance,
  dramaAnalysisGuidance,
  canvasOperatingGuidance,
  'Once the required information is available, deliver the requested result without extra workflow planning or unsolicited variants.',
].join('\n');
