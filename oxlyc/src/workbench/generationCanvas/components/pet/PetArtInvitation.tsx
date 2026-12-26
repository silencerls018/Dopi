import React from 'react'
import { IconArrowUpRight, IconBookmark, IconBookmarkFilled, IconPencil, IconSparkles } from '@tabler/icons-react'
import { getDesktopActiveProjectId, subscribeDesktopActiveProjectIdChange } from '../../../../desktop/activeProject'
import { AssetThumbnail } from '../../../../media/AssetThumbnail'
import { parseOxlycLocalAssetUrl } from '../../../../media/oxlycLocalAssetUrl'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import { useWorkbenchStore } from '../../../workbenchStore'
import { useCanvasAssistantPreferences } from '../../agent/canvasAssistantPreferences'
import { nativeCanvasAgentNames } from '../../agent/nativeCanvasAgents'
import { useCanvasOpeningStore } from '../../loading/canvasOpeningStore'
import { categoryAllowsCreation } from '../../model/categoryCreationPolicy'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import type { PetArtwork } from './usePetArtwork'
import type { Drawing } from './petPost'
import { petArtInvite } from './petArtBrief'
import { artPinKey, makeArtPin, pinnedIllustration, readArtPin, saveArtPin } from './petArtPin'
import { PetNodePreview } from './PetNodePreview'
import './petArtInvitation.css'

type Props = { art: PetArtwork; en: boolean; page: Drawing }
export function PetArtInvitation(props: Props) {
  const projectId = useProjectCanvasStore(state => state.projectId) || ''
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId) || ''
  const desktop = React.useSyncExternalStore(subscribeDesktopActiveProjectIdChange, getDesktopActiveProjectId)
  const ready = useGenerationCanvasStore(state => state.isReady)
  const loading = useCanvasOpeningStore(state => state.reading)
  const storageKey = artPinKey(projectId, canvasId, props.page)
  if (!storageKey || desktop !== projectId || !ready || loading) return null
  return <Illustration key={storageKey} {...props} projectId={projectId} canvasId={canvasId} storageKey={storageKey} />
}

