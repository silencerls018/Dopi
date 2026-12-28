import { blockingContinuityGuidance } from './blockingLineArt'
import { shotDiagramWritingGuidance } from './shotDiagramInstruction'

export const shotBlockingScopeGuidance = '站位图默认不制作。分镜、写提示词、建节点或生成视频时，直接完成用户要的内容。多人走位、镜头接戏也不用补图或询问是否需要站位图。用户只要站位说明或绘图提示词时，只交付文字。已选中作为本镜输入的参考图照常使用。只有用户明确要求画站位图或改图时才启动制图。站位专项操作说明可通过 oxlyc_scene_blocking 的 sources 读取。'

/** Shared by native canvas agents, Hermes and the project BOT. */
export const shotBlockingPreparationGuidance = '用户要求生成站位图时，按剧本动作定入画者。oxlyc_scene_blocking read 传 roleIds 取 penColors。绘图词和逐镜 cue 沿用姓名与固定线色、相对地标的位置和朝向。空镜只画场地。' +
  '查目录和 shotBlockingModelPreferences。本机分别记住首图和垫图选择，跨画布沿用 selected 的 vendor/modelKey；unavailable 或缺少的阶段须选择，明确更换时只更新该阶段。首图 imageTaskKinds 须含 text_to_image，垫图须含 image_edit。只列当前目录中该阶段有 shotBlockingChoices 的已连接 API 或平台模型，显示供应商和模型名。只有一项也等用户选择。没有候选时直接说明当前没有支持该阶段的已连接生图模型。只问怎么选时举例“首图用［模型名］”；只问有哪些模型时按阶段列出。要求先选或阶段未定，发选择卡并等回复。' +
  '首次放图前说明所选模型。新空间做首图；移位用前一镜已选的真实成图作唯一底图编辑；原位直接复用同一文件，免选模型。已确认的阶段无需再问。' +
  '交付或复用后核对本镜视频的原生 @ 图片、人物（线色）、位置和朝向。首尾同图用一次。站位按原文并入[场景与动作连续性]，缺段保留站位说明。镜号和同步状态留在画布。见图核对差异，未见图说明依据调度记录。'

