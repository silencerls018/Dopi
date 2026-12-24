import { canvasGuideTopics, readCanvasGuide, type CanvasGuideTopic } from './canvasGuide';
import { ASSET_PROMPT_REWRITE_TOOL } from '../../shared/assetPromptRewriteTool';
import { DRAMA_ANALYSIS_TOOL } from '../../shared/dramaAnalysisTool';
import { ORGANIZE_CANVAS_TOOL } from '../../shared/organizeCanvasTool';
import { VIDEO_ASSET_CATALOG_TOOL } from '../../shared/videoAssetCatalogTool';
import { CANVAS_INTENT_TOOL } from '../../shared/canvasRequestIntent';
import type { CanvasMcpClient, CanvasMcpResult, CanvasMcpTool } from './mcpClient';
import type { AssetFeedbackMode } from '../../shared/canvasAssetFeedback';
import { CANVAS_DELIVER_FILE_TOOL } from '../../shared/assistantFiles';
import { feedbackCatalog, feedbackInstructionsFor, feedbackOperation } from './canvasToolPolicy';
import { initialCanvasOverview } from './canvasOverview';
import { largeSelection, selectionPage, selectionTool } from '../../shared/canvasTurnSelection';
import { CanvasCallGuard } from './canvasCallGuard';

const directory = 'oxlyc_canvas_directory';
const run = 'oxlyc_canvas_run';
const objectArguments = { type: 'object', additionalProperties: true };
function runTool(argumentsSchema: Record<string, unknown>): CanvasMcpTool {
  return { name: run, description: '按目录中的操作名与参数执行本轮授权的画布操作，返回原始回执。',
    inputSchema: { type: 'object', properties: {
      name: { type: 'string' }, arguments: argumentsSchema,
    }, required: ['name', 'arguments'], additionalProperties: false } };
}

// V1 is persisted by native clients. Add topics and operation schemas to query results;
// any change to these two declarations needs an explicit session migration.
export const canvasDirectoryTools: CanvasMcpTool[] = [
  { name: directory, description: '画布能力目录。空参看主题和可用操作名；按 topic 读取对应操作说明及参数，或用 tool 查单项参数。',
    inputSchema: { type: 'object', properties: {
      topic: { type: 'string', description: 'layout、assets、scenes、media、creative、drama 等主题，空参可查目录。' },
      tool: { type: 'string', description: '要查看的完整操作名。' },
    }, additionalProperties: false } },
  runTool(objectArguments),
];
// WorkBuddy re-registers its MCP endpoint on every turn and can send tool arguments as JSON text.
const jsonArgumentTools = [canvasDirectoryTools[0], runTool({ anyOf: [objectArguments, { type: 'string' }],
  description: '操作参数对象，也可传序列化一次的完整 JSON 对象字符串。' })];

const topicTools: Record<CanvasGuideTopic, string[]> = {
  prompts: ['oxlyc_find_canvas_nodes', 'oxlyc_read_canvas', 'oxlyc_set_node_prompt', 'oxlyc_count_prompt_characters'],
  nodes: ['oxlyc_create_image_node', 'oxlyc_create_video_node', 'oxlyc_add_nodes', 'oxlyc_connect_nodes', 'oxlyc_find_canvas_nodes'],
  assetWriting: [ASSET_PROMPT_REWRITE_TOOL],
  library: [ASSET_PROMPT_REWRITE_TOOL, 'oxlyc_find_canvas_nodes', 'oxlyc_read_canvas'],
  layout: [ORGANIZE_CANVAS_TOOL, 'oxlyc_find_canvas_nodes', 'oxlyc_read_canvas', 'oxlyc_add_nodes', 'oxlyc_edit_canvas', 'oxlyc_connect_nodes', 'oxlyc_set_node_prompt',
    'oxlyc_delete_nodes', 'oxlyc_canvas_control', 'oxlyc_create_asset_groups', 'oxlyc_create_image_node', 'oxlyc_create_video_node'],
  assets: [DRAMA_ANALYSIS_TOOL, ASSET_PROMPT_REWRITE_TOOL, VIDEO_ASSET_CATALOG_TOOL, 'oxlyc_read_chat_attachment', 'oxlyc_read_canvas', 'oxlyc_set_node_prompt',
    'oxlyc_generate', 'oxlyc_ask_user'],
  scenes: ['oxlyc_scene_canvas', 'oxlyc_scene_blocking', 'oxlyc_delete_subprojects', 'oxlyc_read_canvas', 'oxlyc_set_node_prompt'],
  media: ['oxlyc_list_models', 'oxlyc_generate', 'oxlyc_generation_task', 'oxlyc_scene_blocking', 'oxlyc_read_canvas', 'oxlyc_read_chat_attachment', 'oxlyc_ask_user'],
  creative: [CANVAS_DELIVER_FILE_TOOL, 'oxlyc_load_canvas_skill', 'oxlyc_install_canvas_skill', 'oxlyc_read_chat_attachment', 'oxlyc_count_prompt_characters'],
  drama: [ASSET_PROMPT_REWRITE_TOOL, DRAMA_ANALYSIS_TOOL, 'oxlyc_read_chat_attachment', 'oxlyc_scene_canvas', 'oxlyc_ask_user'],
};

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const textResult = (value: unknown): CanvasMcpResult => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
const failure = (text: string): CanvasMcpResult => ({ isError: true, content: [{ type: 'text', text }] });
type DirectoryOptions = {
  guard?: CanvasCallGuard;
  onStalled?: (activity: import('../../shared/canvasChat').CanvasChatActivity) => void;
  selectedNodeIds?: readonly string[];
  feedback?: AssetFeedbackMode;
  argumentFormat?: 'object-or-json';
  continuationTaskId?: string;
  onRejected?: (operation: string, message: string) => void;
};
const continuationActions = ['status', 'next', 'material', 'reference', 'submit'];

