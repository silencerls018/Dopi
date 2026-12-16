import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { legacyPromptCoverUrls } from './legacyPromptCovers';
const state = vi.hoisted(() => ({ root: '' }));
vi.mock('../runtimePaths', () => ({ getSettingsRoot: () => state.root }));
import { promptCoverPath, savePromptCover } from './promptCoverStorage';

afterEach(() => { if (state.root) fs.rmSync(state.root, { recursive: true, force: true }); state.root = ''; });

describe('private prompt cover storage', () => {
  it('stores outside projects and resolves the private media URL', async () => {
    state.root = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-cover-test-'));
    const bytes = new Uint8Array([1, 2, 3]).buffer;
    const cover = await savePromptCover({ fileName: 'portrait.mp4', bytes, promptType: 'video' });
    expect(cover.type).toBe('video');
    expect(cover.url).toMatch(/^oxlyc-local:\/\/prompt-cover\//);
    expect(fs.readFileSync(promptCoverPath(cover.url)!)).toEqual(Buffer.from(bytes));
    expect(fs.readdirSync(state.root)).toEqual(['prompt-library-covers']);
  });
  it('rejects traversal and video uploads for image prompts', async () => {
    expect(promptCoverPath('oxlyc-local://prompt-cover/%2e%2e%2fsecret.mp4')).toBeNull();
    expect(promptCoverPath('oxlyc-local://asset/private.png')).toBeNull();
    await expect(savePromptCover({ fileName: 'video.mp4', bytes: new ArrayBuffer(2), promptType: 'image' })).rejects.toThrow();
  });
  it('hides legacy cover-only uploads but keeps referenced and generated media', async () => {
    const url = 'oxlyc-local://asset/p/assets/imported/day/cover.mp4';
    expect(legacyPromptCoverUrls([{ mediaUrl: url }], {}).has(url)).toBe(true);
    expect(legacyPromptCoverUrls([{ mediaUrl: url }], { nodes: [{ result: { url } }] }).size).toBe(0);
    expect(legacyPromptCoverUrls([{ mediaUrl: url }], { path: 'assets/imported/day/cover.mp4' }).size).toBe(0);
    expect(legacyPromptCoverUrls([{ mediaUrl: url, referenceImages: [{ url }] }], {}).size).toBe(0);
    expect(legacyPromptCoverUrls([{ mediaUrl: url.replace('imported', 'generated') }], {}).size).toBe(0);
  });
  it('only serializes the project for eligible legacy covers, once per listing', () => {
    const toJSON = vi.fn(() => ({}));
    const url = 'oxlyc-local://asset/p/assets/imported/day/cover.mp4';
    legacyPromptCoverUrls([], { toJSON });
    legacyPromptCoverUrls([
      { mediaUrl: 'oxlyc-local://prompt-cover/private.png' },
      { mediaUrl: url, referenceImages: [{ url }] },
      { mediaUrl: url.replace('imported', 'generated') },
    ], { toJSON });
    expect(toJSON).not.toHaveBeenCalled();
    legacyPromptCoverUrls([{ mediaUrl: url }, { mediaUrl: url + '.png' }], { toJSON });
    expect(toJSON).toHaveBeenCalledTimes(1);
  });
});
