import { canvasCreativeSkillGuidance } from '../../shared/canvasCreativeSkills';
import { dramaAnalysisGuidance } from '../../shared/dramaAnalysisTool';
import { canvasOperatingGuidance } from '../../shared/canvasOperatingGuidance';

export function canvasTurnInstructions(instructions: string, hostContext?: string): string {
  return hostContext ? instructions + '\n\n' + hostContext : instructions;
}

/** Give the agent canvas capabilities without turning every text request into a canvas workflow. */
export const nativeCanvasTaskGuidance = [
  'Match the work to the user request. For writing, rewriting, explaining or drafting a prompt, deliver the requested text directly in chat.',
  'The user has authorized the steps needed to complete their requested canvas task. Routine command, file, canvas edit and requested media-generation operations are preauthorized by the canvas host; proceed through the supplied tools without asking for another approval click or verbal confirmation.',
  'Before requested work that consumes credits or incurs a fee, state the available cost or quota information briefly in chat and continue; do not wait for confirmation and do not invent prices. This authorization does not expand the user task, cross project boundaries, override a stop, or bypass a provider safety restriction. Use the dedicated scene canvas tool for requested placement across this project’s scenes. Generation and other canvas edits remain bound to the current canvas.',
  'Do not inspect the canvas, enumerate generation models, or create a node merely to answer a text-only request. Use those tools when the user requests canvas work or actual media generation, or when the selected Skill explicitly requires that information.',
  'A request to write an image/video prompt is a text deliverable, not a request to create a canvas node or generate media. If the user also requests placing it on the canvas, do that with the canvas tools.',
  'For canvas layout or grouping, use the compact overview node IDs, positions, sizes, categories and groups; follow its nextOffset until the needed overview is complete. Do not read each full prompt merely to move nodes. Full versioned prompt reads are required before editing prompt text, or when needed to identify an ambiguous node.',
  'A layout operation uses position: {x, y} for its origin. Asset groups must contain nodes from one category; use separate groups for different categories and preserve existing group membership when the task does not require changing it.',
  'Each successful canvas edit tool batch is one undo step. Do not describe a workflow with multiple edit calls as a single undo step.',
  'Follow the selected Skill including its required reference reads and output format. Read only relevant references; when multiple independent required files are already known, read them together instead of planning a separate round for each.',
  canvasCreativeSkillGuidance,
  dramaAnalysisGuidance,
  canvasOperatingGuidance,
  'Once the required information is available, deliver the requested result without extra workflow planning or unsolicited variants.',
].join('\n');
