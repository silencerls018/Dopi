import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconArrowUpRight } from '@tabler/icons-react'
import { shotBlockingUsagesForNode } from '../../../../electron/shared/shotBlockingUsages'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { FOCUS_GENERATION_NODE_EVENT } from './nodeSizing'
import './shotBlockingUsageList.css'

const shotNumber = (title: string) => title.match(/^\s*(N\d+[A-Z]?)(?=$|[\s｜|·:：.。_—–-])/iu)?.[1]

export function ShotBlockingUsageList({node}: {node: GenerationCanvasNode}) {
  const {t} = useTranslation()
  const nodes = useGenerationCanvasStore(state=>state.nodes)
  const edges = useGenerationCanvasStore(state=>state.edges)
  const usages = React.useMemo(()=>shotBlockingUsagesForNode(node.id,nodes,edges),[node.id,nodes,edges])
  const fromImage = node.kind==='image'
  const endpoints = !fromImage ? node.meta?.shotBlockingEndpoints as
    {startVideoId?:string|null;endVideoId?:string|null;note?:string} | undefined : undefined
  const missing = endpoints && typeof endpoints === 'object' ? [
    !usages.some(row => row.role === 'start' || row.role === 'both') && t('generationCommon.composer.blockingUse.startMissing'),
    !usages.some(row => row.role === 'end' || row.role === 'both') && t('generationCommon.composer.blockingUse.endMissing'),
  ].filter(Boolean) : []
  const note = typeof endpoints?.note==='string' ? endpoints.note.trim() : ''
  if (!fromImage && !usages.length && !missing.length && !note) return null
  const heading = t(fromImage ? 'generationCommon.composer.blockingUse.shots' : 'generationCommon.composer.blockingUse.images')
  return <section className="shot-blocking-usage" aria-label={heading} data-shot-blocking-usage={fromImage ? 'image' : 'video'}>
    <span className="shot-blocking-usage__heading">{heading}</span>
    <div className="shot-blocking-usage__body">
    {!usages.length && fromImage ? <span className="shot-blocking-usage__empty">{t('generationCommon.composer.blockingUse.empty')}</span> : !!usages.length &&
      <ul className="shot-blocking-usage__items">{usages.map(row=>{
        const target = fromImage ? row.videoId : row.imageId
        const title = fromImage ? row.videoTitle : row.imageTitle
        const role = t(`generationCommon.composer.blockingUse.${row.role}`)
        const status = [row.pending && t('generationCommon.composer.blockingUse.pending'),
          row.historical && t('generationCommon.composer.blockingUse.historical')].filter(Boolean).join(' · ')
        const label = [title,role,status].filter(Boolean).join(' · ')
        return <li key={JSON.stringify([row.imageId,row.videoId,row.role,row.fileUrl ?? row.historical])}>
          <button type="button" className="shot-blocking-usage__link" data-usage-target={target}
            title={label} aria-label={t('generationCommon.composer.blockingUse.focus',{target:label})}
            onClick={event=>{
              event.stopPropagation()
              window.dispatchEvent(new CustomEvent(FOCUS_GENERATION_NODE_EVENT,{detail:{nodeId:target}}))
            }}>
            <span className="shot-blocking-usage__name">{shotNumber(title) || title}</span>
            <span className="shot-blocking-usage__role">{role}</span>
            {status && <span className="shot-blocking-usage__status">{status}</span>}
            <IconArrowUpRight size={13} aria-hidden="true" />
          </button>
        </li>
      })}</ul>}
    {(missing.length>0 || note) && <p className="shot-blocking-usage__note">{[...missing,note].filter(Boolean).join(' · ')}</p>}
    </div>
  </section>
}
