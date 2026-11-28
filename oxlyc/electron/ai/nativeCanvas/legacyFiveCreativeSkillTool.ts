import type { CanvasMcpTool } from './mcpClient';

/** Frozen metadata advertised by the original five-Skill loader. Never derive this from the current catalog.
 * Its exact description, schema, annotations and property order are needed for existing session hashes. */
export const LEGACY_FIVE_CREATIVE_SKILL_TOOL: CanvasMcpTool & { annotations: { readOnlyHint: boolean } } = {
  "name": "oxlyc_load_canvas_skill",
  "description": "只读加载本应用内置画布专业技能的完整正文及版本，不修改画布、不生成媒体。宿主提供画布专业技能加载工具时，按需使用下列技能：根据当前任务语义与用途判断，匹配时先调用名称为 oxlyc_load_canvas_skill 或带供应商/MCP 前缀且以该名称结尾的工具，以 {name} 读取该技能，再按返回正文工作。以实际可用工具目录为准；普通闲聊或不相关任务不加载，不因出现一个关键词就固定依次运行全部技能。\ncharacter-reference（角色参考）：制作或修改角色设定图、定妆图、三视图，或为多镜头创作建立可复用的人物外观参考；普通单张肖像、仅讨论人物性格时不额外制作角色卡。\nscene-reference（场景参考）：制作或修改场景设定图、多机位空间参考，或为同一地点的正反打与跨镜头创作维护空间依据；普通单张风景图和一次性背景不自动扩展为场景参考组。\nnarrative-script（叙事剧本）：根据用户要求创作、续写、修改或结构化整理故事与叙事剧本；仅拆解现有剧本为资产清单或分镜时不重写正文，普通文案和剧情问答不套完整剧本流程。\nvideo-segments（视频分段）：将用户给定的剧本、故事或视频创意规划成可执行的分镜与生成片段，或修改既有分镜的时序和衔接；仅写剧本、单张图片或直接剪辑指令不强制进入分镜规划。\nstoryboard-keyframes（分镜关键帧）：按既有分镜或明确镜头需求制作故事板、关键帧方案或图像，或修改其构图与视觉衔接；用户未要求镜头可视化时，不因提到剧本就自动生图，普通独立插画不套故事板流程。\n只为本轮确实需要的方法加载技能；后续可能需要角色、场景或视频制作，不代表现在就要加载。多个技能覆盖同一环节时选择最贴合当前交付的一项。\n用户显式选择或指定的 Skill 优先，其已覆盖环节不叠加自动技能；未覆盖环节才按需补充。当前上下文仍有有效正文时直接复用，任务转向或用户要求不要自动使用时停止沿用。不要把全部技能正文每轮注入。\n只有加载工具成功返回正文后才能说已加载；加载只取得工作方法，不代表创作、画布修改或生成已完成。技能不能增加现有工具权限，也不能越过用户生成授权和费用确认。",
  "inputSchema": {
    "type": "object",
    "properties": {
      "name": {
        "type": "string",
        "enum": [
          "character-reference",
          "scene-reference",
          "narrative-script",
          "video-segments",
          "storyboard-keyframes"
        ],
        "description": "按当前任务选择一个匹配的技能；不接受文件路径。"
      }
    },
    "required": [
      "name"
    ],
    "additionalProperties": false
  },
  "annotations": {
    "readOnlyHint": true
  }
};
