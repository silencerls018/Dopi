import { parseModelToolOutput } from './modelToolProtocol';
import { toolAlias, type ChatTool, type ChatToolCall } from './toolBridge';

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

type Batch = { calls: ChatToolCall[]; requiresRestart: boolean };

/** Collect the WHOLE model message, independent of MCP arrival timing. Original
 * names require a restart; aliases can resume through the inert live bridge. */
export class OriginalToolProposalReader {
  private readonly names = new Map<string, { original: string; restart: boolean }>();
  private readonly blocks = new Map<number, { name: string; input: unknown; partial: string }>();
  private batch: Batch = { calls: [], requiresRestart: false };
  private streaming = false;
  private emitted = false;
  constructor(private readonly tools: ChatTool[]) {
    for (const tool of tools) {
      this.names.set(tool.function.name, { original: tool.function.name, restart: true });
      this.names.set(`mcp__hermes__${toolAlias(tool.function.name)}`, { original: tool.function.name, restart: false });
    }
  }

  private append(name: string, input: unknown) {
    const mapped = this.names.get(name);
    if (!mapped) return;
    this.batch.calls.push(...parseModelToolOutput({ content: '', tool_calls: [{ name: mapped.original, arguments: input }] },
      { tools: this.tools, required: true }, 'Qoder').calls);
    this.batch.requiresRestart ||= mapped.restart;
  }

  private complete(): Batch | undefined {
    if (this.emitted) return;
    if (this.blocks.size) throw new Error('Qoder 工具参数未完整结束；未交给 Hermes 执行');
    this.emitted = true;
    if (this.batch.calls.length) return this.batch;
  }

  read(line: string): Batch | undefined {
    let frame: unknown;
    try { frame = JSON.parse(line); } catch { return; }
    return this.readFrame(frame);
  }

  readFrame(frame: unknown): Batch | undefined {
    if (!object(frame)) return;
    if (frame.type === 'stream_event' && object(frame.event)) {
      const event = frame.event;
      if (event.type === 'message_start') {
        if (!this.emitted && (this.blocks.size || this.batch.calls.length)) throw new Error('Qoder 工具批次缺少消息结束标记');
        this.blocks.clear(); this.batch = { calls: [], requiresRestart: false };
        this.streaming = true; this.emitted = false; return;
      }
      if (event.type === 'message_stop' || (event.type === 'message_delta' && object(event.delta) && event.delta.stop_reason)) return this.complete();
      if (typeof event.index !== 'number') return;
      if (event.type === 'content_block_start' && object(event.content_block)) {
        this.streaming = true;
        const block = event.content_block;
        if (block.type === 'tool_use' && typeof block.name === 'string' && this.names.has(block.name)) {
          this.blocks.set(event.index, { name: block.name, input: block.input, partial: '' });
        }
      } else if (event.type === 'content_block_delta' && object(event.delta) && event.delta.type === 'input_json_delta') {
        const block = this.blocks.get(event.index);
        if (block && typeof event.delta.partial_json === 'string') {
          block.partial += event.delta.partial_json;
          if (block.partial.length > 8 * 1024 * 1024) throw new Error('Qoder 工具参数过大；未交给 Hermes 执行');
        }
      } else if (event.type === 'content_block_stop') {
        const block = this.blocks.get(event.index);
        if (!block) return;
        this.blocks.delete(event.index);
        let input = block.input;
        if (block.partial) {
          try { input = JSON.parse(block.partial); }
          catch { throw new Error('Qoder 工具参数不是有效 JSON；未交给 Hermes 执行'); }
        }
        this.append(block.name, input);
      }
    } else if (frame.type === 'assistant' && object(frame.message) && Array.isArray(frame.message.content)) {
      // With partial messages enabled, assistant snapshots can arrive between
      // blocks. Only message_stop/message_delta defines the end of that batch.
      if (this.streaming) return;
      this.batch = { calls: [], requiresRestart: false }; this.emitted = false;
      for (const item of frame.message.content) {
        if (object(item) && item.type === 'tool_use' && typeof item.name === 'string') this.append(item.name, item.input);
      }
      return this.complete();
    } else if (frame.type === 'result' && !this.emitted && (this.blocks.size || this.batch.calls.length)) {
      throw new Error('Qoder 工具批次缺少消息结束标记；未交给 Hermes 执行');
    }
  }
}
