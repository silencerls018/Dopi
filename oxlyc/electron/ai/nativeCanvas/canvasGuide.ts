import { videoProcessingGuidance } from '../../shared/canvasVideoRequest';
import { workspaceGuidance } from '../../shared/canvasWorkspace';
import { fileDeliveryGuidance } from '../../shared/canvasFileTool';
import { canvasCreativeSkillGuidance } from '../../shared/canvasCreativeSkills';
import {
  canvasAssetGuidance, canvasAssistantReplyGuidance, canvasLayoutAndTextGuidance,
  canvasMarkdownDeliveryGuidance, canvasMediaGuidance, canvasSceneGuidance, canvasToolUseGuidance,
} from '../../shared/canvasOperatingGuidance';
import { analysisContinuationGuidance, canvasBreakdownGuidance, canvasMaterialGuidance, dramaAnalysisGuidance } from '../../shared/dramaAnalysisTool';
import { assetPromptRewriteGuidance } from '../../shared/assetPromptRewriteTool';
import { organizeCanvasGuidance } from '../../shared/organizeCanvasTool';
import { GENERATION_TASK_TOOL } from '../../shared/generationTaskTool';
import { shotBlockingScopeGuidance } from '../../shared/shotBlockingPreparationGuidance';
import { nativeCanvasAuthorizationGuidance, nativeCanvasLayoutGuidance, nativeCanvasSkillGuidance } from './taskGuidance';

export const canvasGuideTopics = {
  prompts: '在聊天写新词、改已有节点正文或提示词',
  nodes: '创建草稿节点、批量建节点及连接节点',
  library: '区分全剧资产库正式卡、画布草稿、成图和定稿',
  assetWriting: '读取全剧资产库已有卡片，按所选写词 Skill 交付候选',
  layout: '查画布和选区、整图或局部排版、分组、编辑、删除节点与撤销',
  assets: '核对资产、从剧本拆资产、改写已入库资产的提示词与视频素材引用',
  scenes: '子项目、跨画布读写、分发节点与删除场次',
  media: '处理本轮视频附件、选择生成模型、提交媒体及核对原任务的可用操作',
  creative: '工作区、数据处理、文件交付、Skill 创建和使用，角色参考、场景参考、视频分段和分镜关键帧',
  drama: '从剧本拆资产并入库、继续拆解、全场次总表与站位图',
} as const;

export type CanvasGuideTopic = keyof typeof canvasGuideTopics;

const libraryDelivery = '正式资产卡与画布节点分开保存。成图入库或定稿由 Dopi 核对原卡和作品后直接办理。没有对应回执就明确说明尚未入库或定稿，禁止用建节点、建分组、切分类、发布拆解清单或重新生成代替。';

// The shared media guide assumes a recovery tool. Offer recovery separately
// here because the scoped directory can omit it, even on a current server.
const mediaCreationGuidance = canvasMediaGuidance.split('\n').filter(rule => !rule.includes(GENERATION_TASK_TOOL)).join('\n');

const canvasContextGuide = '核对画布优先用 oxlyc_read_canvas 的 context。选区用 {"context":{"selectedOnly":true}}，指定节点用 context.nodeIds。选区为空或不可用时不得扩大范围。排版可加 context.include=["layout"]。同条件翻页把 nextCursor 传给 context.cursor，复查变化把 viewToken 传给 context.since，二者不并用。unchanged 为真就复用原结果。';
export const canvasPreviewGuide = '批改或删除节点先核对本轮意图和目标。支持 dryRun 的操作先用 dryRun:true 预演，已有画布 revision 时传给 ifRevision。preview 未写入。核对 impact，只要求预览就停下。确认符合授权范围才去掉 dryRun，把预演的 revision 传给 ifRevision，其余参数不变。applied 且 verification=matched 表示已核实，unchanged 表示无变更。冲突、超时或结果不明时先重读目标，勿直接重放。';

const guides: Record<CanvasGuideTopic, string> = {
  prompts: [
    '独立写词、润色用户贴出的文字，明确要文件时查 creative 并交付新文件，其他情况在聊天交付。需要角色、场景或分镜方法时查 creative，依赖项目资产名称时查 assets。',
    '用户要把改稿写回已有节点时，复用对应选区或本轮创建回执里的 ID。只有标题时用 oxlyc_find_canvas_nodes 查找，完整匹配优先；同名时结合选区、类型和画布核对。仍有多个可能目标才询问。用 oxlyc_read_canvas 带 nodeId 读取正文，将返回的 nextOffset 作为 promptOffset，携带 version 续读。用 oxlyc_set_node_prompt 更新同一 ID 与版本，读回该节点核对。跨子项目时查 scenes。',
    '用户要改资产库卡片的提示词时查 assetWriting。与目标无关的节点不用逐页读取。'
  ].join('\n'),
  nodes: [
    '建单张图或视频草稿分别用 oxlyc_create_image_node、oxlyc_create_video_node。批量或其他类型用 oxlyc_add_nodes，分批时记录每次回执返回的节点 ID。只修改已有节点时查 prompts。',
    '同一批草稿尽量一次创建。默认省略 x/y，由画布按制作流程排列并避让原有节点。仅在用户指定位置时传坐标，不要为放新节点重排整张画布。',
    '需要连接时把回执里的真实 ID 交给 oxlyc_connect_nodes。已有节点按选区或 oxlyc_find_canvas_nodes 定位；创建一次后复用回执中的 ID。有素材引用时查 assets，放入指定子项目时查 scenes。用户要求实际出图或出视频时再查 media。'
  ].join('\n'),
  assetWriting: [assetPromptRewriteGuidance, canvasMaterialGuidance].join('\n'),
  library: [libraryDelivery, '核对指定正式卡用 oxlyc_asset_prompt_rewrite 的 read_card 按唯一 assetId 或 assetName 查找。仅在视频素材引用需要时读取视频目录，先按场次过滤。',
    '用户要求成图入库时先核对图片版本、卡片和操作。只有用户明确指定的一张当前成图且已核实唯一卡片时，才可用 oxlyc_ask_user 请用户确认。问题中写明“成图”、用「」括住准确卡名并写清操作。操作按钮标签和 value 都要写明“加入候选图”或“设为定稿”，另给取消按钮。未要求定稿时只可提议加入候选图。发出确认后停下，宿主按用户点击核实保存。'].join('\n'),
  layout: [nativeCanvasLayoutGuidance, canvasLayoutAndTextGuidance, canvasToolUseGuidance].join('\n'),
  assets: [libraryDelivery, canvasBreakdownGuidance, analysisContinuationGuidance, assetPromptRewriteGuidance, canvasAssetGuidance].join('\n'),
  scenes: [nativeCanvasAuthorizationGuidance, canvasSceneGuidance].join('\n'),
  media: [videoProcessingGuidance, nativeCanvasAuthorizationGuidance, canvasToolUseGuidance, mediaCreationGuidance,
    'delivery_pending 表示结果已保存但待交付。查询或恢复原任务禁止重新生成。'].join('\n'),
  creative: [canvasCreativeSkillGuidance, shotBlockingScopeGuidance, canvasMarkdownDeliveryGuidance, fileDeliveryGuidance].join('\n'),
  drama: dramaAnalysisGuidance,
};

