import { type CompiledSiteRule, compileSiteRules, resolveConfig, type SuppliantConfig, type SuppliantConfigOverride } from "./config.defaults"

export type {
	CompiledSiteRule,
	KeymapOverrides,
	ResolvedSiteBehavior,
	SearchEngineConfig,
	SiteRule,
	SuppliantConfig,
	SuppliantConfigOverride,
} from "./config.defaults"
export { compileSiteRules, defaultConfig, resolveConfig, resolveSiteBehavior } from "./config.defaults"

export let config: SuppliantConfig = resolveConfig()
export let compiledSiteRules: CompiledSiteRule[] = compileSiteRules(config.siteRules)

export function applyConfig(override?: SuppliantConfigOverride): void {
	const next = resolveConfig(override)
	const rules = compileSiteRules(next.siteRules)
	config = next
	compiledSiteRules = rules
}
