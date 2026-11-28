import { archiveDirectorInput } from '../capabilityCore/crewHandoff';

/** Page data only. The native BOT retains its own skill, model and workflow. */
export type CreationBotInput = { label: string; text: string; history?: string };

export function withCreationBotInput(directory: string, sessionId: string, prompt: string, value: unknown): string {
  if (value === undefined) return prompt;
  const input = value as CreationBotInput | null;
  if (!input || typeof input.label !== 'string' || input.label.length > 1000
    || typeof input.text !== 'string' || input.text.length > 2_000_000
    || (input.history !== undefined && (typeof input.history !== 'string' || input.history.length > 200_000))) {
    throw new Error('当前页面上下文无效，消息尚未发送。请重新打开创作区。');
  }
  const source = archiveDirectorInput(directory, sessionId, input.text);
  const context = [
    source ? `当前页面：${input.label}\n本轮原文快照（项目内相对路径）：${source}\n\n${input.text}` : '',
    input.history ? `此前创作区聊天记录（供理解已有讨论；本轮要求以消息正文为准）：\n${input.history}` : '',
  ].filter(Boolean).join('\n\n');
  return context ? `${prompt}\n\n--- Attached Context ---\n${context}` : prompt;
}
