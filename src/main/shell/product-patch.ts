import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Scalar, stringify } from 'yaml'
import { parseDeclaredHostPlugins } from '../../shared/host-plugin-name'

/** Product metadata is authoritative; never discover a product through a parent checkout. */

interface DesktopInsertRow {
  id: string
  name: string
  config?: Record<string, unknown>
}

type DesktopPatchEntry =
  | { id: string, disabled: boolean, config?: Record<string, unknown> }
  | { id: string, config: Record<string, unknown> }
  | { insert: readonly DesktopInsertRow[] }

function jsExpr(expression: string): Scalar<string> {
  const node = new Scalar(expression)
  node.tag = '!!js'
  return node
}

function declaredHostPluginRows(metadata: unknown): DesktopInsertRow[] {
  return (parseDeclaredHostPlugins(metadata) ?? []).map(name => ({ id: name, name }))
}

/**
 * Desktop profile overlay. Analytics and the official account page stay off.
 * The official sidebar brand is replaced by the product client UI.
 * The normal profile also mounts workbenches, the plugin market installer,
 * Office, and PPT. Safe Mode keeps the account and brand overlay only.
 */
const DESKTOP_PRODUCT_PATCH_BASE_ENTRIES: readonly DesktopPatchEntry[] = [
  // Desktop authenticates only through the credential handed to its owned Host.
  { id: 'authentication-token', disabled: true },
  { id: 'desktop-product-telemetry', disabled: true },
  { id: 'product-analytics', disabled: true },
  { id: 'ui-settings-account', disabled: true },
  { id: 'ui-account-notifications', disabled: true },
  { id: 'ui-brand-official', disabled: true },
  { id: 'deepseek-account', config: { desktopPlatform: null } }
]

const DESKTOP_CLIENT_UI_ROW: DesktopInsertRow = {
  id: 'dsh-desktop-client-ui',
  name: 'dsh-desktop-client-ui'
}

function desktopNormalRows(): DesktopInsertRow[] {
  return [
    {
      id: 'dsh-desktop-workbenches',
      name: 'dsh-desktop-workbenches',
      config: { root: jsExpr("dshHomePath('desktop-workbenches')") }
    },
    {
      id: 'dsh-desktop-market-installer',
      name: 'dsh-desktop-market-installer'
    },
    {
      id: 'dsh-desktop-office',
      name: 'dsh-desktop-office',
      config: {
        resources: jsExpr('process.env.DSH_DESKTOP_OFFICE_RESOURCES'),
        cli: jsExpr('process.env.DSH_DESKTOP_OFFICE_CLI')
      }
    },
    // Keep the existing kimi-ppt directory so projects created by the previous shell still open.
    {
      id: 'dsh-ppt-composer',
      name: 'dsh-ppt-composer',
      config: { root: jsExpr("dshHomePath('kimi-ppt')") }
    }
  ]
}

/**
 * Personal-agent overlay on the dsh-superagent bundle layer. The bundle inserts
 * dsh-superagent without stateDir (the profile must supply it, else the plugin
 * refuses to start) and inserts the desktop/office/github sources disabled; the
 * rows here supply stateDir and re-enable the sources. GitHub is enabled with a
 * dev stand-in gh because superagent setup's resolveDeployment probes run
 * unconditionally rather than being gated by the source's enabled flag, so the
 * stand-in config must be present for the orchestrator to activate; polling is
 * silenced separately at runtime via PUT source:github enabled=false.
 */
function personalAgentConfigRows(stateDir: string, ghCliPath: string): DesktopPatchEntry[] {
  return [
    { id: 'dsh-superagent', config: { stateDir } },
    { id: 'dsh-superagent-desktop', disabled: false },
    { id: 'dsh-superagent-office', disabled: false },
    { id: 'dsh-superagent-github', disabled: false, config: { repository: 'local/stand-in', cli: ghCliPath } }
  ]
}

// Windows development only. The packaged overlay never includes this row.
// @deepseek-ai/dsh-hmr waits forever for a watcher ready event on Windows.
const WINDOWS_DEV_HMR_DISABLE_ENTRY: DesktopPatchEntry = {
  id: 'hmr',
  disabled: true
}

function desktopPatchEntries(
  mode: DesktopProductPatchMode,
  metadata?: unknown,
  options?: { skipBlockingHmr?: boolean, personalAgent?: boolean, personalAgentStateDir?: string, personalAgentGhCli?: string }
): DesktopPatchEntry[] {
  const insertRows: DesktopInsertRow[] = mode === 'safe'
    ? [DESKTOP_CLIENT_UI_ROW]
    : [DESKTOP_CLIENT_UI_ROW, ...declaredHostPluginRows(metadata), ...desktopNormalRows()]
  const personalAgentRows = options?.personalAgent === true && mode !== 'safe'
    && options.personalAgentStateDir !== undefined && options.personalAgentGhCli !== undefined
    ? personalAgentConfigRows(options.personalAgentStateDir, options.personalAgentGhCli)
    : []
  return [
    ...DESKTOP_PRODUCT_PATCH_BASE_ENTRIES,
    { insert: insertRows },
    ...personalAgentRows,
    ...(options?.skipBlockingHmr === true ? [WINDOWS_DEV_HMR_DISABLE_ENTRY] : [])
  ]
}

export const DESKTOP_SAFE_PRODUCT_PATCH = stringify(desktopPatchEntries('safe'), { lineWidth: 0 })

export function buildDesktopProductPatch(metadata?: unknown): string {
  return stringify(desktopPatchEntries('desktop', metadata), { lineWidth: 0 })
}

export const DESKTOP_PRODUCT_PATCH = buildDesktopProductPatch()

export type DesktopProductPatchMode = 'desktop' | 'safe'

export async function writeDesktopProductPatch(
  dshHome: string,
  mode: DesktopProductPatchMode = 'desktop',
  metadata?: unknown,
  options?: { skipBlockingHmr?: boolean, personalAgent?: boolean, personalAgentStateDir?: string, personalAgentGhCli?: string }
): Promise<string> {
  await mkdir(dshHome, { recursive: true })
  const path = join(dshHome, 'desktop-product.patch.yml')
  const text = stringify(desktopPatchEntries(mode, metadata, options), { lineWidth: 0 })
  await writeFile(path, text)
  return path
}
