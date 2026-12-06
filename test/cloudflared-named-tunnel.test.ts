import { describe, it, expect } from 'vitest'
import { buildNamedTunnelArgs, buildNamedTunnelConfigYaml } from '../src/main/mobile/cloudflared-tunnel'

describe('Named Tunnel mode', () => {
  it('builds `tunnel run <name> --config <yaml>` argv (replaces `tunnel --url`)', () => {
    expect(buildNamedTunnelArgs({ name: 'agent', configPath: '/tmp/c.yml' }))
      .toEqual(['tunnel', 'run', 'agent', '--config', '/tmp/c.yml'])
  })

  it('emits ingress YAML routing the hostname to the loopback port', () => {
    const yaml = buildNamedTunnelConfigYaml({ credentials: '/tmp/UUID.json', hostname: 'agent.example.com', port: 43127 })
    expect(yaml).toContain('agent.example.com')
    expect(yaml).toContain('http://127.0.0.1:43127')
    expect(yaml).toContain('/tmp/UUID.json')
  })

  it('derives the tunnel UUID from the credentials filename for the `tunnel:` line (not a `<UUID>` literal)', () => {
    const yaml = buildNamedTunnelConfigYaml({ credentials: '/tmp/abcd-1234.json', hostname: 'agent.example.com', port: 43127 })
    expect(yaml).toContain('tunnel: abcd-1234')
    expect(yaml).not.toContain('<UUID>')
  })
})
