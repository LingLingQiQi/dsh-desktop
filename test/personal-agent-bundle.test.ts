import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  bytedRegistryUrl,
  ensurePersonalAgentBundleDeclaration,
  ensurePersonalAgentNpmrc,
  personalAgentBundlePath
} from '../src/main/profile/personal-agent-bundle'

/** Write the desktop profile manifest this module reads, creating the profile directory. */
async function writeDesktopManifest(dshHome: string, manifest: unknown): Promise<void> {
  await mkdir(join(dshHome, 'profiles', 'desktop'), { recursive: true })
  await writeFile(join(dshHome, 'profiles', 'desktop', 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
}

function readDesktopManifest(dshHome: string): Promise<Record<string, unknown>> {
  return readFile(join(dshHome, 'profiles', 'desktop', 'package.json'), 'utf8')
    .then(text => JSON.parse(text) as Record<string, unknown>)
}

function readDesktopNpmrc(dshHome: string): Promise<string> {
  return readFile(join(dshHome, 'profiles', 'desktop', '.npmrc'), 'utf8')
}

describe('personalAgentBundlePath', () => {
  it('returns the env value when set, and undefined when unset or empty', () => {
    expect(personalAgentBundlePath({ DSH_DESKTOP_PERSONAL_AGENT_BUNDLE: '/path/to/bundle' })).toBe('/path/to/bundle')
    expect(personalAgentBundlePath({})).toBeUndefined()
    expect(personalAgentBundlePath({ DSH_DESKTOP_PERSONAL_AGENT_BUNDLE: '' })).toBeUndefined()
  })
})

describe('ensurePersonalAgentBundleDeclaration', () => {
  it('declares the superagent link dep, the traex registry dep and both bundles, preserving existing entries', async () => {
    const home = await mkdtemp(join(tmpdir(), 'personal-agent-declare-'))
    try {
      // A bundle checkout always has a package.json at its root.
      const bundle = join(home, 'bundle')
      await mkdir(bundle, { recursive: true })
      await writeFile(join(bundle, 'package.json'), '{"name":"dsh-superagent"}\n', 'utf8')
      // The desktop profile already lists a base bundle and pins traex to a newer
      // version; both must survive the declaration rather than being clobbered.
      await writeDesktopManifest(home, {
        dependencies: { '@byted/dsh-traex-bridge': '^0.3.0', 'dsh-desktop-client-ui': '*' },
        dsh: { profile: { bundles: ['dsh-desktop-client-ui'] } }
      })

      expect(await ensurePersonalAgentBundleDeclaration(home, bundle)).toBe(true)

      const manifest = await readDesktopManifest(home)
      expect(manifest.dependencies).toEqual({
        '@byted/dsh-traex-bridge': '^0.3.0',
        'dsh-desktop-client-ui': '*',
        'dsh-superagent': `link:${bundle}`
      })
      expect((manifest.dsh as { profile: { bundles: string[] } }).profile.bundles).toEqual([
        'dsh-desktop-client-ui', 'dsh-superagent', '@byted/dsh-traex-bridge'
      ])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('is idempotent: a second call writes nothing and returns false', async () => {
    const home = await mkdtemp(join(tmpdir(), 'personal-agent-idempotent-'))
    try {
      const bundle = join(home, 'bundle')
      await mkdir(bundle, { recursive: true })
      await writeFile(join(bundle, 'package.json'), '{"name":"dsh-superagent"}\n', 'utf8')
      await writeDesktopManifest(home, { dependencies: {}, dsh: { profile: { bundles: [] } } })

      expect(await ensurePersonalAgentBundleDeclaration(home, bundle)).toBe(true)
      const afterFirst = await readDesktopManifest(home)
      expect(await ensurePersonalAgentBundleDeclaration(home, bundle)).toBe(false)
      expect(await readDesktopManifest(home)).toEqual(afterFirst)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('throws when the bundle checkout has no package.json', async () => {
    const home = await mkdtemp(join(tmpdir(), 'personal-agent-missing-'))
    try {
      await writeDesktopManifest(home, {})
      await expect(ensurePersonalAgentBundleDeclaration(home, join(home, 'no-such-bundle')))
        .rejects.toThrow('personal agent bundle not found')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})

describe('bytedRegistryUrl', () => {
  it('returns the env override when set, and the bytedance mirror otherwise', () => {
    expect(bytedRegistryUrl({ DSH_DESKTOP_BYTED_REGISTRY: 'https://mirror.example.com/' }))
      .toBe('https://mirror.example.com/')
    expect(bytedRegistryUrl({})).toBe('https://bnpm.byted.org/')
  })
})

describe('ensurePersonalAgentNpmrc', () => {
  it('writes a profile .npmrc pointing @byted at the registry when none exists', async () => {
    const home = await mkdtemp(join(tmpdir(), 'personal-agent-npmrc-create-'))
    try {
      await writeDesktopManifest(home, {})
      expect(await ensurePersonalAgentNpmrc(home, 'https://bnpm.byted.org/')).toBe(true)
      expect(await readDesktopNpmrc(home)).toBe('@byted:registry=https://bnpm.byted.org/\n')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('is idempotent: a second call writes nothing and returns false', async () => {
    const home = await mkdtemp(join(tmpdir(), 'personal-agent-npmrc-idempotent-'))
    try {
      await writeDesktopManifest(home, {})
      expect(await ensurePersonalAgentNpmrc(home, 'https://bnpm.byted.org/')).toBe(true)
      const afterFirst = await readDesktopNpmrc(home)
      expect(await ensurePersonalAgentNpmrc(home, 'https://bnpm.byted.org/')).toBe(false)
      expect(await readDesktopNpmrc(home)).toBe(afterFirst)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('preserves existing non-@byted lines and replaces a stale @byted:registry line', async () => {
    // @byted/dsh-traex-bridge is not on the public registry, so a profile that
    // already pins the default registry and an outdated @byted mirror must keep
    // the default line while the @byted line is updated, not clobbered.
    const home = await mkdtemp(join(tmpdir(), 'personal-agent-npmrc-merge-'))
    try {
      await writeDesktopManifest(home, {})
      await writeFile(
        join(home, 'profiles', 'desktop', '.npmrc'),
        'registry=https://registry.npmjs.org/\n@byted:registry=https://old-mirror.example.com/\n',
        'utf8'
      )
      expect(await ensurePersonalAgentNpmrc(home, 'https://bnpm.byted.org/')).toBe(true)
      const npmrc = await readDesktopNpmrc(home)
      expect(npmrc).toContain('registry=https://registry.npmjs.org/')
      expect(npmrc).toContain('@byted:registry=https://bnpm.byted.org/')
      expect(npmrc).not.toContain('old-mirror.example.com')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})
