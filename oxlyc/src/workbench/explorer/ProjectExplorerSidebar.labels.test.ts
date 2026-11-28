import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const dir = path.dirname(fileURLToPath(import.meta.url))

describe('project sidebar rail labels', () => {
  it('shows labels beneath every dot-matrix icon', () => {
    const source = fs.readFileSync(path.join(dir, 'ProjectExplorerSidebar.tsx'), 'utf8')
    expect(source).not.toContain('<span className="sr-only">{item.railLabel ?? item.label}</span>')
    expect(source.match(/<span className=\{NAVIGATION_RAIL_LABEL_CLASS\}>\{(?:item\.railLabel \?\? )?item\.label\}<\/span>/g)).toHaveLength(2)
    expect(source).toContain("railLabel: t('sidebar.prompts')")
  })
})
