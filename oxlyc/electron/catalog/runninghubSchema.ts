// Pure, serializable schema adapter shared with the renderer. No credentials or I/O.
import type { HttpOperation, ProfileKind } from './types'

type Scalar = string | number | boolean
type Control = { key: string; label: string; type: 'select' | 'number' | 'text'; options: { value: Scalar; label: string }[]; defaultValue?: Scalar; optional?: boolean; min?: number; max?: number; step?: number }
type Slot = { kind: 'image_ref' | 'first_frame' | 'last_frame' | 'video_ref' | 'audio_ref'; label: string; min: number; max: number; inputKey: string; asArray: boolean }
type Task = Extract<ProfileKind, 'text_to_image' | 'image_edit' | 'text_to_video' | 'image_to_video' | 'text_to_3d' | 'image_to_3d'>
export type RunningHubMode = { id: string; intent: 'text' | 'single' | 'firstlast' | 'character'; vendorTerm: string; hint: string; slots: Slot[]; params: Control[]; promptRequired: boolean; transportTaskKind: Task }
export type RunningHubEndpoint = { endpoint: string; label: string; kind: 'image' | 'video' | 'model3d'; mode: RunningHubMode; create: HttpOperation }
export type RunningHubSchema = { version: 1; modelKey: string; endpoints: RunningHubEndpoint[] }
export type RunningHubSyncResult = { ok: boolean; added: number; updated: number; skipped: number; syncedAt?: string; message: string }
export const rhRecord = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const scalar = (v: unknown): v is Scalar => typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))
const safeField = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(v) && !['constructor', 'prototype', '__proto__'].includes(v)

/** Only accept fields we can represent and route. Unknown contracts stay out of the picker. */
export function compileRunningHubEndpoint(raw: unknown): RunningHubEndpoint | null {
  const row = rhRecord(raw), endpoint = row.endpoint
  if (typeof endpoint !== 'string' || !/^[a-zA-Z0-9_-][a-zA-Z0-9_./-]*$/.test(endpoint) || endpoint.split('/').some(s => !s || s === '.' || s === '..')) return null
  const kind = row.output_type === '3d' ? 'model3d' : row.output_type
  if (!['image', 'video', 'model3d'].includes(String(kind)) || !Array.isArray(row.params)) return null
  const params: Control[] = [], slots: Slot[] = [], body: Record<string, unknown> = {}, defaults: Record<string, Scalar> = {}
  let promptRequired = false
  for (const rawParam of row.params) {
    const p = rhRecord(rawParam), key = p.fieldKey
    if (!safeField(key) || key in body) return null
    const type = String(p.type), required = p.required === true, label = String(p.label || key)
    if (key === 'prompt' && type === 'STRING') {
      promptRequired = required
      body[key] = '{{request.prompt}}'
      continue
    }
    if (['IMAGE', 'VIDEO', 'AUDIO'].includes(type)) {
      const array = p.multipleInputs === true
      const max = array ? Number(p.maxInputNum) : 1
      if (!Number.isInteger(max) || max < 1) return null
      const slotKind: Slot['kind'] = type === 'VIDEO' ? 'video_ref' : type === 'AUDIO' ? 'audio_ref'
        : /last|end/i.test(key) ? 'last_frame' : /first|start/i.test(key) ? 'first_frame' : 'image_ref'
      slots.push({ kind: slotKind, label, min: required ? 1 : 0, max, inputKey: key, asArray: array })
    } else {
      const options = (Array.isArray(p.options) ? p.options : []).flatMap(rawOption => {
        const option = rhRecord(rawOption)
        return scalar(option.value) ? [{ value: option.value, label: String(option.description || option.value) }] : []
      })
      let control: Control
      if (type === 'LIST') {
        if (!options.length) return null
        if (scalar(p.defaultValue) && !options.some(o => o.value === p.defaultValue)) return null
        control = { key, label, type: 'select', options }
      } else if (type === 'BOOLEAN') {
        if (p.defaultValue !== undefined && typeof p.defaultValue !== 'boolean') return null
        control = { key, label, type: 'select', options: [{ value: true, label: 'true' }, { value: false, label: 'false' }] }
      } else if (type === 'INT' || type === 'FLOAT') {
        if (p.defaultValue !== undefined && (typeof p.defaultValue !== 'number' || !Number.isFinite(p.defaultValue))) return null
        control = { key, label, type: 'number', options: [], ...(type === 'INT' ? { step: 1 } : {}) }
        for (const bound of ['min', 'max', 'step'] as const) if (typeof p[bound] === 'number' && Number.isFinite(p[bound])) control[bound] = p[bound]
      } else if (type === 'STRING' || type === 'SIZE') {
        if (p.defaultValue !== undefined && typeof p.defaultValue !== 'string') return null
        control = { key, label, type: 'text', options: [] }
      } else return null
      control.optional = !required
      if (scalar(p.defaultValue)) { control.defaultValue = p.defaultValue; defaults[key] = p.defaultValue }
      params.push(control)
    }
    // The registry gives exact wire names/types; bypass generic size/steps normalization.
    body[key] = `{{request.extras.${key}}}`
  }
  const task: Task = kind === 'image' ? (slots.length ? 'image_edit' : 'text_to_image')
    : kind === 'model3d' ? (slots.length ? 'image_to_3d' : 'text_to_3d')
      : slots.length ? 'image_to_video' : 'text_to_video'
  const label = String(row.name_cn || row.display_name || endpoint).replace(/^RH\s+/, '')
  const intent = !slots.length ? 'text' : slots.some(s => s.kind === 'last_frame') ? 'firstlast' : slots.length === 1 && slots[0].max === 1 ? 'single' : 'character'
  return normalizeRunningHubEndpoint({ endpoint, label, kind: kind as RunningHubEndpoint['kind'],
    mode: { id: !slots.length ? 'text' : kind === 'image' ? 'edit' : 'image', intent, vendorTerm: label, hint: '', slots, params, promptRequired, transportTaskKind: task },
    create: { method: 'POST', path: `/${endpoint}`, headers: { Authorization: 'Bearer {{user_api_key}}', 'Content-Type': 'application/json' }, body,
      defaultParams: defaults, response_mapping: { task_id: 'taskId', status: 'status', error_message: 'errorMessage' }, catalogSource: 'runninghub-registry' } })
}

