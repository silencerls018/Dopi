import { getUiTextLocale } from '../../../../electron/i18n/uiText'
import { PENDING_FILE_REPLY } from '../../../../electron/shared/assistantFiles'

// Receipts and earlier Dopi conversations use stable source strings. Localize
// the known host fields at rendering time, never the model response, prompt,
// filename, card or user-supplied node title.
const english: Record<string, string> = {
  '核对操作范围': 'Check scope',
  '正在思考': 'Thinking',
  '正在准备回复': 'Preparing a reply',
  '正在调用画布工具': 'Running canvas tools',
  '正在整理场次画布': 'Organizing scene canvases',
  '正在核对视频引用的项目资产': 'Checking video references',
  '正在读取当前画布': 'Reading this canvas',
  '正在查看可用模型': 'Checking available models',
  '正在添加画布节点': 'Adding canvas nodes',
  '正在整理素材分组': 'Organizing asset groups',
  '正在创建图片节点': 'Creating an image node',
  '正在创建视频节点': 'Creating a video node',
  '正在连接画布节点': 'Connecting canvas nodes',
  '正在修改节点提示词': 'Editing the node prompt',
  '正在删除画布节点': 'Deleting canvas nodes',
  '正在核对子项目删除清单': 'Reviewing subprojects to delete',
  '正在修改当前画布': 'Editing this canvas',
  '正在调整当前画布': 'Adjusting this canvas',
  '正在处理媒体生成任务': 'Generating media',
  '正在操作当前画布': 'Working on this canvas',
  '豆包 正在读取 Skill 参考资料': 'Doubao is reading skill references',
  '本机未找到原写词会话，正在为当前项目重新建立会话': 'Original prompt chat unavailable. Starting a new chat for this project.',
  '本轮无法使用该附件。': 'This attachment is unavailable for this turn.',
  '逐场人物站位': 'Plan scene blocking',
  '全剧资产分析': 'Analyze project assets',
  '改写已有资产提示词': 'Revise asset prompts',
  '查询可用模型': 'List available models',
  '读取画布': 'Read canvas',
  '核对视频引用的项目资产': 'Check video references',
  '管理子项目画布': 'Manage subproject canvases',
  '批量删除子项目': 'Delete subprojects',
  '读取专业技能': 'Read skill',
  '读取聊天附件': 'Read attachments',
  '处理工作区文件': 'Process workspace files',
  '处理视频': 'Process video',
  '生成文件': 'Create file',
  '安装 Skill': 'Install skill',
  '等待你的选择': 'Waiting for your choice',
  '创建画布节点': 'Create nodes',
  '整理资产分组': 'Organize asset groups',
  '连接画布节点': 'Connect nodes',
  '更新节点内容': 'Update node content',
  '删除画布节点': 'Delete nodes',
  '编辑画布': 'Edit canvas',
  '调整画布': 'Adjust canvas',
  '生成素材': 'Generate assets',
  '查询原生成任务': 'Check original task',
  '操作画布': 'Canvas action',
  '预览画布修改': 'Preview canvas changes',
  '预览删除影响': 'Preview deletion',
  '补交已生成的结果': 'Deliver existing result',
  '找回原任务结果': 'Recover original result',
  '查看临时草稿': 'List temporary drafts',
  '导入工作副本': 'Import working copy',
  '写入临时草稿': 'Write temporary draft',
  '读取临时草稿': 'Read temporary draft',
  '处理工作区数据': 'Process workspace data',
  '移动临时草稿': 'Move temporary draft',
  '移除临时草稿': 'Remove temporary draft',
  '导出文件到项目': 'Export file to project',
  '切换画布分类': 'Switch canvas category',
  '读取画布分类': 'Read canvas categories',
  '选择画布节点': 'Select nodes',
  '查看画布视野': 'Inspect canvas view',
  '调整画布视野': 'Adjust canvas view',
  '查询站位场次': 'List scenes with blocking',
  '读取场次站位': 'Read scene blocking',
  '保存场次站位': 'Save scene blocking',
  '放置场次站位图节点': 'Place scene blocking nodes',
  '查询子项目画布': 'List subproject canvases',
  '放置逐镜站位图节点': 'Place shot blocking nodes',
  '放置子项目画布节点': 'Place subproject nodes',
  '按名称查找画布节点': 'Find nodes by name',
  '启动剧本资产拆解': 'Start script breakdown',
  '将拆解清单加入全剧资产库': 'Add breakdown to project asset library',
  '核对全剧资产缺图': 'Check for missing asset images',
  '查询拆解进度': 'Check breakdown progress',
  '读取待拆分段': 'Read next segment',
  '读取已保存的分段稿': 'Read saved segment',
  '核对分段剧本原文': 'Check original script segment',
  '读取拆解规则与资料': 'Read breakdown rules and materials',
  '提交分段修订稿': 'Submit segment revision',
  '提交分段工作稿': 'Submit segment draft',
  '核对待审核候选原文': 'Check candidate text',
  '核对已保存的写词成品': 'Check saved prompts',
  '核对指定资产卡的当前提示词': 'Read current card prompt',
  '修改指定资产卡的提示词': 'Update card prompt',
  '读取待写词的资产': 'Read assets needing prompts',
  '读取资产写词规则': 'Read asset prompt rules',
  '保存提示词候选': 'Save prompt candidates',
  '按制作流程整理画布': 'Organize canvas by workflow',
  '按类型整理画布': 'Organize canvas by type',
  '整理画布分组': 'Organize groups',
  '重命名分组': 'Rename group',
  '解除分组': 'Ungroup',
  '排列画布节点': 'Arrange nodes',
  '复制画布节点': 'Duplicate nodes',
  '更新画布节点': 'Update nodes',
  '断开节点连线': 'Disconnect nodes',
  '撤销画布操作': 'Undo canvas action',
  '重做画布操作': 'Redo canvas action',
  '其他项目': 'Another project',
  '其他画布': 'Another canvas',
  '原画布已移除': 'Original canvas removed',
  '素材已移除': 'Asset removed',
  '分组已移除': 'Group removed',
  '分组为空': 'Empty group',
  '场次画布已就绪': 'Scene canvases ready',
  '操作已取消': 'Action cancelled',
  '未产生修改': 'No changes',
  '等待选择站位图模型': 'Waiting for a blocking model',
  '等待回答选择卡': 'Waiting for a response',
  '找不到附件文件，请重新附加。': 'File not found. Attach it again.',
  '无法访问附件，请检查文件权限后重新附加。': 'Check file permissions and attach it again.',
  '不支持旧版 DOC 文件，请另存为 DOCX 或 PDF 后重新附加。': 'Save the DOC file as DOCX or PDF, then attach it again.',
  '无法提取文字。请检查文档是否加密或损坏，或转换为 DOCX 或文本版 PDF。': 'Can’t extract text. Check for encryption or damage, or convert to DOCX or a text PDF.',
  '当前连接只支持文本，请切换到支持图片的连接后重试。': 'This connection is text only. Switch to one that supports images.',
  '无法读取图片，请转为 PNG、JPEG 或 WebP 后重新附加。': 'Convert the image to PNG, JPEG or WebP, then attach it again.',
  '无法读取视频画面，请检查视频格式和文件是否完整。': 'Can’t read video frames. Check the format and file integrity.',
  '压缩包内找不到目标文件，请从压缩包的文件列表中重新选择。': 'File not found in the archive. Choose another entry.',
  '压缩包已加密，请解压后重新附加文件。': 'This archive is encrypted. Extract it and reattach the files.',
  '附件超出读取上限，请缩小或拆分文件后重新附加。': 'Attachment too large. Reduce or split it and attach again.',
  '附件读取超时，请减少读取范围或拆分文件后重试。': 'Reading timed out. Narrow the range or split the file and retry.',
  '附件读取失败，请检查文件后重新附加。': 'Read failed. Check the file and attach it again.',
  '助手尚未核实操作范围，这次操作未执行。': 'Scope unconfirmed. The action did not run.',
  '助手重复读取了同一段资料，Dopi 已停止重复读取。如需继续，请指出还要处理的段落。': 'Dopi stopped repeated reads of the same section. Specify another section to continue.',
  '这次已经选定全剧资产库，无需再次选择。可以在资产库查看拆解进度。': 'Project library selected. Check breakdown progress there.',
  '操作超出了本轮指定的节点范围。请确认画布和节点名称后再试。': 'Action outside the selected nodes. Check the canvas and node names.',
  '操作超出了本轮指定的范围。请确认画布和节点名称后再试。': 'Action outside this turn’s scope. Check the canvas and node names.',
  '本轮只查询原任务，未启动新任务。如需重新生成，请明确说明生成对象。': 'Only the original task was checked. Specify what to regenerate to start a new task.',
  '本轮只讨论方案或修改草稿，未写入画布。要保存改稿，请说明目标画布和节点名称。': 'Draft only. Specify the canvas and node to save changes.',
  '视频处理未完成，原文件已保留。': 'Video processing incomplete. Original kept.',
  '本轮未确认导出需求，未保存文件。': 'Export unconfirmed. No file saved.',
  '文件名或格式不受支持，请使用普通文件名，多个文件可打包为 ZIP。': 'Unsupported filename or format. Use a simple name or ZIP multiple files.',
  '本轮找不到指定草稿，请核对文件名。': 'Draft not found. Check the filename.',
  '单个文本文件不能超过 1 MiB，请拆分或打包为 ZIP。': 'Text files must be 1 MiB or less. Split the file or use ZIP.',
  '文件内容为空，未保存。': 'Empty file. Not saved.',
  'JSON 格式无效，未保存。': 'Invalid JSON. Not saved.',
  '字幕格式或时间码校验未通过，未保存。': 'Subtitle format or timing is invalid. Not saved.',
  '工作区操作未完成，请核对文件和操作要求。': 'Workspace action incomplete. Check the file and instructions.',
  '文件未能保存，请查看助手回复中的原因。': 'File not saved. See the assistant’s reply.',
  '操作未完成，请查看回复或画布中的说明': 'Action incomplete. Check the reply or canvas for details.',
  '未收到有效的视频保存回执。': 'Video save unconfirmed.',
  '未收到有效的文件保存回执。': 'File save unconfirmed.',
  'Skill 未安装成功，请查看具体原因。': 'Skill installation failed. Check the details.',
  '选择问题未能显示，请用文字回答': 'Could not show choices. Type your answer instead.',
  '已查询原任务，未重新生成。': 'Original task checked. Nothing was regenerated.',
  '素材已生成，画布交付待恢复；请勿重新生成': 'Asset generated. Canvas delivery pending. Do not regenerate.',
  '原订单已受理，可继续找回结果，请勿重复生成。': 'Original request accepted. Recover the result without regenerating.',
  '本次写入受阻，请核对目标节点状态。': 'Write blocked. Check the target node.',
  '目标节点已锁定，本批未写入。可以继续处理其他镜头。': 'Target locked. No changes saved. Other shots can proceed.',
  '目标节点有未完成的生成任务，本批未写入。请先核对该任务的状态。': 'Check the pending generation on the target node. No changes saved.',
  '等待选择全剧资产写词规则': 'Waiting for asset prompt rules',
  '尚未取得已完成的生成结果，请先在画布确认任务状态，避免重复生成': 'No completed result yet. Check the canvas before retrying.',
  '未核实子项目删除结果，请先核对项目。': 'Subproject deletion unconfirmed. Check the project.',
  '当前资产、写词规则或版本已变化，本次未写入。请重新读取同一资产。': 'Asset, rules or version changed. Nothing saved. Reload this asset.',
  '多张资产卡符合名称，等待确认目标。': 'Multiple matches. Confirm the target card.',
  '没有找到符合条件的资产卡。': 'No matching asset cards.',
  '没有找到可以核实的对应版本。': 'No matching version could be verified.',
  '未取得指定资产卡的保存回执。': 'Asset card save unconfirmed.',
  '未收到节点查找结果': 'No node search result received',
  '未收到当前项目的缺图清单，请在资产库核对。': 'Missing image list unavailable. Check the asset library.',
  '未收到对应清单的完整入库回执，请先核对全剧资产库。': 'Import unconfirmed. Check the project library.',
  '未收到全部新节点的回执，请先核对画布，避免重复创建。': 'Some new nodes are unconfirmed. Check the canvas before creating more.',
  '未核实结果节点，请先查看画布，避免重复操作。': 'Result node unconfirmed. Check the canvas before retrying.',
  '本次拆解成果已入库。': 'Breakdown added to the asset library.',
  '分析草稿待审核，可在全剧资产库直接建卡入库，提示词可留空，也可先补写。': 'Draft ready for review. Create cards in the project library now or write prompts first.',
  '工作稿已通过校验，待入库。请在全剧资产库预览并确认。': 'Draft validated. Preview and confirm in the project library.',
  '清单已保存，尚未入库。请在全剧资产库核对。': 'List saved but not imported. Check the project library.',
  '这份清单已入库，未重复添加。': 'This list is already in the library. No duplicate was added.',
  '文件已保存。': 'File saved.',
  '保存到项目': 'Save to project',
  '此步骤未能导出，文件已在后续步骤保存。': 'A later step saved this file.',
  '已停止，已完成的结果仍保留': 'Stopped. Completed results were kept.',
  '未收到完成回执，请查看画布确认': 'No completion receipt. Check the canvas.',
  '本轮执行未完成，请查看画布确认': 'This turn is incomplete. Check the canvas.',
  '个人桌面': 'Personal desktop',
  '你指的是哪张正式资产卡？': 'Which asset card do you mean?',
  '要在全剧资产库的哪张卡上设为定稿？': 'Which asset card should use this as the approved image?',
  '要在全剧资产库的哪张卡上添加候选图？': 'Which asset card should receive this candidate?',
  '画布节点现有提示词': 'Current node prompt',
  '当前画面实际出图用词': 'Prompt used for this image',
  '该版图片保存的修改词': 'Saved edit prompt',
  '该版图片在资产库的出图记录': 'Generation history for this version',
  '资产卡提示词': 'Asset card prompt',
  '原画布已切换，此操作需要在发起对话的画布中执行。': 'Canvas changed. Return to the original canvas to continue.',
  '企业 CLI': 'Enterprise CLI',
  '官方 CLI': 'Official CLI',
  '桌面版': 'Desktop',
  '豆包': 'Doubao',
  '豆包官方 CLI': 'Doubao Official CLI',
}

