import React from 'react'
import { VIDEO_PROMPT_SECTION_COLORS, videoPromptSectionDarkColor } from './videoPromptSectionPreference'

export type PromptTextColorSurface = 'generation' | 'creation'
export type PromptTextColorScope = 'both' | PromptTextColorSurface
export type PromptTextColorRuleKind = 'range' | 'keyword' | 'regexp'

export type PromptTextColorRule = {
  id: string
  enabled: boolean
  kind: PromptTextColorRuleKind
  scope: PromptTextColorScope
  start: string
  end: string
  text: string
  pattern: string
  color: string
  caseSensitive: boolean
  wholeWord: boolean
  includeStart: boolean
  includeEnd: boolean
  priority: number
}

export const PROMPT_TEXT_COLOR_PRESETS = VIDEO_PROMPT_SECTION_COLORS
const legacyPresets = [
  '#245B78', '#315F48', '#5B4A78', '#704158',
  '#78512B', '#2E6268', '#654B35', '#3F5578',
  '#6A3F3F', '#486239', '#59466B', '#35606F',
  '#725A32', '#3D5E57', '#62475A', '#4E536E',
] as const

// Keep persisted and exported rules as HEX. Only built-in swatches switch
// shades with the UI. User-defined colors retain their exact value.
const themedColors = new Map([...PROMPT_TEXT_COLOR_PRESETS, ...legacyPresets].map(color => [
  color.toLowerCase(), `light-dark(${color}, ${videoPromptSectionDarkColor(color)})`,
]))
export function promptTextDisplayColor(color: string): string {
  return themedColors.get(color.toLowerCase()) ?? color
}

const STORAGE_KEY = 'oxlyc.prompt-text-color-rules.v1'
const listeners = new Set<() => void>()
const HEX_COLOR = /^#[0-9a-f]{6}$/i
const MAX_LITERAL_LENGTH = 200
const MAX_PATTERN_LENGTH = 500
const EMPTY_RULES: PromptTextColorRule[] = []
let cachedRules: PromptTextColorRule[] | null = null

function clampPriority(value: unknown): number {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return 0
  return Math.max(-100, Math.min(100, Math.round(numeric)))
}

function normalizeRule(value: unknown, index: number): PromptTextColorRule | null {
  if (!value || typeof value !== 'object') return null
  const source = value as Partial<PromptTextColorRule>
  const start = String(source.start || '').slice(0, MAX_LITERAL_LENGTH)
  const end = String(source.end || '').slice(0, MAX_LITERAL_LENGTH)
  const text = String(source.text || '').slice(0, MAX_LITERAL_LENGTH)
  const pattern = String(source.pattern || '').slice(0, MAX_PATTERN_LENGTH)
  const color = HEX_COLOR.test(String(source.color || '')) ? String(source.color) : legacyPresets[0]
  const id = String(source.id || '').trim() || `rule-${index + 1}`
  const kind: PromptTextColorRuleKind = source.kind === 'keyword' || source.kind === 'regexp' ? source.kind : 'range'
  const scope: PromptTextColorScope = source.scope === 'generation' || source.scope === 'creation' ? source.scope : 'both'
  return {
    id,
    enabled: source.enabled !== false,
    kind,
    scope,
    start,
    end,
    text,
    pattern,
    color,
    // Preserve the original exact-match and range behavior for v1 rules.
    caseSensitive: source.caseSensitive !== false,
    wholeWord: source.wholeWord === true,
    includeStart: source.includeStart === true,
    includeEnd: source.includeEnd !== false,
    priority: clampPriority(source.priority),
  }
}

export function normalizePromptTextColorRules(value: unknown): PromptTextColorRule[] {
  if (!Array.isArray(value)) return []
  return value.map(normalizeRule).filter((rule): rule is PromptTextColorRule => Boolean(rule))
}

export function ruleAppliesToSurface(rule: PromptTextColorRule, surface?: PromptTextColorSurface): boolean {
  return !surface || rule.scope === 'both' || rule.scope === surface
}

export function readPromptTextColorRules(): PromptTextColorRule[] {
  if (cachedRules) return cachedRules
  if (typeof window === 'undefined') return EMPTY_RULES
  try {
    cachedRules = normalizePromptTextColorRules(JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '[]'))
  } catch {
    cachedRules = EMPTY_RULES
  }
  return cachedRules
}

export function setPromptTextColorRules(rules: readonly PromptTextColorRule[]): void {
  const normalized = normalizePromptTextColorRules(rules)
  cachedRules = normalized
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized))
  } catch {
    // Storage may be unavailable; live editors still receive the update.
  }
  listeners.forEach((listener) => listener())
}

export function subscribePromptTextColorRules(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function usePromptTextColorRules(): PromptTextColorRule[] {
  return React.useSyncExternalStore(subscribePromptTextColorRules, readPromptTextColorRules, () => EMPTY_RULES)
}

export function createPromptTextColorRule(kind: PromptTextColorRuleKind = 'range'): PromptTextColorRule {
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`
  return {
    id: `prompt-color-${random}`,
    enabled: true,
    kind,
    scope: 'both',
    start: '：',
    end: '。',
    text: '',
    pattern: '',
    color: PROMPT_TEXT_COLOR_PRESETS[0],
    caseSensitive: true,
    wholeWord: false,
    includeStart: false,
    includeEnd: true,
    priority: 0,
  }
}
