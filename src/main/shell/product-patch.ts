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
 * rows here supply stateDir and re-enable the desktop and office sources. The
 * GitHub source stays disabled: superagent's setup checks the GitHub repository
 * and CLI only once that source is enabled, so desktop requests route without a
 * GitHub account.
 *
 * The TraeX bridge's own patch names a default model the Trae server has retired,
 * so every request made with it fails. Two rows move the default to a model the
 * server offers: the Max variant (`[1m]`) of DeepSeek-V4.1-Flash-1214 at reasoning
 * effort `max`. `agent-default-model` is the model a Session with no model of its
 * own uses. The bridge row names the same model so that the bridge adds the
 * reasoning effort to requests for it; a patch row's `config` replaces the entry's
 * config, and the bridge's other fields have defaults, so these two are all it needs.
 */
function personalAgentConfigRows(stateDir: string): DesktopPatchEntry[] {
  const model = 'DeepSeek-V4.1-Flash-1214[1m]'
  return [
    { id: 'dsh-superagent', config: { stateDir } },
    { id: 'dsh-superagent-desktop', disabled: false },
    { id: 'dsh-superagent-office', disabled: false },
    { id: 'agent-default-model', config: { provider: 'traex', model } },
    { id: 'llm-traex-bridge', config: { defaultModel: model, defaultReasoningEffort: 'max' } }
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
  options?: { skipBlockingHmr?: boolean, personalAgent?: boolean, personalAgentStateDir?: string }
): DesktopPatchEntry[] {
  const insertRows: DesktopInsertRow[] = mode === 'safe'
    ? [DESKTOP_CLIENT_UI_ROW]
    : [DESKTOP_CLIENT_UI_ROW, ...declaredHostPluginRows(metadata), ...desktopNormalRows()]
  const personalAgentRows = options?.personalAgent === true && mode !== 'safe' && options.personalAgentStateDir !== undefined
    ? personalAgentConfigRows(options.personalAgentStateDir)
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
  options?: { skipBlockingHmr?: boolean, personalAgent?: boolean, personalAgentStateDir?: string }
): Promise<string> {
  await mkdir(dshHome, { recursive: true })
  const path = join(dshHome, 'desktop-product.patch.yml')
  const text = stringify(desktopPatchEntries(mode, metadata, options), { lineWidth: 0 })
  await writeFile(path, text)
  return path
}