// A legacy flat registration is also used by project BOTs. Keep its schema and
// fingerprint intact and describe canvas defaults only in live directory replies.
function canvasToolHelp(tool: CanvasMcpTool): CanvasMcpTool {
  if (tool.name === 'oxlyc_read_canvas') return { ...tool, description:
    '精读 nodeId 可核对当前 resultId、资产卡 assetId 和依赖 links。from 是来源，to 是使用者。旧引用标 historical。按 nextEdgeOffset 传 edgeOffset 查其余关联。' + (tool.description ?? '') };
  if (tool.name === VIDEO_ASSET_CATALOG_TOOL) return { ...tool,
    description: '仅在视频需要素材引用时查此目录。优先限定 scene，默认每页 12 项，按 nextOffset 续读。' + (tool.description ?? '') };
  if (tool.name !== DRAMA_ANALYSIS_TOOL) return tool;
  const properties = tool.inputSchema.properties;
  if (!record(properties) || !record(properties.mode) || !record(properties.action)
    || !Array.isArray(properties.action.enum) || !properties.action.enum.includes('publish')) return tool;
  return {
    ...tool,
    description: '拆资产时直接 start，按同一任务逐段 submit，校验完成后自动入库。status 查进度，next 取待交段，material 读所需规则，reference 取参考图。用户明确要求旧清单入库时查 status 后 publish。只有 published 才表示已入库。',
    inputSchema: { ...tool.inputSchema, properties: {
      ...properties,
      mode: { ...properties.mode, description: '普通拆资产默认 analysis，新卡提示词留空。明确要求一起写提示词时用 full。' },
    } },
  };
}

export function readCanvasRunArguments(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try { value = JSON.parse(value); }
    catch {
      throw new Error('arguments 里的 JSON 不完整或格式有误，本次未执行。检查末尾的 }、] 和引号，重试时直接传完整参数对象。');
    }
  }
  if (!record(value)) throw new Error('arguments 必须是参数对象，或序列化一次的 JSON 对象字符串。本次未执行。');
  return value;
}