/** Read through the blocking tool when the user specifically requests diagram work. */
export const canvasShotBlockingDrawingGuidance = [
  '以下步骤仅用于用户明确要求制作、修改或复用站位图。本次只要文字时交付文字。画布助手使用 oxlyc_scene_canvas，项目 BOT 使用其 oxlyc_shot_blocking 工具。',
  blockingContinuityGuidance,
  shotBlockingPreparationGuidance,
  shotDiagramWritingGuidance,
  '已有[场景与动作连续性]时，按「开场状态」「空间与朝向」「动作连续性」「结束状态」原文确定出场时点、动作和道具状态。中途入画的人从出场时定位。将相对地标的站位和朝向并入「空间与朝向」，移动后的落点并入「结束状态」，只补缺失信息。没有连续性段时把位置与朝向写在本镜站位说明中。只在站位图小节保留原生 @ 图片、线色与姓名对照和辅助标记禁止入画说明。只有文字时，省略图片标题和 @ 图片引用。核对工具回写，避免重复追加。',
  '站位模型选择卡用 oxlyc_ask_user，传 question 和 shotModelPicker，phase 为 initial（首图）或 edit（垫图改图）。用户说“让我选”“直接列出所有”时立即发对应阶段的完整可点击目录。在 includeVendors 或 excludeVendors 传用户明确指定或排除的目录 vendor，沿用前文筛选。宿主用 shotBlockingChoices.initial 或 shotBlockingChoices.edit 构建真实选项。筛选只影响展示，发卡后结束本轮等用户选择。',
  '逐镜新图和改图先取 oxlyc_list_models 的同一条记录，将其中 vendor、modelKey 原样用于 place 草稿与后续 generate，避免同名模型落到另一家。免费复用只指定来源镜。',
  '直接按镜头提示和剧本制作站位图，视频尚未生成、正在生成或已经生成均可照常建图、出图和复用。cueWriteBlockReason 只影响视频节点的站位回写。place 返回 deferredVideoSync 时，使用已就位的图片节点继续制图。需要前镜底图时核对前镜的站位图片。',
  '用户明确要求按镜头制作站位图时，在同一轮按剧本空间顺序完成指定范围。用 oxlyc_list_models 核对项目可用图片模型。从本机记录取该阶段的用户选择，并与当前目录核对。每镜都绑定本镜 blockingForVideoNodeId。人物进出或换位时，place 传 baseBlockingFromVideoNodeId=前镜视频ID，prompt 只写空间改动；位置未变时传 reuseBlockingFromVideoNodeId=前镜视频ID，直接复用已交付文件，跳过本镜 generate。跨场、换地点或跳时按剧本重新判断。节点号本身不决定先后。',
  '可先把同场各镜一次 place 成草稿。根据剧本确定此刻与哪个同场镜头相接，即使镜号倒序也按动作排。首图以后逐镜填改图或复用来源；仅在剧本确实切到独立新空间时，才填 newBlockingSpace 说明具体场地。重新生成也保留这些来源关系。先核实前镜正式结果，再用相同 key、视频 ID 和来源字段重放下游 place，拿到现成复用结果或已绑定底图的编辑节点，再生成需要付费的镜。重试时从 list 的 blockingImages 和原回执接续，已交付及已复用项直接计入完成。逐镜用 shotBlockingEndpoints 的 startVideoId、endVideoId 绑定实际端点；两端相同共用一张图，缺图端填 null 和 note。认取助手工具回写的原生图片 @、对应普通参考连线与编号，成片保留角色原造型。',
  '逐镜 place 时，绘图词和 shotBlockingCue.actors 用同一份人物调度，每人传 name、color、position、facing，真实走位才补 endPosition。镜内切换空间时用 appliesTo 指明此图适用的时刻；空镜传 shotBlockingCue:{actors:[]}。视频的首帧、尾帧槽留给用户指定的实际画面。站位图只指导位置、朝向和移动，成片沿用角色造型与分镜机位。',
  '用户要求逐场、逐视频制作站位图片节点时，先用 oxlyc_scene_canvas list。指定“某场之后”用 afterScene，起点场排除；按 nextOffset 读完范围，再逐个 scene 列镜头。按目标画布和视频 ID 处理正式及手建镜头。sourceCopyOf 指向已核对的来源副本，review 项先对照目标与来源的原文及手改。用 blockingImages 找已有图与未完成任务。',
  '每个视频用 oxlyc_read_canvas 读完整镜头正文。用本场剧本、相邻动作、已确认站位及明确的既有图核对入画者、位置、朝向和空间地标。用 oxlyc_scene_blocking 读取能精确匹配的剧本场次和已有方案；新增场 01A 等保留字母，缺少同场库记录时直接以当前镜头剧本原文为依据。按该镜的关键时刻写单幅 45° 斜俯拍站位线稿，场地用灰线，人物沿用角色线色并标名，明确区分剧本依据与推定的左右位置。跳时或换地点分别说明适用时刻，保留角色在该时刻的姓名。空镜只画空间地标。',
  '用 oxlyc_scene_canvas place 指定实际目标画布，每镜一条 kind=image 草稿，blockingForVideoNodeId 传原视频 ID，key 用 shot-blocking: 加视频 ID，title 用用户指定名称（如“站位”），prompt 填该镜绘图词。只为新空间首图和底图已绑定的改图调用 oxlyc_generate，传返回的图片 nodeId、原 targetCanvasId、blockingForVideoNodeId、intent=image、vendor、modelKey 和 params 并核对交付。按该模型支持的参数和用户要求建稿，生成时沿用同档设置。有待恢复的任务按原任务回执继续。按场回报新图、改图、复用、待处理和失败数。',
].join('\n')
