import type { NamedTunnelConfig, TunnelConfigStore } from '../mobile/tunnel-config-store'
import type { InternetTunnelInstance } from '../mobile/internet-tunnel'

/**
 * 009 §5.8 #3 — pick between a durable cloudflared Named Tunnel (stable hostname across
 * restarts) and the ephemeral Quick Tunnel fallback, based on whether a persisted named
 * config is present. Injected via `LanMobileBridge` options.createCloudflareTunnel
 * (lan-mobile-bridge.ts:430-442) so the bridge body is not forked. The cloudflared-specific
 * start functions and binary resolution are supplied by the caller (`named`/`quickFallback`),
 * keeping this module pure and unit-testable.
 *
 * finding #8 (PIN brute-force / rate-limiting) is EXCLUDED by the user: the existing durable
 * PIN + /reconnect → /pair/verify (PIN-only) flow (pairing-pin-store.ts; lan-mobile-bridge.ts)
 * is reused AS-IS. No `addPinRateLimit` / `strengthenPin` is added here.
 */
export interface TunnelCreatorDeps {
  store: Pick<TunnelConfigStore, 'load'>
  named: (config: NamedTunnelConfig, port: number) => Promise<InternetTunnelInstance>
  quickFallback: (port: number) => Promise<InternetTunnelInstance>
}

export function pickTunnelCreator(deps: TunnelCreatorDeps): (port: number) => Promise<InternetTunnelInstance> {
  return (port) => {
    const { name, credentialsPath, hostname } = deps.store.load()
    if (name && credentialsPath && hostname) {
      return deps.named({ name, credentialsPath, hostname }, port)
    }
    return deps.quickFallback(port)
  }
}
