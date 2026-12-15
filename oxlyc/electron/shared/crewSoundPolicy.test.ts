import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CREW_EDITABLE_SOUND_POLICY, CREW_SOUND_POLICY } from './crewSoundPolicy'
import { crewTemplateGuide } from '../capabilityCore/crewTemplateGuide'

describe('fixed crew sound policy distribution', () => {
  it('retains the original policy for legacy assembly and role submissions', () => {
    const python = fs.readFileSync(path.resolve('resources/hermes-plugins/oxlyc-project-board/crew_template.py'), 'utf8')
    expect(python.match(/^NO_MUSIC = '([^']+)'/mu)?.[1]).toBe(CREW_SOUND_POLICY)
    expect(crewTemplateGuide('cinematography', 1)).toContain(CREW_SOUND_POLICY)
  })
  it('uses the concise editable policy in current role templates and work guidance', () => {
    expect(crewTemplateGuide('cinematography', 1, 1)).toContain(CREW_EDITABLE_SOUND_POLICY)
    for (const [profile, skill] of [
      ['film-director', 'film-directing'], ['cinematographer', 'cinematography'],
      ['gaffer', 'acting-direction'], ['production-designer', 'production-design'],
    ]) {
      const body = fs.readFileSync(path.resolve(`resources/film-crew-profiles-v2/profiles/${profile}/skills/${skill}/references/prompt-template-body.md`), 'utf8')
      expect(body.split(CREW_EDITABLE_SOUND_POLICY)).toHaveLength(2)
      expect(body).not.toContain(CREW_SOUND_POLICY)
      expect(body).not.toContain('配乐 / Score')
    }
  })
})
