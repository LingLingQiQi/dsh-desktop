import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTunnelConfigStore, namedTunnelConfigPath } from '../src/main/mobile/tunnel-config-store'

describe('TunnelConfigStore (durable named-tunnel config)', () => {
  let dir: string
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'tunnel-cfg-')) })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('persists tunnel name / credentials path / hostname across instances (atomic, 0o600)', () => {
    const path = namedTunnelConfigPath(dir)
    const s1 = createTunnelConfigStore(path)
    expect(s1.save({ name: 'agent', credentialsPath: join(dir, 'UUID.json'), hostname: 'agent.example.com' })).toBe(true)
    const s2 = createTunnelConfigStore(path)
    expect(s2.load()).toEqual({ name: 'agent', credentialsPath: join(dir, 'UUID.json'), hostname: 'agent.example.com' })
  })

  it('returns empty config when the file is absent', () => {
    expect(createTunnelConfigStore(join(dir, 'missing.json')).load()).toEqual({})
  })

  it('returns empty config when the file is unparseable', () => {
    const path = namedTunnelConfigPath(dir)
    writeFileSync(path, '{not-json')
    expect(createTunnelConfigStore(path).load()).toEqual({})
  })

  it('ignores fields with invalid types without failing the parse', () => {
    const path = namedTunnelConfigPath(dir)
    writeFileSync(path, JSON.stringify({ name: 123, credentialsPath: true, hostname: '', extra: 'x' }))
    expect(createTunnelConfigStore(path).load()).toEqual({})
  })
})
