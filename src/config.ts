import { compileSiteRules, resolveConfig } from "./config.defaults"
import userConfig from "./user-config"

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

export const config = resolveConfig(userConfig)
export const compiledSiteRules = compileSiteRules(config.siteRules)