/** The original scoped client owns authorization, cancellation, and business receipts. */
export function withCanvasDirectory(source: CanvasMcpClient | (() => CanvasMcpClient), options: DirectoryOptions = {}): CanvasMcpClient {
  let client: CanvasMcpClient | undefined;
  const scoped = () => client ??= typeof source === 'function' ? source() : source;
  const selection = largeSelection(options.selectedNodeIds) ? options.selectedNodeIds?.slice() : undefined;
  let catalog: Promise<CanvasMcpTool[]> | undefined;
  const load = () => catalog ??= scoped().listTools()
    .then(tools => options.feedback ? feedbackCatalog(options.feedback, tools) : tools)
    .then(tools => selection && tools.some(t => t.name === 'oxlyc_read_canvas') ? [...tools, {
      name: selectionTool, description: '按发送顺序分页读取本轮选区编号，按 nextOffset 续读。',
      inputSchema: { type: 'object', properties: { offset: { type: 'integer', minimum: 0 } }, additionalProperties: false },
    }] : tools)
    .catch(error => { catalog = undefined; throw error; });
  const entries = options.argumentFormat === 'object-or-json' ? jsonArgumentTools : canvasDirectoryTools;
  const analysisTool = async () => options.continuationTaskId && (await load()).find(tool => tool.name === DRAMA_ANALYSIS_TOOL);
  const reject = (operation: unknown, message: string) => {
    // Persist only known host labels and messages, never model-supplied tool names, JSON or draft text.
    options.onRejected?.(operation === DRAMA_ANALYSIS_TOOL ? DRAMA_ANALYSIS_TOOL : run, message);
    return failure(message);
  };
  const guard = options.guard ?? new CanvasCallGuard(options.onStalled);
  const directoryClient: CanvasMcpClient = {
    async listTools() {
      const tool = await analysisTool();
      if (!tool) return entries;
      const properties = record(tool.inputSchema.properties) ? tool.inputSchema.properties : {};
      return [...entries, { name: tool.name, description: '续接本轮已选的全剧资产任务。直接传 action 和参数对象，taskId 默认为当前任务。',
        inputSchema: { ...tool.inputSchema, properties: { ...Object.fromEntries(Object.entries(properties)
          .filter(([key]) => ['unitId', 'path', 'offset', 'payload'].includes(key))),
          action: { type: 'string', enum: continuationActions }, taskId: { type: 'string', enum: [options.continuationTaskId] } } } }];
    },
    async callTool(name, args) {
      if (name === DRAMA_ANALYSIS_TOOL && await analysisTool()) {
        if (!record(args) || typeof args.action !== 'string' || !continuationActions.includes(args.action))
          return reject(name, '请选择 status、next、material、reference 或 submit 续接当前全剧资产任务。本次未执行。');
        if (args.taskId !== undefined && args.taskId !== options.continuationTaskId)
          return reject(name, 'taskId 与本轮续接的全剧资产任务不一致。本次未执行。');
        return scoped().callTool(name, { ...args, taskId: options.continuationTaskId });
      }
      if (name !== directory && name !== run) return failure('未知的画布目录入口');
      if (!record(args)) return name === run ? reject(run, '请传入参数对象') : failure('请传入参数对象');
      if (name === run) {
        if (typeof args.name !== 'string' || Object.keys(args).some(key => key !== 'name' && key !== 'arguments'))
          return reject(args.name, '请传入目录中的操作名 name 与参数对象 arguments');
        let values: Record<string, unknown>;
        try { values = readCanvasRunArguments(args.arguments); }
        catch (error) { return reject(args.name, (error as Error).message); }
        if (!(await load()).some(tool => tool.name === args.name)) return reject(args.name, '本轮画布未提供该操作');
        if (args.name === selectionTool && selection) {
          try { return textResult(selectionPage(selection, values)); }
          catch (error) { return reject(args.name, (error as Error).message); }
        }
        if (options.feedback && !feedbackOperation(options.feedback, args.name, values))
          return reject(args.name, '本轮不包含该操作，请按当前目录核对可用动作。');
        // Keep saved catalog fingerprints stable. Bound only the implicit catalog
        // read. Explicit pages, offsets and exact node reads stay lossless.
        if (args.name === VIDEO_ASSET_CATALOG_TOOL && values.limit === undefined) values = { ...values, limit: 12 };
        if (args.name === 'oxlyc_read_canvas') return initialCanvasOverview(await scoped().callTool(args.name, values), values);
        return scoped().callTool(args.name, values);
      }
      if (Object.keys(args).some(key => key !== 'topic' && key !== 'tool')) return failure('支持的查询参数为 topic 和 tool');
      const { topic, tool } = args;
      if (topic !== undefined && (typeof topic !== 'string' || !Object.hasOwn(topicTools, topic))) return failure('未知的画布主题');
      if (tool !== undefined && typeof tool !== 'string') return failure('tool 应为完整的操作名');
      const available = await load();
      if (topic === undefined && tool === undefined) {
        const topics = options.feedback === 'history' ? {} : options.feedback === 'independent' ? { creative: '本轮 Skill 和附件' }
          : options.feedback ? { prompts: '核对提示词原文', assetWriting: '核对所选资产卡',
          creative: '本轮 Skill 和附件', assets: '项目资料', ...(options.feedback === 'cardGenerate' && { media: '生成指定卡候选图' }) } : canvasGuideTopics;
        return textResult({ topics, tools: available.map(item => item.name) });
      }
      const selected = (tool !== undefined ? available.filter(item => item.name === tool)
        : available.filter(item => item.name === 'oxlyc_ask_user' || item.name === CANVAS_INTENT_TOOL || topicTools[topic as CanvasGuideTopic].includes(item.name)))
        .map(canvasToolHelp);
      if (tool !== undefined && !selected.length) return failure('本轮画布未提供该操作');
      if (typeof topic !== 'string') return textResult({ tools: selected });
      const guidance = options.feedback ? feedbackInstructionsFor(options.feedback, available.some(item => item.name === CANVAS_DELIVER_FILE_TOOL)) : readCanvasGuide(topic);
      // Large schemas (media, layout) can outweigh the actual task. Keep exact lookups
      // lossless while returning short discovery entries for an oversized topic.
      const topicPage = { guidance, tools: selected };
      if (tool === undefined && selected.length > 1 && JSON.stringify(topicPage).length > 2600) {
        return textResult({ guidance, tools: selected.map(item => ({ name: item.name,
          description: item.description?.split(/[。\n]/u, 1)[0]?.slice(0, 120) })),
          schemaLookup: '用 directory 的 tool 参数查询本次所需操作的完整参数。已掌握本轮参数的操作可直接 run。' });
      }
      return textResult(topicPage);
    },
  };
  return { listTools: directoryClient.listTools, callTool: (name, args) => guard.invoke(directoryClient.callTool, name, args) };
}
