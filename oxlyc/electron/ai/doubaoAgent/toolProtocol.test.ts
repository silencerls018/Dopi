import { describe, expect, it } from 'vitest';
import { doubaoPrompt, parseDoubaoDecision, validateDoubaoMessages } from './toolProtocol';
const selection = { tools: [{ type: 'function' as const, function: { name: 'read_project', parameters: { type: 'object' } } }], required: true };
describe('Doubao decisions stay inside the caller tool contract', () => {
  it('accepts a proposal without executing or inventing its result', () => {
    const result = parseDoubaoDecision('{"content":"","tool_calls":[{"name":"read_project","arguments":{"path":"test"}}]}', selection);
    expect(result.calls).toHaveLength(1);
    expect(result.calls[0].function).toEqual({name:'read_project',arguments:'{"path":"test"}'});
    expect(result.content).toBe('');
    expect(doubaoPrompt('role', 'transcript', selection)).toContain('不要使用豆包自身的工具');
  });
  it.each(['plain text', 'null', '{"content":"done","tool_calls":[]}', '{"content":"","tool_calls":[{"name":"shell","arguments":{}}]}', '{"content":"","tool_calls":[{"name":"read_project","arguments":"bad"}]}'])('rejects invalid or unauthorized decisions: %s', text => {
    expect(() => parseDoubaoDecision(text, selection)).toThrow();
  });
  it('keeps ordinary text and completed tool continuations valid', () => {
    expect(parseDoubaoDecision('answer', {tools:[],required:false})).toEqual({content:'answer',calls:[]});
    expect(parseDoubaoDecision('{"content":"done","tool_calls":[]}', {...selection,required:false})).toEqual({content:'done',calls:[]});
  });
  it('accepts a single JSON code fence without accepting extra prose or empty decisions',()=>{
    const valid='{"content":"done","tool_calls":[]}';
    expect(parseDoubaoDecision('```json\n'+valid+'\n```',{...selection,required:false}).content).toBe('done');
    expect(()=>parseDoubaoDecision('Here is the result:\n```json\n'+valid+'\n```',{...selection,required:false})).toThrow();
    expect(()=>parseDoubaoDecision('{"content":" ","tool_calls":[]}',{...selection,required:false})).toThrow();
  });
  it('accepts text parts but rejects unsupported attachment content',()=>{
    expect(()=>validateDoubaoMessages([{content:[{type:'text',text:'hello'}]}])).not.toThrow();
    expect(()=>validateDoubaoMessages([{content:[{type:'input_audio',input_audio:{data:'fixture'}}]}])).toThrow('只支持文本');
  });
});
