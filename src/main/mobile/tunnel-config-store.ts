import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

/**
 * Durable configuration for a cloudflared Named Tunnel (009 §5.8 #2). Mirrors the
 * `pairing-pin-store.ts` persistence pattern: atomic temp+rename with 0o600 so a
 * crash mid-write cannot leave a half-written config that pairs to the wrong host.
 */
export interface NamedTunnelConfig {
  name: string
  credentialsPath: string
  hostname: string
}

export interface TunnelConfigStore {
  load(): Partial<NamedTunnelConfig>
  save(config: NamedTunnelConfig): boolean
}

export function namedTunnelConfigPath(userDataPath: string): string {
  return join(userDataPath, 'named-tunnel.json')
}

export function createTunnelConfigStore(path: string): TunnelConfigStore {
  return {
    load: () => readNamedTunnelConfig(path),
    save: (config) => writeNamedTunnelConfig(path, config)
  }
}

export function readNamedTunnelConfig(path: string): Partial<NamedTunnelConfig> {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as {
      name?: unknown
      credentialsPath?: unknown
      hostname?: unknown
    }
    const config: Partial<NamedTunnelConfig> = {}
    if (typeof parsed.name === 'string' && parsed.name.length > 0) config.name = parsed.name
    if (typeof parsed.credentialsPath === 'string' && parsed.credentialsPath.length > 0) config.credentialsPath = parsed.credentialsPath
    if (typeof parsed.hostname === 'string' && parsed.hostname.length > 0) config.hostname = parsed.hostname
    return config
  } catch {
    return {}
  }
}

export function writeNamedTunnelConfig(path: string, config: NamedTunnelConfig): boolean {
  const document: NamedTunnelConfig = {
    name: config.name,
    credentialsPath: config.credentialsPath,
    hostname: config.hostname
  }
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(temporary, `${JSON.stringify(document, undefined, 2)}\n`, { mode: 0o600 })
    if (existsSync(path)) unlinkSync(path)
    renameSync(temporary, path)
    return true
  } catch {
    try {
      if (existsSync(temporary)) unlinkSync(temporary)
    } catch {
      // The false return already signals the failed write to the caller.
    }
    return false
  }
}
