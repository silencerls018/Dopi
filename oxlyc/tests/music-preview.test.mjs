/* global Response, Request */
import { describe, it, expect, vi } from 'vitest'
import { createRequire } from 'node:module'
const { prepareMusicPreview, registerMusicPreview } = createRequire(import.meta.url)('../resources/music-workbench/music-preview')

describe('online audition protocol', () => {
  it('declares the scheme before async authorization and does not re-register after ready', () => {
    let ready = false;
    const protocol = { registerSchemesAsPrivileged: vi.fn(() => { if (ready) throw Error('already ready'); }), handle: vi.fn() };
    prepareMusicPreview(protocol); ready = true;
    registerMusicPreview(protocol, () => undefined, vi.fn())();
    expect(protocol.registerSchemesAsPrivileged).toHaveBeenCalledTimes(1);
    expect(protocol.handle).toHaveBeenCalledTimes(1);
  });
  it('streams only known results, forwards Range, preserves response status and exposes CORS for audio analysis', async () => {
    let handler
    const protocol = { registerSchemesAsPrivileged: vi.fn(), handle: (_scheme, action) => { handler = action } }
    const track = { provider: 'chosic', audioUrl: 'https://www.chosic.com/wp-content/uploads/a.mp3' }
    const fetchAudio = vi.fn(async () => new Response('abcd', { status: 206, headers: { 'Content-Range': 'bytes 1-4/20', 'Content-Type': 'audio/mpeg' } }))
    registerMusicPreview(protocol, (id, index) => id === 'session' && index === 2 ? track : undefined, fetchAudio)()
    const response = await handler(new Request('music-preview://track/session/2', { headers: { Range: 'bytes=1-4' } }))
    expect(response.status).toBe(206)
    expect(await response.text()).toBe('abcd')
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect(response.headers.get('Content-Range')).toBe('bytes 1-4/20')
    expect(fetchAudio).toHaveBeenCalledWith(track, expect.objectContaining({ headers: { Range: 'bytes=1-4' } }))
    expect((await handler(new Request('music-preview://track/no-session/0'))).status).toBe(404)
    expect((await handler(new Request('music-preview://outside/session/2'))).status).toBe(400)
    expect(fetchAudio).toHaveBeenCalledOnce()
  })
  it('preserves open-ended ranges and keeps waveform requests non-interactive', async () => {
    let handler
    const fetchAudio = vi.fn(async () => new Response('audio'))
    const track = { audioUrl: 'https://cdn.pixabay.com/audio/a.mp3' }
    registerMusicPreview({ registerSchemesAsPrivileged() {}, handle: (_, fn) => { handler = fn } }, () => track, fetchAudio)()
    await handler(new Request('music-preview://track/session/0', { headers: { Range: 'bytes=2000000-' } }))
    expect(fetchAudio).toHaveBeenLastCalledWith(track, expect.objectContaining({ interactive: true, headers: { Range: 'bytes=2000000-' } }))
    await handler(new Request('music-preview://track/session/0?waveform=1'))
    expect(fetchAudio).toHaveBeenLastCalledWith(track, expect.objectContaining({ interactive: false }))
  })
})
