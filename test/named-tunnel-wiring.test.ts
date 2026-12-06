import { describe, it, expect } from 'vitest'
import { pickTunnelCreator } from '../src/main/shell/named-tunnel-wiring'
import * as namedTunnelWiring from '../src/main/shell/named-tunnel-wiring'

describe('Named Tunnel wiring (009 §5.8 #3-4)', () => {
  it('uses the named creator when a durable named config is present', async () => {
    const calls: string[] = []
    const store = { load: () => ({ name: 'agent', credentialsPath: '/c.json', hostname: 'agent.example.com' }) }
    const creator = pickTunnelCreator({
      store,
      named: async (cfg, port) => { calls.push(`named:${cfg.name}:${cfg.credentialsPath}:${cfg.hostname}:${port}`); return { url: 'named' } as never },
      quickFallback: async (port) => { calls.push(`quick:${port}`); return { url: 'quick' } as never }
    })
    await creator(43127)
    expect(calls).toEqual(['named:agent:/c.json:agent.example.com:43127'])
  })

  it('falls back to the Quick Tunnel creator when no durable named config is present', async () => {
    const calls: string[] = []
    const store = { load: () => ({}) }
    const creator = pickTunnelCreator({
      store,
      named: async (cfg, port) => { calls.push(`named:${cfg.name}:${port}`); return { url: 'named' } as never },
      quickFallback: async (port) => { calls.push(`quick:${port}`); return { url: 'quick' } as never }
    })
    await creator(43127)
    expect(calls).toEqual(['quick:43127'])
  })

  it('falls back when the named config is only partial (missing hostname)', async () => {
    const calls: string[] = []
    const store = { load: () => ({ name: 'agent', credentialsPath: '/c.json' }) }
    const creator = pickTunnelCreator({
      store,
      named: async (cfg, port) => { calls.push(`named:${cfg.name}:${port}`); return { url: 'named' } as never },
      quickFallback: async (port) => { calls.push(`quick:${port}`); return { url: 'quick' } as never }
    })
    await creator(43127)
    expect(calls).toEqual(['quick:43127'])
  })

  it('does not add PIN rate-limiting or strength changes (finding #8 excluded)', () => {
    expect(namedTunnelWiring.pickTunnelCreator).toBeTruthy()
    const exports = namedTunnelWiring as Record<string, unknown>
    expect(exports.addPinRateLimit).toBeUndefined()
    expect(exports.strengthenPin).toBeUndefined()
  })
})
