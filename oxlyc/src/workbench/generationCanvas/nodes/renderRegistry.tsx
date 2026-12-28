import React from 'react'
import {
  IconFile,
  IconBoxMultiple,
  IconBrush,
  IconCube,
  IconFlag,
  IconLayoutGrid,
  IconPhoto,
  IconUser,
  IconVideo,
  IconWaveSine,
  IconWriting,
  IconSparkles,
  IconSchema,
  type TablerIcon,
} from '@tabler/icons-react'
import {
  GENERATION_NODE_PLUGIN_BY_KIND,
  GENERATION_NODE_PLUGINS,
  type GenerationNodeComponent,
  type GenerationNodeIconKey,
  type GenerationNodeKind,
} from './registry'

export type { GenerationNodeRenderProps, GenerationNodeComponent } from './registry'

const NODE_ICONS: Record<GenerationNodeIconKey, TablerIcon> = {
  text: IconWriting,
  character: IconUser,
  scene: IconLayoutGrid,
  image: IconPhoto,
  keyframe: IconFlag,
  video: IconVideo,
  shot: IconBoxMultiple,
  output: IconFlag,
  scene3d: IconCube,
  file: IconFile,
  whiteboard: IconBrush,
  audio: IconWaveSine,
  cthink: IconSparkles,
  comfyui: IconSchema,
}

// Different kinds share the same card implementation. Creating a fresh lazy
// wrapper per kind suspends the whole layer when e.g. the first video is added
// beside an image. Only a genuinely different loader should need to load.
type Loader = () => Promise<{ default: GenerationNodeComponent }>
const lazyComponents = new Map<Loader, React.LazyExoticComponent<GenerationNodeComponent>>()

export function getGenerationNodeComponent(kind: GenerationNodeKind): React.LazyExoticComponent<GenerationNodeComponent> {
  const load = GENERATION_NODE_PLUGIN_BY_KIND[kind].component
  const cached = lazyComponents.get(load)
  if (cached) return cached
  const component = React.lazy(load)
  lazyComponents.set(load, component)
  return component
}

export function getQuickAddGenerationNodePlugins(): Array<{ kind: GenerationNodeKind; icon: TablerIcon }> {
  return GENERATION_NODE_PLUGINS
    .filter((plugin) => plugin.quickAdd !== false)
    .map(({ kind, icon }) => ({ kind, icon: NODE_ICONS[icon] }))
}
