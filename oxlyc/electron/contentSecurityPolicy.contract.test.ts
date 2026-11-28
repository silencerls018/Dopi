import { describe, expect, it } from 'vitest'
import { contentSecurityPolicyForUrl } from './contentSecurityPolicy'

describe('desktop content security policy contract', () => {
  it('allows the two pinned reader scripts only on the matching packaged workbench', () => {
    const workbench = 'file:///app/dist/index.html'
    const policy = contentSecurityPolicyForUrl(workbench + '?projectId=one', false, '', workbench)!
    expect(policy).toContain("'sha256-a6ncylFRQzp7B1BhjbadNXhTqdTEhU0/JMW6tKnK+jA='")
    expect(policy).toContain("'sha256-Awd74v3uHN+g+QJH3j0wLCY7Z4GwBjsbGa1AR3hjYIY='")
    expect(policy.split('; ').find(p => p.startsWith('script-src'))).not.toContain("'unsafe-inline'")
    for (const other of ['file:///user/dist/index.html', 'oxlyc-local://hermes/index.html']) {
      expect(contentSecurityPolicyForUrl(other, false, '', workbench)).not.toContain("'sha256-")
    }
  })
  it('allows the official hub only inside the bundled Hermes document', () => {
    const app = contentSecurityPolicyForUrl('file:///C:/app/dist/index.html')!
    const hermes = contentSecurityPolicyForUrl('oxlyc-local://hermes/index.html?embed=bots')!
    expect(app.split('; ').find(item => item.startsWith('frame-src'))).toBe('frame-src oxlyc-local://hermes')
    expect(hermes.split('; ').find(item => item.startsWith('frame-src')))
      .toBe('frame-src oxlyc-local://hermes https://hermes-agent.nousresearch.com https://nousresearch.github.io')
    expect(contentSecurityPolicyForUrl('oxlyc-local://assets/project/file.html')).not.toContain('https://nousresearch.github.io')
    expect(hermes).not.toContain("script-src 'self' 'unsafe-inline'")
    expect(contentSecurityPolicyForUrl('oxlyc-local://assets/project/file.html')).not.toContain('https://hermes-agent.nousresearch.com')
  })
  it('preserves website policies and limits dev privileges to the dev server', () => {
    expect(contentSecurityPolicyForUrl('https://hermes-agent.nousresearch.com/docs/skills?embed=picker')).toBeNull()
    expect(contentSecurityPolicyForUrl('https://example.com')).toBeNull()
    expect(contentSecurityPolicyForUrl('http://127.0.0.1:5273', true)).toContain("'unsafe-eval'")
    expect(contentSecurityPolicyForUrl('http://127.0.0.1:5274', true)).toBeNull()
  })
})
