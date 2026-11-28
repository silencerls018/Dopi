// Display only: keep Hermes' durable failure boundary unchanged in storage and
// in the model transcript. Translate only its two exact known system notices.
const notices = new Map([
  ['Your request was not processed. Send it again if you still want me to carry it out.',
    '这次请求未能完成。若仍需要执行，请重新发送。'],
  ['This turn did not complete. Some actions may already have run; verify their effects before resending.',
    '这一轮未能完成。部分操作可能已执行，重新发送前请先核对实际结果。'],
]);

export function localizeTurnFailureNotice(text: string): string {
  return notices.get(text.trim()) || text;
}
