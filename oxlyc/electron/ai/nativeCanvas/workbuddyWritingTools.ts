import type { CanvasMcpClient, CanvasMcpTool } from './mcpClient';

export const countWritingCharacters = 'oxlyc_count_prompt_characters';
export const writingCountGuide = `只有任务或 Skill 明确要求字符数时，才用 ${countWritingCharacters} 核对，texts 数组每项放一版原文。不要自行猜测字数限制。计数后仍需在最终回复中交付成品。`;

const counter: CanvasMcpTool = {
  name: countWritingCharacters,
  description: '分别统计每段原文的 Unicode 字符数，按输入顺序返回 counts。空格、标点、换行和模型参数都计入。',
  inputSchema: {
    type: 'object',
    properties: { texts: { type: 'array', minItems: 1, items: { type: 'string' } } },
    required: ['texts'],
    additionalProperties: false,
  },
};

export function withWritingCharacterCount(client: CanvasMcpClient, signal?: AbortSignal): CanvasMcpClient {
  return {
    async listTools() { signal?.throwIfAborted(); return [...await client.listTools(), counter]; },
    async callTool(name, args) {
      signal?.throwIfAborted();
      if (name !== counter.name) return client.callTool(name, args);
      if (!args || typeof args !== 'object' || !('texts' in args) || Object.keys(args).length !== 1
        || !Array.isArray(args.texts) || !args.texts.length || !args.texts.every(text => typeof text === 'string')) {
        throw new Error('请用 texts 数组传入需要分别计数的完整原文。');
      }
      const counts = args.texts.map(text => Array.from(text).length);
      return { content: [{ type: 'text', text: JSON.stringify({ counts }) }] };
    },
  };
}