/** Also repair v1 schemas already saved before optional image inputs were supported. */
export function normalizeRunningHubEndpoint(endpoint: RunningHubEndpoint): RunningHubEndpoint {
  const { mode } = endpoint
  const explicitEdit = /\/(?:image-to-image|image-edit|edit)(?:-|$)/.test(endpoint.endpoint)
  const optionalImages = endpoint.kind === 'image' && !explicitEdit && mode.slots.length > 0 && mode.slots.every(slot => slot.min === 0)
  const body = { ...rhRecord(endpoint.create.body) }
  // Canvas reference projection lives in params, not in the node's scalar extras.
  for (const slot of mode.slots) body[slot.inputKey] = `{{request.params.${slot.inputKey}}}`
  return { ...endpoint, create: { ...endpoint.create, body }, mode: optionalImages
    ? { ...mode, id: 'text', intent: 'text', transportTaskKind: 'text_to_image' } : mode }
}

const cache = new WeakMap<object, ReturnType<typeof runningHubArchetype>>()
function runningHubArchetype(schema: RunningHubSchema) {
  const endpoints = schema.endpoints.map(normalizeRunningHubEndpoint)
  const first = endpoints.find(e => e.mode.id === 'text') || endpoints[0]
  return { id: `runninghub-schema:${schema.modelKey}`, family: 'runninghub', label: schema.modelKey, kind: first.kind,
    defaultModeId: first.mode.id, transportTaskKind: first.mode.transportTaskKind, identifierPatterns: [schema.modelKey], modes: endpoints.map(e => e.mode) }
}
export function resolveSyncedRunningHubArchetype(modelKey: string, meta: unknown) {
  const schema = rhRecord(meta).runninghubSchema as RunningHubSchema | undefined
  if (schema?.version !== 1 || schema.modelKey !== modelKey || !schema.endpoints?.length) return null
  if (!cache.has(schema)) cache.set(schema, runningHubArchetype(schema))
  return cache.get(schema)!
}
