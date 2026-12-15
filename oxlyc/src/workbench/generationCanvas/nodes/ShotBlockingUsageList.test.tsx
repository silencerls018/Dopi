import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import '../../../i18n'
import { ShotBlockingUsageList } from './ShotBlockingUsageList'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { shotBlockingUsagesForNode } from '../../../../electron/shared/shotBlockingUsages'

const getUsages = vi.hoisted(() => vi.fn<typeof shotBlockingUsagesForNode>())
vi.mock('../../../../electron/shared/shotBlockingUsages', () => ({shotBlockingUsagesForNode: getUsages}))

const image:GenerationCanvasNode = {id:'diagram',kind:'image',title:'站位',position:{x:0,y:0}}
const video:GenerationCanvasNode = {id:'v13',kind:'video',title:'N13｜SCENE 05A 队长的一年',position:{x:90,y:0}}
const row = {imageId:image.id,imageTitle:'N14 · 站位',videoId:video.id,videoTitle:video.title,
  role:'start' as const,pending:false,historical:true}

it('shows the role next to each shot number, retaining the full shot title and image state for navigation', () => {
  getUsages.mockReturnValue([row,{...row,videoId:'v14',videoTitle:'N14｜办公室',role:'end',pending:true,historical:false}])
  const html=renderToStaticMarkup(<ShotBlockingUsageList node={image}/>)
  expect(html).toContain('aria-label="镜头用途"')
  expect(html).toContain('>N13</span>')
  expect(html).toContain('>N14</span>')
  expect(html).toContain('aria-label="定位到 N13｜SCENE 05A 队长的一年 · 起始站位 · 历史版"')
  expect(html).toContain('aria-label="定位到 N14｜办公室 · 结束站位 · 待出图"')
  expect(html).toContain('data-usage-target="v13"')
})

it('offers the reverse link on a video and shows the empty state only on the selected blocking image', () => {
  getUsages.mockReturnValue([{...row,role:'both',historical:false}])
  const html=renderToStaticMarkup(<ShotBlockingUsageList node={video}/>)
  expect(html).toContain('aria-label="站位参考"')
  expect(html).toContain('data-usage-target="diagram"')
  expect(html).toContain('>起止站位</span>')
  getUsages.mockReturnValue([])
  expect(renderToStaticMarkup(<ShotBlockingUsageList node={image}/>)).toContain('尚无镜头使用')
  expect(renderToStaticMarkup(<ShotBlockingUsageList node={video}/>)).toBe('')
})

it('shows explicitly missing ends and the director’s note even when no actual image can be linked',()=>{
  getUsages.mockReturnValue([])
  const cut={...video,meta:{shotBlockingEndpoints:{startVideoId:null,endVideoId:null,note:'闪回后另换场地'}}}
  const html=renderToStaticMarkup(<ShotBlockingUsageList node={cut}/>)
  expect(html).toContain('起始站位待补 · 结束站位待补 · 闪回后另换场地')
  expect(html).not.toContain('data-usage-target')
})

it('keeps unlinked endpoints visible when their saved target IDs remain and counts a linked pending drawing as assigned', () => {
  const shot={...video,meta:{shotBlockingEndpoints:{startVideoId:'v14',endVideoId:'v13'}}}
  const render=()=>renderToStaticMarkup(<ShotBlockingUsageList node={shot}/>)
  getUsages.mockReturnValue([])
  expect(render()).toContain('起始站位待补 · 结束站位待补')
  const pending={...row,pending:true,historical:false}
  getUsages.mockReturnValue([pending])
  const onlyStart=render()
  expect(onlyStart).toContain('待出图')
  expect(onlyStart).not.toContain('起始站位待补')
  expect(onlyStart).toContain('结束站位待补')
  getUsages.mockReturnValue([{...pending,role:'both'}])
  expect(render()).not.toContain('站位待补')
})
