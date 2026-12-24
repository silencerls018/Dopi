import { cliAccess, elevenRequest } from '../catalog/elevenAccess'
import { ELEVENLABS_ORIGIN, ELEVENLABS_VENDOR } from '../catalog/elevenLabsSchema'
import { decryptApiKeyRecord } from '../catalog/secrets'
import { musicCredentials, readMusicCatalog, readMusicCatalogCredential, readMusicSettings } from './musicSettings'

/** Main process of the separate workbench. Never send credentials through the host pipe. */
export function musicGenerationAccess() {
  const state = readMusicCatalog(true)
  // Keep independent music settings intact for existing installations until CLI setup.
  if (!state.elevenConnection) return musicCredentials('music')
  if (state.elevenConnection.mode !== 'api' && state.elevenConnection.mode !== 'cli')
    throw new Error('无法确认当前 ElevenLabs 通道，请检查音乐设置。')
  const vendor = state.vendors.find(v => v.key === ELEVENLABS_VENDOR)
  if (!vendor?.enabled || new URL(vendor.baseUrlHint || ELEVENLABS_ORIGIN).origin !== ELEVENLABS_ORIGIN)
    throw new Error('请先在主软件启用 ElevenLabs 官方接入。')
  const model = readMusicSettings().musicModel
  const path = '/v1/music?output_format=mp3_44100_128'
  const saved = state.apiKeysByVendor[ELEVENLABS_VENDOR]
  function selectedApi() {
    if (!saved?.apiKey || saved.enabled === false) throw new Error('请在主软件启用 ElevenLabs API Key。')
    // Existing installations can have a separate music key. Linking the CLI
    // must never move workbench charges to another saved API account.
    const musicKey = readMusicCatalogCredential()
    const key = musicKey?.apiKey ? musicKey : saved
    const secret = key.enabled === false ? '' : decryptApiKeyRecord(key)
    if (!secret) throw new Error('无法读取所选的 ElevenLabs 密钥，请在音乐设置中重新保存。')
    return secret
  }
  const access = state.elevenConnection.mode === 'cli' ? cliAccess(state, readMusicCatalog) : selectedApi()
  return {
    model,
    compose: (body: string, signal: AbortSignal) => elevenRequest(access, path, {
      method: 'POST', redirect: 'error', signal, body, headers: { 'Content-Type': 'application/json' },
    }),
  }
}
