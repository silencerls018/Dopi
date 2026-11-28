import { describe, expect, it } from 'vitest';
import { elevenLabsCloneAccountIssue, elevenLabsHttpError } from './elevenLabsErrors';

describe('ElevenLabs actionable clone errors', () => {
  it('checks live voice slots and cloning entitlement without guessing from the plan name', () => {
    expect(elevenLabsCloneAccountIssue({ voice_slots_used: 10, voice_limit: 10, can_use_instant_voice_cloning: true })).toContain('名额已满（10 / 10）');
    expect(elevenLabsCloneAccountIssue({ voice_slots_used: 9, voice_limit: 10 })).toBeNull();
    expect(elevenLabsCloneAccountIssue({ can_use_instant_voice_cloning: false })).toContain('未开通');
    expect(elevenLabsCloneAccountIssue({ tier: 'starter' })).toBeNull();
    expect(elevenLabsCloneAccountIssue(null)).toBeNull();
    expect(elevenLabsCloneAccountIssue({ voice_slots_used: 10, voice_limit: null })).toBeNull();
  });
  it('prefers current error codes while supporting legacy status', () => {
    expect(elevenLabsHttpError(400, { detail: { code: 'invalid_audio', status: 'bad_request', message: 'Corrupt WAV header.' } })).toContain('声音样本无效或已损坏');
    expect(elevenLabsHttpError(400, { detail: { status: 'voice_limit_reached' } })).toContain('音色名额已满');
  });
  it('keeps a new provider reason while redacting credentials, filenames and local paths', () => {
    const message = elevenLabsHttpError(400, { detail: { code: 'new_voice_rule', message: 'Rejected private.wav for secret-key-123 at C:\\private\\sample.wav' }, reflectedKey: 'secret-key-123' }, ['secret-key-123', 'private.wav']);
    expect(message).toContain('new_voice_rule');
    expect(message).toContain('Rejected');
    expect(message).not.toContain('secret-key-123');
    expect(message).not.toContain('private.wav');
    expect(message).not.toContain('C:\\private');
  });
  it('never prints raw HTML/validation bodies or calls HTTP 400 a network error', () => {
    expect(elevenLabsHttpError(400, '<html>private gateway body</html>')).toBe('ElevenLabs HTTP 400：请求被拒绝，请检查样本、参数和账号音色名额。');
    expect(elevenLabsHttpError(422, { detail: [{ input: 'private sample', msg: 'bad file' }] })).not.toContain('private');
    expect(elevenLabsHttpError(400, { detail: { message: 'x'.repeat(10000) } }).length).toBeLessThan(650);
  });
});
