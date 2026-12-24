const zh = {
  loading: '正在读取模型配置…',
  scope: '本次引用', selection: '选中文字', scene: '本场', full: '全文', none: '未引用',
  selectSource: '选择一场，或在剧本中选中文字。', selectScript: '请先回到原文，再选择要修改的片段。',
  privacy: '只发送本次引用和要求。', count: '字', original: '原文', candidate: '修改建议', reviewResult: '编剧意见',
  tabs: '创作任务', polish: '润色', dialogue: '改对白', continue: '续写', review: '审读',
  note: '补充要求', directionExample: '例如，让他听起来像在告别，却不说再见。',
  empty: '从一句对白开始', emptyHelp: '写作和分场都能离线使用。只有点击生成才会把所选内容交给模型。',
  chooseModel: '选择文本模型', config: '连接文本模型', noModel: '生成改稿建议需要连接文本模型。',
  cost: '可能产生模型费用', submit: '生成建议', stop: '停止', writing: '正在起草…', fresh: '继续创作',
  copy: '复制', copied: '已复制', copyError: '自动复制失败，请手动选择文字复制。',
  apply: '采用', append: '追加', applied: '已写入剧本', undo: '撤销', undoFailed: '剧本已有新修改，请使用编辑器的撤销。',
  changed: '原稿或阅读范围已变化，可复制这版建议。', noChange: '原文无需改动。',
  copyOnly: '为保留原稿结构与格式，这版建议仅供复制。',
  failed: '没有收到完整的建议，请检查模型连接和篇幅。', stale: '当前项目或原文已变化，请重新选择。',
  modelLost: '原模型已不可用，请重新选择。', preview: '预览本次引用', dismiss: '关闭建议',
}

const en: typeof zh = {
  loading: 'Loading text models…',
  scope: 'Source', selection: 'Selection', scene: 'Scene', full: 'Full script', none: 'None',
  selectSource: 'Choose a scene or select some script text.', selectScript: 'Return to the script to choose a passage.',
  privacy: 'Only the source and your request are sent.', count: 'chars', original: 'Original', candidate: 'Draft', reviewResult: 'Script notes',
  tabs: 'Writing task', polish: 'Polish', dialogue: 'Dialogue', continue: 'Continue', review: 'Review',
  note: 'Direction', directionExample: 'Let it sound like a farewell without saying goodbye.',
  empty: 'Start with a line', emptyHelp: 'Writing and scene detection work offline. Your source goes to the model only when you request a draft.',
  chooseModel: 'Choose a text model', config: 'Connect a text model', noModel: 'Connect a text model for suggestions.',
  cost: 'Model charges may apply', submit: 'Get a draft', stop: 'Stop', writing: 'Drafting…', fresh: 'Keep writing',
  copy: 'Copy', copied: 'Copied', copyError: 'Copy failed. Select the text and copy it manually.',
  apply: 'Apply', append: 'Append', applied: 'Added to script', undo: 'Undo', undoFailed: 'The script has changed. Use Undo in the editor.',
  changed: 'Your script or view has changed. You can still copy this draft.', noChange: 'The draft matches your source.',
  copyOnly: 'Copy this draft manually to preserve the original layout and formatting.',
  failed: 'No complete draft received. Check the connection and passage length.', stale: 'The project or script has changed. Select the source again.',
  modelLost: 'Your model is unavailable. Choose another.', preview: 'Preview source', dismiss: 'Close draft',
}

export const writerStrings = { en, zh }
export type WriterStrings = typeof zh
