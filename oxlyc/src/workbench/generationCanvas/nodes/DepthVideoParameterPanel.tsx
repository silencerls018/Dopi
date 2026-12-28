import { uiText } from '../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import { IconRotate } from '@tabler/icons-react'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { confirmAndRunNode } from '../runner/generationRunController'
import { DEPTH_VIDEO_DEFAULTS, readDepthVideoSettings, type DepthVideoSettings } from './depthVideoNode'
import './depthVideoParameterPanel.css'

const fieldClass = 'depth-video-panel__field'

export function DepthVideoParameterPanel({ node }: { node: GenerationCanvasNode }): React.JSX.Element {
  useTranslation()
  const updateNode = useGenerationCanvasStore((state) => state.updateNode)
  const settings = readDepthVideoSettings(node)
  const busy = node.status === 'queued' || node.status === 'running'
  const update = (patch: Partial<DepthVideoSettings>) => {
    const latest = useGenerationCanvasStore.getState().nodes.find((item) => item.id === node.id)
    if (!latest) return
    updateNode(node.id, {
      meta: { ...(latest.meta || {}), depthVideoSettings: { ...readDepthVideoSettings(latest), ...patch } },
    })
  }

  return (
    <aside
      className="nodrag nowheel depth-video-panel"
      aria-label={uiText('depthVideoParameters')}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <div className="depth-video-panel__header">
        <div>
          <div className="text-body-sm font-semibold">{uiText('depthVideoParameters')}</div>
        </div>
        <button
          type="button"
          className="depth-video-panel__reset"
          disabled={busy}
          onClick={() => update(DEPTH_VIDEO_DEFAULTS)}
        >
          <IconRotate size={13} />
          {uiText('reset')}</button>
      </div>

      <fieldset className="depth-video-panel__grid" disabled={busy}>
        <label className="text-micro text-white/70">
          {uiText('inputSize')}<select
            className={fieldClass}
            value={settings.inputSize}
            onChange={(event) => update({ inputSize: Number(event.target.value) })}
          >
            <option value={392}>{uiText('392Minimum')}</option>
            <option value={518}>{uiText('518Slow')}</option>
            <option value={700}>{uiText('700VerySlow')}</option>
          </select>
        </label>
        <label className="text-micro text-white/70">
          {uiText('outputLongEdge')}<select
            className={fieldClass}
            value={settings.maxResolution}
            onChange={(event) => update({ maxResolution: Number(event.target.value) })}
          >
            <option value={720}>{uiText('720Default')}</option>
            <option value={1280}>1280</option>
            <option value={1920}>1920</option>
          </select>
        </label>
        <label className="text-micro text-white/70">
          {uiText('frameRate')}<select
            className={fieldClass}
            value={settings.targetFps}
            onChange={(event) => update({ targetFps: Number(event.target.value) })}
          >
            <option value={-1}>{uiText('matchSource')}</option>
            <option value={12}>{uiText('12FpsDefault')}</option>
            <option value={15}>{uiText('15Fps')}</option>
            <option value={24}>{uiText('24Fps')}</option>
            <option value={30}>{uiText('30Fps')}</option>
          </select>
        </label>
        <label className="text-micro text-white/70">
          {uiText('depthDirection')}<select
            className={fieldClass}
            value={settings.colorMap === 'inferno' ? 'near-white' : settings.polarity}
            disabled={settings.colorMap === 'inferno'}
            onChange={(event) => update({ polarity: event.target.value as DepthVideoSettings['polarity'] })}
          >
            <option value="near-white">{uiText('nearIsBright')}</option>
            <option value="near-black">{uiText('nearIsDark')}</option>
          </select>
        </label>
        <label className="depth-video-panel__wide text-micro text-white/70">
          {uiText('colorMode')}<select
            className={fieldClass}
            value={settings.colorMap}
            onChange={(event) => update({ colorMap: event.target.value as DepthVideoSettings['colorMap'] })}
          >
            <option value="grayscale">{uiText('grayscale')}</option>
            <option value="inferno">{uiText('infernoFalseColor')}</option>
          </select>
        </label>
        <label className="depth-video-panel__audio">
          <input
            type="checkbox"
            checked={settings.preserveAudio}
            onChange={(event) => update({ preserveAudio: event.target.checked })}
          />
          {uiText('keepOriginalVideoAudio')}</label>
      </fieldset>
      <button
        type="button"
        className="depth-video-panel__submit"
        disabled={busy}
        onClick={() => void confirmAndRunNode(node.id)}
      >
        {busy ? node.progress?.message || '正在处理…' : node.result?.url ? uiText('regenerateDepthVideo') : uiText('generateDepthVideo')}
      </button>
    </aside>
  )
}