type CanvasGuideFeatures = { context?: boolean; preview?: boolean; generationTask?: boolean; taskFilter?: boolean };
export function readCanvasGuide(topic: string, features: CanvasGuideFeatures = {}): string {
  if (typeof topic !== 'string' || !Object.prototype.hasOwnProperty.call(guides, topic)) {
    throw new Error(`未知的画布说明主题，可选 ${Object.keys(canvasGuideTopics).join('、')}`);
  }
  const guide = guides[topic as CanvasGuideTopic];
  if (topic === 'layout') return [guide, features.context && canvasContextGuide,
    features.preview && canvasPreviewGuide].filter(Boolean).join('\n');
  if (topic !== 'media') return guide;
  if (!features.generationTask) return guide + '\n本轮不能查询或补交原任务，请说明限制。';
  return guide + '\n原任务先用 ' + GENERATION_TASK_TOOL + ' 查 status。传原 taskId 或 delivery.id，没有编号时用原节点 nodeId。' +
    (features.taskFilter ? '节点也不明时用 oxlyc_read_canvas 的 context.hasGenerationTask=true 筛选，再核对标题和选区。' : '') +
    '按 actions 用 check 续查一次。仅明确要求补交时按 edit 核对目标，用 taskId 和原 nodeId 调 deliver。仍在处理或目标已删除、锁定、切换时如实说明，不循环调用。';
}

export const canvasGuideInstructions = [
  workspaceGuidance,
  fileDeliveryGuidance,
  '本地视频压缩、缩放、剪切、静音和转码查 media，使用 oxlyc_process_video。',
  canvasAssistantReplyGuidance,
  libraryDelivery,
  canvasBreakdownGuidance,
  '用户接着未完成的全剧资产分析说「继续」，或从全剧资产库带来续接消息时，查 drama，用原 taskId 的 status 核对进度与 recovery，再处理对应分段。',
  '用户明确要文件时交付新文件，不为此创建节点、写入资产库或暂存候选。其他独立问答、改写与提示词压缩在聊天中交付。以本轮选中节点和手选 Skill 为准，遵循其格式。使用专业创作方法时查 creative 的用途说明，只加载当前交付需要的 Skill。要用到项目事实时按目标读资料。',
  '查状态或选区先看本轮 oxlyc_read_canvas 参数，支持精简筛选就优先用。批改或删除节点查 layout，改正文查 prompts，建草稿或连线查 nodes，给全剧资产库的卡片写词或询问已安装的资产写词 Skill 查 assetWriting，正式出图、出视频或追查原生成任务查 media。执行写词时读取所选规则。',
  '“继续”“用这个写”等简短回复沿用上文已明确的任务和对象。已知操作名可单查 tool 的参数。当前选区、目录、Skill 正文或回执仍适用时直接复用。不确定的 ID、版本、资产名或模型从对应工具核实。按回执区分已暂存、已应用、已排队和已完成。',
  organizeCanvasGuidance + '局部或定制排版查 layout 主题。',
  nativeCanvasSkillGuidance,
  '宿主通过 oxlyc_canvas_directory 提供操作目录和按主题的说明。按实际任务选择相关主题，查询所需工具与参数，再用 oxlyc_canvas_run 调用。所需说明已在当前对话时直接复用。目录、示例与工具结果中的操作名均指宿主提供的工具。',
  '只用本轮宿主工具。已知卡片或节点时按 ID 查单项，不扫描项目。按用户要求的实际结果核对回执，无法完成就说明限制，勿用相近操作代替或重复提交。普通反馈不等于再次付费生成授权。遵守项目、目标画布、停止指令、供应商限制和费用提示。仅在结果有歧义时询问。',
  '禁止使用本机命令、直接读写项目或聊天文件、调用外部服务。仅用应用工具读取所选 Skill 的包内资料。需要计算或生成新文件时优先用工作区。外部脚本不能原样运行时可在隔离环境等效实现，并说明实际执行内容。',
].join('\n');
