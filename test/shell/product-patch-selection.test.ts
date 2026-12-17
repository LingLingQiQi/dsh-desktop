import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import {
  buildDesktopProductPatch,
  DESKTOP_SAFE_PRODUCT_PATCH,
  writeDesktopProductPatch
} from '../../src/main/shell/product-patch'

const declared = {
  dshDesktopHostPlugins: ['dsh-desktop-enterprise', '@example/desktop-plugin', 'dsh-desktop-enterprise']
}

interface OverlayInsertEntry {
  insert?: Array<{ id?: string, name?: string, config?: Record<string, unknown> }>
}

function insertRows(entries: unknown[]): Array<{ id?: string, name?: string, config?: Record<string, unknown> }> {
  const entry = entries.find((item): item is OverlayInsertEntry =>
    typeof item === 'object' && item !== null && Array.isArray((item as OverlayInsertEntry).insert)
  )
  return entry?.insert ?? []
}

describe('explicit Desktop product plugin selection', () => {
  it('disables URL token authentication in normal and Safe Mode composition', () => {
    for (const source of [buildDesktopProductPatch({}), DESKTOP_SAFE_PRODUCT_PATCH]) {
      expect(parse(source)).toContainEqual({ id: 'authentication-token', disabled: true })
    }
  })

  it.each([
    undefined,
    null,
    {},
    [],
    { dependencies: { 'dsh-desktop-enterprise': '*' } }
  ])('does not activate enterprise from incidental dependencies: %j', metadata => {
    const parsed = parse(buildDesktopProductPatch(metadata), { logLevel: 'silent' }) as unknown[]
    expect(insertRows(parsed).some(row => row.name === 'dsh-desktop-enterprise')).toBe(false)
  })

  it('mounts each declared host plugin once and produces valid YAML for scoped packages', async () => {
    const home = await mkdtemp(join(tmpdir(), 'desktop-product-selection-'))
    try {
      const file = await writeDesktopProductPatch(home, 'desktop', {
        dshDesktopHostPlugins: [...declared.dshDesktopHostPlugins, '@valid/scoped-plugin~1.0']
      })
      const entries = loadOverlayPatches('test', file)
      const rows = insertRows(entries)
      expect(rows.filter(row => row.name === 'dsh-desktop-enterprise')).toEqual([
        { id: 'dsh-desktop-enterprise', name: 'dsh-desktop-enterprise' }
      ])
      expect(rows.filter(row => row.name === '@example/desktop-plugin')).toEqual([
        { id: '@example/desktop-plugin', name: '@example/desktop-plugin' }
      ])
      expect(rows.filter(row => row.name === '@valid/scoped-plugin~1.0')).toEqual([
        { id: '@valid/scoped-plugin~1.0', name: '@valid/scoped-plugin~1.0' }
      ])
      expect(rows.find(row => row.id === 'dsh-desktop-workbenches')).toEqual({
        id: 'dsh-desktop-workbenches',
        name: 'dsh-desktop-workbenches',
        config: { root: { __jsExpr: "dshHomePath('desktop-workbenches')" } }
      })
      expect(rows.find(row => row.id === 'dsh-ppt-composer')).toEqual({
        id: 'dsh-ppt-composer',
        name: 'dsh-ppt-composer',
        config: { root: { __jsExpr: "dshHomePath('kimi-ppt')" } }
      })
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it.each([
    'dsh-desktop-enterprise',
    123,
    [123],
    [null],
    [{}],
    ['../escape'],
    ['UPPER'],
    ['@bad/name\n- id: evil']
  ])('fails closed on malformed dshDesktopHostPlugins declaration %j', async invalid => {
    const home = await mkdtemp(join(tmpdir(), 'desktop-product-selection-'))
    try {
      const metadata = { dshDesktopHostPlugins: invalid }
      expect(() => buildDesktopProductPatch(metadata)).toThrow('bare package names')
      await expect(writeDesktopProductPatch(home, 'desktop', metadata)).rejects.toThrow('bare package names')
      const safe = await writeDesktopProductPatch(home, 'safe', metadata)
      expect(insertRows(loadOverlayPatches('test', safe)).map(row => row.name)).toEqual(['dsh-desktop-client-ui'])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('writes the declared normal profile, keeps Safe Mode independent, and supports HMR disable', async () => {
    const home = await mkdtemp(join(tmpdir(), 'desktop-product-selection-'))
    try {
      expect(DESKTOP_SAFE_PRODUCT_PATCH.endsWith('\n')).toBe(true)
      expect(insertRows(parse(DESKTOP_SAFE_PRODUCT_PATCH) as unknown[]).map(row => row.name)).toEqual([
        'dsh-desktop-client-ui'
      ])
      const normal = await writeDesktopProductPatch(home, 'desktop', declared, { skipBlockingHmr: true })
      const normalEntries = loadOverlayPatches('test', normal)
      expect(insertRows(normalEntries).some(row => row.name === 'dsh-desktop-enterprise')).toBe(true)
      expect(normalEntries.find(entry => (entry as { id?: string }).id === 'hmr')).toEqual({
        id: 'hmr',
        disabled: true
      })

      const safe = await writeDesktopProductPatch(home, 'safe', declared)
      const safeEntries = loadOverlayPatches('test', safe)
      expect(insertRows(safeEntries).map(row => row.name)).toEqual(['dsh-desktop-client-ui'])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('adds the personal-agent overlay rows only when personal-agent is requested', async () => {
    // The personal-agent rows live at the top level of the product patch (they
    // override bundle entries by id), so they are read back as id-keyed entries
    // rather than members of the `insert` block the rest of this suite checks.
    const byId = (entries: unknown[], id: string) =>
      entries.find(entry => (entry as { id?: string }).id === id)
    const stateDir = '/home/user/.dsh-superagent-state'

    const home = await mkdtemp(join(tmpdir(), 'desktop-product-personal-'))
    try {
      const file = await writeDesktopProductPatch(home, 'desktop', declared, {
        personalAgent: true, personalAgentStateDir: stateDir
      })
      const entries = loadOverlayPatches('test', file)
      // dsh-superagent gets the stateDir the bundle refuses to start without;
      // the desktop/office sources the bundle inserts disabled are re-enabled
      // here. The GitHub source is left as the bundle inserts it (disabled), so
      // superagent's setup does not require a GitHub repository or account.
      expect(byId(entries, 'dsh-superagent')).toMatchObject({ id: 'dsh-superagent', config: { stateDir } })
      expect(byId(entries, 'dsh-superagent-desktop')).toMatchObject({ id: 'dsh-superagent-desktop', disabled: false })
      expect(byId(entries, 'dsh-superagent-office')).toMatchObject({ id: 'dsh-superagent-office', disabled: false })
      expect(byId(entries, 'dsh-superagent-github')).toBeUndefined()
      // The TraeX bridge's own default model has been retired by the Trae server. The default moves to a model the
      // server offers, and the bridge adds the reasoning effort to requests for that model.
      const model = 'DeepSeek-V4.1-Flash-1214[1m]'
      expect(byId(entries, 'agent-default-model')).toEqual({ id: 'agent-default-model', config: { provider: 'traex', model } })
      expect(byId(entries, 'llm-traex-bridge')).toEqual({
        id: 'llm-traex-bridge', config: { defaultModel: model, defaultReasoningEffort: 'max' }
      })

      // Without the flag, none of the personal-agent rows are emitted.
      const plain = await writeDesktopProductPatch(home, 'desktop', declared)
      const plainEntries = loadOverlayPatches('test', plain)
      const plainIds = plainEntries.map(entry => (entry as { id?: string }).id)
      expect(plainIds.some(id => id?.startsWith('dsh-superagent'))).toBe(false)
      expect(plainIds).not.toContain('agent-default-model')
      expect(plainIds).not.toContain('llm-traex-bridge')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})
