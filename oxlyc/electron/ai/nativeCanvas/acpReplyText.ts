/** ACP chat streams contain all visible messages. Drama tasks consume the final assistant message. */
export class AcpReplyText {
  text = '';
  receivedCharacters = 0;
  private messageId?: string;

  constructor(private readonly finalMessageOnly: boolean) {}

  append(delta: string, messageId: unknown): void {
    if (this.finalMessageOnly && typeof messageId === 'string' && messageId) {
      if (this.messageId && messageId !== this.messageId) this.text = '';
      this.messageId = messageId;
    }
    this.text += delta;
    this.receivedCharacters += delta.length;
  }

  startTool(): void {
    if (!this.finalMessageOnly) return;
    this.text = '';
    this.messageId = undefined;
  }
}
