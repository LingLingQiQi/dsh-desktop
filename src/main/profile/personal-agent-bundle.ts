import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { profilePackageJsonPath } from '../recovery/plugin-recovery'

/**
 * The dsh-superagent bundle, linked from the prototype checkout into the desktop
 * profile so its `dsh.bundle.patch` layer loads (panel, sources, presets).
 */
const PERSONAL_AGENT_BUNDLE = 'dsh-superagent'

/**
 * The TraeX LLM provider bundle. superagent settings reference the `traex`
 * provider, so this bundle must load alongside dsh-superagent or model
 * resolution fails with modelUnavailable.
 */
const TRAEX_BRIDGE_BUNDLE = '@byted/dsh-traex-bridge'
const TRAEX_BRIDGE_VERSION = '^0.2.0'

/** The desktop profile manifest shape this module reads and writes. */
interface ProfileManifest {
  dependencies?: Record<string, string>
  dsh?: {
    profile?: {
      bundles?: string[]
    }
  }
}

/**
 * Resolve the personal-agent bundle checkout path from the environment.
 * Returns `undefined` when `DSH_DESKTOP_PERSONAL_AGENT_BUNDLE` is unset, in
 * which case the launcher skips bundle linking.
 */
export function personalAgentBundlePath(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const path = env.DSH_DESKTOP_PERSONAL_AGENT_BUNDLE
  return path === undefined || path === '' ? undefined : path
}

/**
 * Declare the dsh-superagent and TraeX bridge bundles in the desktop profile
 * manifest so the Host loads them on the next boot. `dsh-superagent` is a local
 * `link:` dependency on the prototype checkout; `@byted/dsh-traex-bridge` is
 * installed from the registry. The spec lives in the profile manifest under
 * `userData/harness` (runtime user data), not in committed code, so it carries
 * no machine-absolute path in source. Existing bundles are preserved (app-boot
 * treats an absent `dsh.profile.bundles` as empty, so the base bundles the
 * desktop profile already lists must stay). Idempotent.
 * @returns true when the manifest was changed.
 */
export async function ensurePersonalAgentBundleDeclaration(dshHome: string, bundlePath: string): Promise<boolean> {
  if (!existsSync(join(bundlePath, 'package.json'))) {
    throw new Error(`dsh desktop: personal agent bundle not found at ${bundlePath}`)
  }
  const manifestPath = profilePackageJsonPath(dshHome, 'desktop')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as ProfileManifest
  const dependencies = manifest.dependencies ?? {}
  const bundles = manifest.dsh?.profile?.bundles ?? []
  const linkSpec = `link:${bundlePath}`
  const hasSuperagent = dependencies[PERSONAL_AGENT_BUNDLE] === linkSpec && bundles.includes(PERSONAL_AGENT_BUNDLE)
  const hasTraex = dependencies[TRAEX_BRIDGE_BUNDLE] !== undefined && bundles.includes(TRAEX_BRIDGE_BUNDLE)
  if (hasSuperagent && hasTraex) return false
  manifest.dependencies = {
    ...dependencies,
    [PERSONAL_AGENT_BUNDLE]: linkSpec,
    [TRAEX_BRIDGE_BUNDLE]: dependencies[TRAEX_BRIDGE_BUNDLE] ?? TRAEX_BRIDGE_VERSION
  }
  manifest.dsh = {
    ...(manifest.dsh ?? {}),
    profile: {
      ...(manifest.dsh?.profile ?? {}),
      bundles: Array.from(new Set([...bundles, PERSONAL_AGENT_BUNDLE, TRAEX_BRIDGE_BUNDLE]))
    }
  }
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return true
}

/**
 * The npm registry that serves the `@byted` scope. `@byted/dsh-traex-bridge`
 * is not published to the public npm registry, so the profile install resolves
 * it from the bytedance package mirror. Overridable for off-network or mirrored
 * setups via `DSH_DESKTOP_BYTED_REGISTRY`.
 */
const DEFAULT_BYTED_REGISTRY = 'https://bnpm.byted.org/'

/**
 * Resolve the `@byted` npm registry URL from the environment, defaulting to the
 * bytedance package mirror that hosts the TraeX bridge.
 */
export function bytedRegistryUrl(env: NodeJS.ProcessEnv = process.env): string {
  return env.DSH_DESKTOP_BYTED_REGISTRY ?? DEFAULT_BYTED_REGISTRY
}

/**
 * Ensure the desktop profile has a `.npmrc` that points the `@byted` scope at
 * its registry. Without it the personal-agent profile install fails to resolve
 * `@byted/dsh-traex-bridge` (`ERR_PNPM_FETCH_404` against the public registry),
 * because the default registry does not carry that package. pnpm reads `.npmrc`
 * from the profile directory it runs in, so this file scopes the override to the
 * install without touching the user's global config. Existing non-`@byted`
 * lines are preserved; an existing `@byted:registry` line is replaced.
 * Idempotent.
 * @returns true when the file was created or changed.
 */
export async function ensurePersonalAgentNpmrc(dshHome: string, registryUrl: string): Promise<boolean> {
  const npmrcPath = join(dirname(profilePackageJsonPath(dshHome, 'desktop')), '.npmrc')
  let existing = ''
  try {
    existing = await readFile(npmrcPath, 'utf8')
  } catch {
    // No existing .npmrc; one will be created.
  }
  const preserved = existing
    .split(/\r?\n/u)
    .filter((line) => line.trim() !== '' && !/^@byted:registry\s*=/u.test(line))
  const desired = `${[...preserved, `@byted:registry=${registryUrl}`].join('\n')}\n`
  if (existing === desired) return false
  await writeFile(npmrcPath, desired, 'utf8')
  return true
}
