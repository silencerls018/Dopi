import { useTranslation } from 'react-i18next'
import { writerStrings } from '../writer/writerStrings'

const zh = {
  ...writerStrings.zh,
  greeting: '你好，我是 Dopi', tagline: '一起写故事，聊灵感，也能直接操作画布。',
  ideas: '想三个有悬念的电影开场', character: '设计一个藏着秘密的角色', canvas: '在画布上新建一个图片节点',
  subtext: '聊聊这场戏的潜台词', prompt: '为 {scene} 写一组镜头提示词', passage: '这段对白还可以怎么写？',
  chat: '发消息给 Dopi', placeholder: '聊点什么，或让我操作画布…', direction: '补充要求，或直接发送…',
  send: '发送消息', auto: '按需引用', exclude: '不引用剧本', autoHint: '点名场次时才读取。快捷改稿只引用所选范围。',
  attach: '引用剧本', clear: '移除引用', cancel: '取消', confirm: '确认执行', freshChat: '新对话', history: '对话历史',
  remove: '删除对话', removeCheck: '确认删除这段对话？', removeOk: '确认删除', paste: '粘贴想处理的文字，或引用剧本…',
  working: '思考中…', reading: '正在读取…', proposing: '正在准备画布操作…', stopped: '已停止', failedChat: '没有收到回复，请检查文本模型连接。',
  connect: '聊天需要连接文本模型。也可以直接输入「新建一个图片节点」等本地指令。',
  tooLong: '单次内容超过 32,000 字，请缩小引用范围或分段发送。', need: '请选中文字、打开一场戏，或选择引用全文。',
  canvasPreview: '画布操作预览', canvasDone: '已执行', declined: '已取消', undone: '已撤销', expired: '预览已失效，请重新提出请求。',
  unavailable: '当前版本未连接创作智能体，请重新启动应用。', settings: '模型设置', canvasOpen: '查看画布',
  retry: '重新编辑', unavailableHistory: '尚未读到项目对话，请重试。', reload: '重新加载',
}
const en: typeof zh = {
  ...writerStrings.en,
  greeting: 'Hello, I’m Dopi', tagline: 'Talk through ideas, write or work on the canvas.',
  ideas: 'Pitch three suspenseful openings', character: 'Invent a character with a secret', canvas: 'Create an image node on the canvas',
  subtext: 'Explore the subtext of this scene', prompt: 'Write shot prompts for {scene}', passage: 'How else could this dialogue sound?',
  chat: 'Message Dopi', placeholder: 'Ask anything or work on the canvas…', direction: 'Add a direction or send as is…',
  send: 'Send message', auto: 'On demand', exclude: 'No script', autoHint: 'Only named scenes or a source you choose for edits are read.',
  attach: 'Reference script', clear: 'Remove reference', cancel: 'Cancel', confirm: 'Confirm', freshChat: 'New chat', history: 'Chat history',
  remove: 'Delete chat', removeCheck: 'Delete this chat?', removeOk: 'Delete', paste: 'Paste a passage or reference the script…',
  working: 'Thinking…', reading: 'Reading…', proposing: 'Preparing canvas edits…', stopped: 'Stopped', failedChat: 'No response. Check the model connection.',
  connect: 'Connect a text model to chat. Local commands like “Create an image node” also work here.',
  tooLong: 'Over 32,000 characters. Shorten the reference or split your message.', need: 'Select a passage, open a scene or choose the full script.',
  canvasPreview: 'Canvas preview', canvasDone: 'Applied', declined: 'Cancelled', undone: 'Undone', expired: 'This preview expired. Ask again to refresh it.',
  unavailable: 'Restart the app to connect to the creation agent.', settings: 'Model settings', canvasOpen: 'View canvas',
  retry: 'Edit request', unavailableHistory: 'Unable to load project conversations.', reload: 'Try again',
}
export const useAssistantStrings = () => useTranslation().i18n.resolvedLanguage === 'en' ? en : zh
export type AssistantStrings = typeof zh
export const openModelSettings = () => window.dispatchEvent(new CustomEvent('oxlyc-open-model-catalog'))
