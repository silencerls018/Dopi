import { describe, expect, it } from 'vitest'
import { shotBlockingLinksForCanvas } from './shotBlockingLinks'

const video=(id:string,meta:Record<string,unknown>={})=>({kind:'video',id,title:id+'｜镜头',meta})
const image=(id:string,meta:Record<string,unknown>={})=>({kind:'image',id:'image-'+id,title:'站位',meta:{blockingForVideoNodeId:id,sceneDraftKey:'shot-blocking:'+id,...meta}})

describe('visible shot positions',()=>{
  it('keeps still positions together and links a move from its previous diagram to its own draft',()=>{
    const nodes=[video('N6'),video('N5'),video('N4'),image('N6'),image('N5',{shotBlockingReuse:{videoId:'N6'}}),image('N4',{shotBlockingPending:{mode:'edit',sourceVideoId:'N6'}})]
    const links=shotBlockingLinksForCanvas(nodes)
    expect(links.map(l=>[l.startImageId,l.endImageId])).toEqual([['image-N6','image-N6'],['image-N6','image-N6'],['image-N6','image-N4']])
    expect(links[2].startImageTitle).toBe('N6 · 站位')
  })
  it('can explicitly assign a different end, or leave a cross-location ending open',()=>{
    const nodes=[video('N4',{shotBlockingEndpoints:{startVideoId:'N6',endVideoId:null,note:'结尾在走廊'}}),video('N6'),image('N4'),image('N6')]
    expect(shotBlockingLinksForCanvas(nodes)[0]).toMatchObject({startImageId:'image-N6',momentImageId:'image-N4',note:'结尾在走廊'})
    expect(shotBlockingLinksForCanvas(nodes)[0].endImageId).toBeUndefined()
  })
})
