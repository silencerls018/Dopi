import type { CanvasMcpClient, CanvasMcpTool } from './mcpClient';

export const countWritingCharacters = 'oxlyc_count_prompt_characters';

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

export function withWritingCharacterCount(client: CanvasMcpClient): CanvasMcpClient {
  return {
    async listTools() { return [...await client.listTools(), counter]; },
    async callTool(name, args) {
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