export function activityText(text: string): string {
  if (getUiTextLocale() !== 'en') return text
  if (Object.hasOwn(english, text)) return english[text]
  if (text.startsWith('已交稿 ')) {
    const [progress, ...details] = text.split(' · ')
    return [progress.replace(/^已交稿 (\d+) \/ (\d+) 段$/u, 'Segments submitted: $1 / $2'), ...details.map(activityText)].join(' · ')
  }
  return text
    .replace(/^所指资产卡「(.+)」(\[.+\])$/u, 'Asset card “$1” $2')
    .replace(/^将这张成图保存到「(.+)」并设为定稿$/u, 'Approve this image for “$1”')
    .replace(/^将这张成图保存到「(.+)」并添加候选图$/u, 'Save this image as a candidate for “$1”')
    .replace(/^(.+) 正在使用画布工具：(.+)$/u, 'Working on this canvas')
    .replace(/^正在核对本轮 (.+) 操作授权$/u, 'Checking permissions for $1')
    .replace(/^(.+) 正在思考$/u, '$1 is thinking')
    .replace(/^(.+) 正在准备回复$/u, '$1 is preparing a reply')
    .replace(/^(.+) 需要补充信息，请在聊天中说明$/u, '$1 needs more information. Reply in chat.')
    .replace(/^(.+) 正在执行：(.+)$/u, '$1 is running: $2')
    .replace(/^已创建子项目「(.+)」/u, 'Created subproject “$1”')
    .replace(/^已复用子项目「(.+)」/u, 'Reused subproject “$1”')
    .replace(/，已就位 (\d+) 个节点$/u, ' · Nodes placed: $1')
    .replace(/^站位图节点已就位，(\d+) 个视频节点的站位信息待同步。$/u, 'Blocking nodes ready. Video nodes awaiting sync: $1.')
    .replace(/^沿用 (\d+) 个场次画布$/u, 'Scene canvases reused: $1')
    .replace(/^沿用 (\d+) 个场次画布（(.+)）$/u, 'Scene canvases reused: $1 ($2)')
    .replace(/^已替换全剧资产，共 (\d+) 项。保留 (\d+) 张图。/u, 'Project assets replaced: $1. Images kept: $2.')
    .replace(/(\d+) 项未匹配，图片保留在备份。$/u, ' Unmatched assets: $1. Their images remain in the backup.')
    .replace(/^清单已保存，尚未入库。第 (.+) 场同号异名，请在资产库核对替换方式。$/u, 'List saved but not imported. Scene $1 has conflicting names. Review replacement options in the asset library.')
    .replace(/^已暂存 (\d+) 项候选提示词$/u, 'Prompt candidates saved: $1')
    .replace(/^找到 (\d+) 个匹配节点$/u, 'Matching nodes: $1')
    .replace(/^新增 (\d+) 条连线，跳过 (\d+) 条/u, 'New connections: $1. Skipped: $2')
    .replace(/^新增 (\d+) 条连线$/u, 'New connections: $1')
    .replace(/^需补图 (\d+) 项，尚未提交生成。$/u, 'Missing images: $1. Generation has not started.')
    .replace(/^已删除 (\d+) 个子项目，共 (\d+) 个节点$/u, 'Subprojects deleted: $1. Nodes removed: $2.')
    .replace(/^已入库，新增 (\d+) 项，全剧资产库共 (\d+) 项。/u, 'Added $1 assets. Library total: $2.')
    .replace(/其中 (\d+) 项身份待核对。$/u, ' Identities to check: $1.')
    .replace(/^已安装 Skill：(.+)；可在 Skill 菜单选择。$/u, 'Installed skill: $1. Select it in the skill menu.')
    .replace(/^已保存「(.+)」的资产卡提示词。$/u, 'Saved prompt for “$1”.')
    .replace(/^「(.+)」的资产卡提示词已与提交内容一致。$/u, 'The prompt for “$1” is already up to date.')
}

export function legacyWritingText(text: string) {
  if (getUiTextLocale() !== 'en') return text.replace('？', '？\n').replaceAll('、', '\n').replace('。请回复名称', '\n请回复名称')
  return text.replace('全剧资产使用哪套写词规则？', 'Which writing rule should apply to project assets?\n')
    .replaceAll('、', '\n').replace('。请回复名称，也可以回复「只拆清单」。', '\nReply with the name or request a list only.')
    .replace('。请回复名称。', '\nReply with the name.')
}

/** The attachment-only request is a protocol marker in stored messages and retries. */
export function attachmentRequestText(text: string, attachments?: readonly unknown[]) {
  return attachments?.length && getUiTextLocale() === 'en' && text === '请查看这些附件。' ? 'Please review the attachments.' : text
}

export function pendingReplyText(text: string) {
  return getUiTextLocale() === 'en' && text === PENDING_FILE_REPLY ? 'File not saved yet. Select “Save to project” on the draft card.' : text
}
