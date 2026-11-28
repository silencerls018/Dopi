import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const styleSource = fs.readFileSync(path.join(__dirname, 'creation-background.css'), 'utf8')

describe('creation starfield style contract', () => {
  it('provides a dark default and a separate light starfield palette', () => {
    expect(styleSource).toMatch(
      /\.workbench-shell\[data-creation-background='starfield'\]\s*\{[\s\S]*?--creation-starfield-base:\s*#080d10/,
    )
    expect(styleSource).toContain('background: var(--creation-starfield-base, #080d10)')
    expect(styleSource).toContain("[data-mantine-color-scheme='light']")
    expect(styleSource).toContain('--creation-starfield-base: #eaf0ef')
  })
})
