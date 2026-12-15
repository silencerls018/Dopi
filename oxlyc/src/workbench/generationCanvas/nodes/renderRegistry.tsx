import React from 'react'
import {
  Icon360,
  Icon3dCubeSphere,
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
  panorama: Icon360,
  scene3d: IconCube,
  model3d: Icon3dCubeSphere,
  whiteboard: IconBrush,
  audio: IconWaveSine,
  cthink: IconSparkles,
  comfyui: IconSchema,
}

const lazyComponents = new Map<GenerationNodeKind, React.LazyExoticComponent<GenerationNodeComponent>>()

export function getGenerationNodeComponent(kind: GenerationNodeKind): React.LazyExoticComponent<GenerationNodeComponent> {
  const cached = lazyComponents.get(kind)
  if (cached) return cached
  const component = React.lazy(GENERATION_NODE_PLUGIN_BY_KIND[kind].component)
  lazyComponents.set(kind, component)
  return component
}

export function getQuickAddGenerationNodePlugins(): Array<{ kind: GenerationNodeKind; icon: TablerIcon }> {
  return GENERATION_NODE_PLUGINS
    .filter((plugin) => plugin.quickAdd !== false)
    .map(({ kind, icon }) => ({ kind, icon: NODE_ICONS[icon] }))
}