function Illustration({ art, en, page, projectId, canvasId, storageKey }: Props & {
  projectId: string; canvasId: string; storageKey: string
}) {
  const allowed = useWorkbenchStore(state => categoryAllowsCreation(state.activeCategoryId, 'image'))
  const { preferences } = useCanvasAssistantPreferences(projectId, canvasId)
  const agent = preferences.mode === 'native' ? nativeCanvasAgentNames[preferences.agent]
    : preferences.mode === 'direct' ? 'Dopi API' : 'Hermes'
  const { entry, writing } = art
  const draft = entry && 'prompt' in entry ? entry : undefined
  const [pin, setPin] = React.useState(() => readArtPin(storageKey))
  const [removed, setRemoved] = React.useState<string>()
  const [notice, setNotice] = React.useState('')
  const id = pin?.nodeId || draft?.nodeId || removed
  const node = useGenerationCanvasStore(state => id ? state.nodes.find(n => n.id === id && n.kind === 'image') : undefined)
  const saved = React.useMemo(() => pin && pinnedIllustration(projectId, pin, node), [projectId, pin, node])
  const candidate = React.useMemo(() => pin ? undefined : makeArtPin(projectId, node), [projectId, pin, node])
  const error = entry && 'error' in entry ? entry.error : undefined
  React.useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (!event.key || event.key === storageKey) {
        setPin(readArtPin(storageKey))
        setNotice('')
      }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [storageKey])

  function togglePin() {
    const project = useProjectCanvasStore.getState()
    if (projectId !== getDesktopActiveProjectId() || projectId !== project.projectId || canvasId !== project.activeCanvasId ||
      useCanvasOpeningStore.getState().reading) return
    if (!pin && (!candidate || useGenerationCanvasStore.getState().nodes.find(n => n.id === id)?.result !== node?.result)) return
    if (!saveArtPin(storageKey, candidate)) {
      setNotice(en ? 'The change could not be saved. Your canvas is untouched.' : '暂时没能保存这次更改，画布未改动。')
      return
    }
    setNotice('')
    setRemoved(pin?.nodeId)
    setPin(candidate)
  }

  if (writing) return <div className="pet-art pet-art--busy" data-pet-writing="">
    <span role="status"><IconPencil size={15} aria-hidden="true" />
      {en ? `Writing with ${writing.author}…` : `正在和 ${writing.author} 写提示词…`}
      {writing.characters > 0 && (en ? ` ${writing.characters} chars` : ` ${writing.characters} 字`)}
    </span>
    <button type="button" onClick={art.cancel}>{en ? 'Stop' : '停笔'}</button>
  </div>

  if (node || pin) return <div className="pet-art" data-pet-art-pinned={!!pin}>
    {pin && !saved && <span role="status">{en ? 'The saved version is missing. I still have the sketch.' : '找不到夹进来的那一版了，小画还在。'}</span>}
    {candidate && <span>{en ? 'Keep our illustration on this page too?' : '把我们一起画的那张也夹在这页吗？'}</span>}
    <div className="pet-art__pair">
      {node && <button type="button" data-pet-art-node={node.id} onClick={() => art.focus(node.id, { projectId, canvasId })}>
        {saved?.url ? <>
          <span className="pet-art__print" data-pet-art-print={pin?.version}>
            {parseOxlycLocalAssetUrl(saved.url)?.projectId === projectId
              ? <AssetThumbnail url={saved.url} failureLabel={en ? 'No preview' : '暂无预览'} />
              : <PetNodePreview nodeId={node.id} version={saved} />}
          </span>
          <span>{en ? 'Our illustration' : '我们的插画'}
            <span className="pet-art__detail">{saved === node.result ? en ? 'On canvas' : '回到画布' : en ? 'In node history' : '在节点历史里'}<IconArrowUpRight size={13} /></span>
          </span>
        </> : <>
          <IconSparkles size={15} aria-hidden="true" />
          {pin ? en ? 'Go to node' : '去看节点' : node.result?.url ? en ? 'See illustration' : '去看插画' : en ? 'Find our image node' : '去看画布上的提示词'}
        </>}
      </button>}
      {(pin || candidate) && <button type="button" data-pet-art-pin="" aria-pressed={!!pin} onClick={togglePin}
        title={pin ? en ? 'Remove the link only. The image stays on the canvas.' : '只取下画册里的关联，保留画布作品' : en ? 'Save this version in this canvas only' : '只在当前画布收藏这一版'}>
        {pin ? <IconBookmarkFilled size={14} /> : <IconBookmark size={14} />}
        {pin ? en ? 'Unpin' : '取下' : en ? 'Pin to book' : '夹进画册'}
      </button>}
    </div>
    {notice && <span role="alert">{notice}</span>}
  </div>

  if (!allowed) return <small>{en ? 'Open this drawing in an image category to make an illustration.' : '换到能添加图片的分类，就能把小画变成插画啦。'}</small>
  return <div className="pet-art">
    {error ? <div role="alert">{error}</div> : <span>{draft ? en ? 'I kept your prompt!' : '提示词写好啦，我替你收着呢。'
      : petArtInvite(page, en)}</span>}
    <button type="button" data-pet-art-write="" onClick={() => draft ? art.place(draft.prompt) : void art.write(preferences, agent)}>
      <IconSparkles size={15} aria-hidden="true" />
      {draft ? en ? 'Put prompt on canvas' : '把提示词放到画布'
        : en ? `Ask ${agent} to write a prompt` : `请 ${agent} 写提示词`}
    </button>
    <span className="pet-art__hint">{en ? 'Review it in a new image node before you generate.' : '写进新图片节点，点「生成」才会出图。'}</span>
  </div>
}
