import { CreationStarfield } from '../../creation/CreationStarfield'
import { CanvasDepthStarfield } from './CanvasDepthStarfield'
import { CanvasStarWind } from './CanvasStarWind'
import { CanvasEndTimeBackground, type EndTimeViewControl } from './CanvasEndTimeBackground'
import { CanvasFoliageBackground } from './CanvasFoliageBackground'
import { CanvasIllustratedBackground, VesperCloudBackground } from './illustrated/CanvasIllustratedBackground'
import { LightSceneBackground } from './lightScenes/LightSceneBackground'
import { isLightScene } from './lightScenes/preferences'
import type { StarfieldStyle } from './canvasAppearancePreference'
import type { CanvasViewportSource } from './canvasViewportCommitter'

export function CanvasStarfieldBackground({ mode, zoom, offset, liveViewport, allowWebGL = false, onEndTimeViewControlChange }: {
  mode: StarfieldStyle; zoom: number; offset: { x: number; y: number }
  liveViewport?: CanvasViewportSource
  allowWebGL?: boolean
  onEndTimeViewControlChange?: (control: EndTimeViewControl | null) => void
}): React.JSX.Element {
  // Asset-board overlays share this component; only the main canvas owns WebGL.
  if (isLightScene(mode)) return <LightSceneBackground key={mode} mode={mode} animated={allowWebGL} />
  if (mode === 'vesperCloud') return <VesperCloudBackground
    animated={allowWebGL} zoom={zoom} offset={offset} liveViewport={liveViewport}
  />
  if (mode === 'neonHarbor' || mode === 'daybreak' || mode === 'vesper') return <CanvasIllustratedBackground
    key={mode} mode={mode} animated={allowWebGL} zoom={zoom} offset={offset} liveViewport={liveViewport}
  />
  if (mode === 'foliage') return allowWebGL
    ? <CanvasFoliageBackground zoom={zoom} offset={offset} liveViewport={liveViewport} />
    : <div className="canvas-foliage" aria-hidden="true" />
  if (mode === 'endTime') return allowWebGL
    ? <CanvasEndTimeBackground zoom={zoom} offset={offset} liveViewport={liveViewport} onViewControlChange={onEndTimeViewControlChange} />
    : <CreationStarfield />
  if (mode === 'stars') return <CreationStarfield />
  if (mode === 'wind') return <CanvasStarWind />
  return <CanvasDepthStarfield mode={mode} zoom={zoom} offset={offset} liveViewport={liveViewport} />
}
