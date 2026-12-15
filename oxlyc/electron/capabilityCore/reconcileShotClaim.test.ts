import { createHash } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readGenerationDelivery, saveGenerationDelivery, type GenerationDeliveryRecord } from './generationDeliveries'
import { authorizeShotRetry, claimAuthorizedShotRetry } from './reconcileShotClaim'

const projectId = 'test-retry-project'
const canvasId = 'scene-02A'
const nodeId = 'diagram-N08'
const videoId = 'video-N08'
const id = 'shot-' + createHash('sha256').update(JSON.stringify([projectId, canvasId, nodeId, videoId])).digest('hex')
const repositoryModule = path.resolve('electron/projects/repository.ts')
const claimModule = path.resolve('electron/capabilityCore/reconcileShotClaim.ts')
const digest = (text: string) => createHash('sha256').update(text).digest('hex')
const audit = {
  lowerTaskId:'2189', upperTaskId:'2192', scannedIds:['2193','2192','2191','2190','2189'], exactIds:[],
  promptHash:digest('本镜站位提示词'), lowerDeliveryId:'shot-'+digest('previous'), upperDeliveryId:'shot-'+digest('next'),
}
let projectRoot: string

vi.mock('../projects/repository', () => ({ projectDirById: (key: string) => key === projectId ? projectRoot : null }))
beforeEach(() => { projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'shot-retry-claim-')) })
afterEach(() => { fs.rmSync(projectRoot, { recursive: true, force: true }) })

function unknownShot(): GenerationDeliveryRecord {
  return {
    projectId, id, canvasId, nodeId, requestedNodeId: nodeId, blockingForVideoNodeId: videoId,
    expectedResultId: null, expectedRunId: id, status: 'generating', results: [],
    vendor: 'sixhome', modelKey: 'gpt-image-2.5-sunburst', signature: digest('original-request-signature'),
    createdAt: 1000, updatedAt: 2000,
  }
}

it('lets only one independent host consume an approved retry and refuses a replay after those hosts exit',async()=>{
  const record=unknownShot()
  saveGenerationDelivery(record)
  const {authorizationId}=authorizeShotRetry(record,audit)
  expect(authorizeShotRetry(record,audit).authorizationId).toBe(authorizationId)
  const [left,right]=await raceClaims(claimModule,record,[authorizationId,audit])
  expect([left,right].filter(message=>'error' in message)).toHaveLength(1)
  expect([left,right].filter(message=>'result' in message)).toHaveLength(1)
  expect(()=>claimAuthorizedShotRetry(record,authorizationId,audit)).toThrow()
  const history=readGenerationDelivery(projectId,id)
  expect(history).toMatchObject({id:record.id,signature:record.signature,results:[]})
  const dir=path.join(projectRoot,'.oxlyc','generation-deliveries')
  expect(fs.existsSync(path.join(dir,id+'.retry-approved.json'))).toBe(true)
  expect(fs.existsSync(path.join(dir,id+'.retry-used.json'))).toBe(true)
})

it('refuses a fabricated authorization or a later scan that finds the original task',()=>{
  const record=unknownShot()
  saveGenerationDelivery(record)
  const {authorizationId}=authorizeShotRetry(record,audit)
  expect(()=>claimAuthorizedShotRetry(record,'not-the-approved-id',audit)).toThrow()
  expect(()=>claimAuthorizedShotRetry(record,authorizationId,{...audit,exactIds:['2191']})).toThrow()
  expect(()=>claimAuthorizedShotRetry(record,authorizationId,audit)).not.toThrow()
})

it.each([
  {signature:digest('different-request')},
  {providerTask:{id:'2191',kind:'image_edit',prompt:'已受理原任务'}},
  {status:'pending' as const,results:[{id:id+'-1',type:'image' as const,url:'paid.png',createdAt:3000}]},
])('refuses a stale authorization if the on-disk journal changes before claim (%j)',patch=>{
  const record=unknownShot()
  saveGenerationDelivery(record)
  const {authorizationId}=authorizeShotRetry(record,audit)
  const latest={...record,...patch}
  saveGenerationDelivery(latest)
  expect(()=>claimAuthorizedShotRetry(record,authorizationId,audit)).toThrow()
  expect(readGenerationDelivery(projectId,id)).toEqual(latest)
})

// Independent hosts have no shared module cache or in-memory lock. Both read/write one temporary project.
async function raceClaims(moduleFile: string, record: GenerationDeliveryRecord, args: unknown[]) {
  const script = `
    const { parentPort, workerData } = require('node:worker_threads')
    require('tsx/cjs')
    const { repositoryModule, projectRoot, moduleFile, record, args } = workerData
    require.cache[repositoryModule] = { exports: { projectDirById: id => id === record.projectId ? projectRoot : null } }
    const { claimAuthorizedShotRetry } = require(moduleFile)
    parentPort.once('message', async () => {
      try { parentPort.postMessage({ result: await claimAuthorizedShotRetry(record, ...args) }) }
      catch (err) { parentPort.postMessage({ error: err.message }) }
    })
    parentPort.postMessage('ready')
  `
  const hosts = [0, 1].map(() => new Worker(script, {
    eval: true, workerData: { repositoryModule, projectRoot, moduleFile, record, args },
  }))
  try {
    await Promise.all(hosts.map(host => once(host, 'message')))
    const replies = hosts.map(host => once(host, 'message'))
    for (const host of hosts) host.postMessage('claim')
    return (await Promise.all(replies)).map(([message]) => message)
  } finally { await Promise.all(hosts.map(host => host.terminate())) }
}
