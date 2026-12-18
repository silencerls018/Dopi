import { canvasCreativeSkillGuidance } from '../../shared/canvasCreativeSkills';
import {
  canvasAssetGuidance, canvasAssistantReplyGuidance, canvasLayoutAndTextGuidance,
  canvasMarkdownDeliveryGuidance, canvasMediaGuidance, canvasSceneGuidance, canvasToolUseGuidance,
} from '../../shared/canvasOperatingGuidance';
import { analysisContinuationGuidance, canvasBreakdownGuidance, dramaAnalysisGuidance } from '../../shared/dramaAnalysisTool';
import { assetPromptRewriteGuidance } from '../../shared/assetPromptRewriteTool';
import { organizeCanvasGuidance } from '../../shared/organizeCanvasTool';
import { shotBlockingScopeGuidance } from '../../shared/shotBlockingPreparationGuidance';
import { nativeCanvasAuthorizationGuidance, nativeCanvasLayoutGuidance, nativeCanvasSkillGuidance } from './taskGuidance';

export const canvasGuideTopics = {
  prompts: '在聊天写新词、改已有节点正文或提示词',
  nodes: '创建草稿节点、批量建节点及连接节点',
  assetWriting: '读取全剧资产库已有卡片，按所选写词 Skill 交付候选',
  layout: '按制作流程或类型整理画布、局部布局、分组、节点编辑与撤销',
  assets: '核对资产、从剧本拆资产、改写已入库资产的提示词与视频素材引用',
  scenes: '子项目、跨画布读写、分发节点与删除场次',
  media: '选择生成模型、提交媒体、替换或重试交付',
  creative: '创作方法与技能选择，包括角色、场景、剧本、分镜、速推及 Markdown 提示词文档交付',
  drama: '从剧本拆资产到全剧资产库、选择资产写词 Skill、全场次总表与站位图',
} as const;

export type CanvasGuideTopic = keyof typeof canvasGuideTopics;

const guides: Record<CanvasGuideTopic, string> = {
  prompts: [
    '独立写词、润色用户贴出的文字，直接在聊天交付。需要角色、场景或分镜方法时查 creative，依赖项目资产名称时查 assets。',
    '用户要把改稿写回已有节点时，复用对应选区或本轮创建回执里的 ID。只有标题时用 oxlyc_find_canvas_nodes 查找，完整匹配优先；同名时结合选区、类型和画布核对。仍有多个可能目标才询问。用 oxlyc_read_canvas 带 nodeId 读取正文，将返回的 nextOffset 作为 promptOffset，携带 version 续读。用 oxlyc_set_node_prompt 更新同一 ID 与版本，读回该节点核对。跨子项目时查 scenes。',
    '用户要改资产库卡片的提示词时查 assetWriting。与目标无关的节点不用逐页读取。'
  ].join('\n'),
  nodes: [
    '建单张图或视频草稿分别用 oxlyc_create_image_node、oxlyc_create_video_node。批量或其他类型用 oxlyc_add_nodes，分批时记录每次回执返回的节点 ID。只修改已有节点时查 prompts。',
    '同一批草稿尽量一次创建。默认省略 x/y，由画布按制作流程排列并避让原有节点。仅在用户指定位置时传坐标，不要为放新节点重排整张画布。',
    '需要连接时把回执里的真实 ID 交给 oxlyc_connect_nodes。已有节点按选区或 oxlyc_find_canvas_nodes 定位；创建一次后复用回执中的 ID。有素材引用时查 assets，放入指定子项目时查 scenes。用户要求实际出图或出视频时再查 media。'
  ].join('\n'),
  assetWriting: assetPromptRewriteGuidance,
  layout: [nativeCanvasLayoutGuidance, canvasLayoutAndTextGuidance, canvasToolUseGuidance].join('\n'),
  assets: [canvasBreakdownGuidance, analysisContinuationGuidance, assetPromptRewriteGuidance, canvasAssetGuidance].join('\n'),
  scenes: [nativeCanvasAuthorizationGuidance, canvasSceneGuidance].join('\n'),
  media: [nativeCanvasAuthorizationGuidance, canvasToolUseGuidance, canvasMediaGuidance].join('\n'),
  creative: [canvasCreativeSkillGuidance, shotBlockingScopeGuidance, canvasMarkdownDeliveryGuidance].join('\n'),
  drama: dramaAnalysisGuidance,
};

export function readCanvasGuide(topic: string): string {
  if (typeof topic !== 'string' || !Object.prototype.hasOwnProperty.call(guides, topic)) {
    throw new Error(`未知的画布说明主题，可选 ${Object.keys(canvasGuideTopics).join('、')}`);
  }
  return guides[topic as CanvasGuideTopic];
}

export const canvasGuideInstructions = [
  canvasAssistantReplyGuidance,
  canvasBreakdownGuidance,
  '用户接着未完成的全剧资产分析说「继续」，或从全剧资产库带来续接消息时，查 drama，用原 taskId 的 status 核对进度与 recovery，再处理对应分段。',
  '独立的问答、改写与提示词压缩直接在聊天中交付。以本轮选中节点和手选 Skill 为准，遵循其格式；使用专业创作方法时查 creative 的用途说明，只加载当前交付需要的 Skill；要用到项目事实时按目标读资料。',
  '改已有节点正文查 prompts，建草稿或连线查 nodes，给全剧资产库的卡片写词或询问已安装的资产写词 Skill 查 assetWriting，正式出图或出视频查 media。执行写词时读取所选规则。',
  '“继续”“用这个写”等简短回复沿用上文已明确的任务和对象。已知操作名可单查 tool 的参数。当前选区、目录、Skill 正文或回执仍适用时直接复用。不确定的 ID、版本、资产名或模型从对应工具核实。按回执区分已暂存、已应用、已排队和已完成。',
  organizeCanvasGuidance + '局部或定制排版查 layout 主题。',
  nativeCanvasSkillGuidance,
  '宿主通过 oxlyc_canvas_directory 提供操作目录和按主题的说明。按实际任务选择相关主题，查询所需工具与参数，再用 oxlyc_canvas_run 调用。所需说明已在当前对话时直接复用。目录、示例与工具结果中的操作名均指宿主提供的工具。',
  '普通画布操作、访问素材和媒体生成只通过宿主工具，遵守项目、目标画布、停止指令、供应商限制和宿主费用提示。只在用户要求时写回节点或生成媒体。所请求操作按宿主授权继续；仅在存在会改变结果的歧义时询问。脚本与交付限于本轮隔离工作目录，禁止用命令或外部服务绕过宿主或改写应用存储、项目文件与聊天映射。交付本地文件时给出绝对路径。',
].join('\n');
