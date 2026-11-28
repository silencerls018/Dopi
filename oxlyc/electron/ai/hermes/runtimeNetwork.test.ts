import { describe, expect, it } from 'vitest'
import { withHermesLoopbackBypass, prepareHermesNetworkEnvironment } from './runtimeNetwork'

describe('Hermes loopback proxy bypass', () => {
  it('merges both bypass spellings without changing explicit proxy settings or its input', () => {
    const env = { HTTPS_PROXY: 'http://example.test:8080', http_proxy: 'http://another.test:8080', NO_PROXY: 'internal.test', no_proxy: 'other.test,localhost' }
    const next = withHermesLoopbackBypass(env, { https: env.HTTPS_PROXY, http: env.http_proxy })
    expect(next.HTTPS_PROXY).toBe(env.HTTPS_PROXY)
    expect(next.http_proxy).toBe(env.http_proxy)
    expect(next.NO_PROXY).toBe('internal.test,other.test,localhost,127.0.0.1,::1')
    expect(next.no_proxy).toBe(next.NO_PROXY)
    expect(env.NO_PROXY).toBe('internal.test')
  })
  it('preserves system proxies, existing bypasses and explicit global bypass', () => {
    const next = withHermesLoopbackBypass({}, { http: 'http://system.test:1234', https: 'http://system.test:1234', no: 'private.test' })
    expect(next.HTTP_PROXY).toBe('http://system.test:1234')
    expect(next.HTTPS_PROXY).toBe('http://system.test:1234')
    expect(next.NO_PROXY).toContain('private.test')
    expect(withHermesLoopbackBypass({ NO_PROXY: '*' }, {}).NO_PROXY).toContain('*')
  })
  it('does not introduce an external proxy when none was configured', () => {
    expect(withHermesLoopbackBypass({}, {})).toEqual({ NO_PROXY: '127.0.0.1,localhost,::1', no_proxy: '127.0.0.1,localhost,::1' })
  })
  it.skipIf(!process.env.OXLYC_TEST_MCP_PYTHON)('resolves the actual managed Python network environment', async () => {
    const next = await prepareHermesNetworkEnvironment(process.env.OXLYC_TEST_MCP_PYTHON!, process.env)
    expect(next.NO_PROXY).toContain('127.0.0.1')
    expect(next.no_proxy).toBe(next.NO_PROXY)
  })
})
