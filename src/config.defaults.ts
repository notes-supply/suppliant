import type { ActionId, GoogleAccountConfig, GoogleAppConfig } from "./shared/types"
import { compileUrlPattern, type UrlPattern } from "./shared/url-match"

export interface SearchEngineConfig {
	name: string
	url: string // `%s` is replaced with the encoded query
	suggest?: string
}

export type KeymapOverrides = Record<string, ActionId | null>

export interface SiteRule {
	match: UrlPattern | UrlPattern[]
	/** Optional initial mode when opening a matching URL. */
	mode?: "ignore" | "normal"
	/** Per-site normal-mode keymap additions or `null` unbindings. */
	keymaps?: KeymapOverrides
}

export interface SuppliantConfig {
	leader: string
	hintChars: string
	scrollStepPx: number
	halfPageRatio: number
	smoothScroll: boolean
	defaultSearchEngine: string
	searchEngines: Record<string, SearchEngineConfig>
	searchSuggestions: boolean
	googleAccounts: GoogleAccountConfig[]
	googleApps: GoogleAppConfig[]
	/** Keys that toggle Ignore mode from any mode (note: Chrome reserves Shift+Esc for Task Manager). */
	ignoreToggleKeys: string[]
	// Opt-in: include `chrome://*/*` in dist/manifest.json (requires unbranded Chromium + `--extensions-on-chrome-urls`).
	enableChromeUrls: boolean
	/** Per-site mode and keymap overrides evaluated in order. */
	siteRules: SiteRule[]
	/** Keys that also work while in insert mode (disabled in ignore mode & inside palette). */
	insertKeymaps: Record<string, ActionId>
	normalKeymaps: Record<string, ActionId>
}

export interface SuppliantConfigOverride {
	leader?: string
	hintChars?: string
	scrollStepPx?: number
	halfPageRatio?: number
	smoothScroll?: boolean
	defaultSearchEngine?: string
	searchEngines?: Record<string, SearchEngineConfig | null>
	searchSuggestions?: boolean
	googleAccounts?: GoogleAccountConfig[]
	googleApps?: GoogleAppConfig[]
	ignoreToggleKeys?: string[]
	enableChromeUrls?: boolean
	/** Replaces default siteRules if set. */
	siteRules?: SiteRule[]
	/** Appends extra siteRules on top of defaults without losing them. */
	extraSiteRules?: SiteRule[]
	insertKeymaps?: KeymapOverrides
	normalKeymaps?: KeymapOverrides
}

export const defaultConfig: SuppliantConfig = {
	leader: "<Space>",
	hintChars: "sadfjklewcmpgh",
	scrollStepPx: 72,
	halfPageRatio: 0.5,
	smoothScroll: false,

	defaultSearchEngine: "g",
	searchEngines: {
		g: { name: "Google", url: "https://www.google.com/search?q=%s", suggest: "https://www.google.com/complete/search?client=chrome&q=%s" },
		gh: { name: "GitHub", url: "https://github.com/search?q=%s" },
		cr: { name: "crates.io", url: "https://crates.io/search?q=%s" },
		dr: { name: "docs.rs", url: "https://docs.rs/releases/search?query=%s" },
		mdn: { name: "MDN", url: "https://developer.mozilla.org/en-US/search?q=%s" },
		arch: { name: "Arch Wiki", url: "https://wiki.archlinux.org/index.php?search=%s" },
		yt: { name: "YouTube", url: "https://www.youtube.com/results?search_query=%s" },
	},
	searchSuggestions: true,

	googleAccounts: [],
	googleApps: [
		{ key: "g", name: "Gmail", url: "https://mail.google.com/mail/", origin: "https://mail.google.com" },
		{ key: "c", name: "Calendar", url: "https://calendar.google.com/calendar/r", origin: "https://calendar.google.com" },
		{ key: "d", name: "Drive", url: "https://drive.google.com/drive/", origin: "https://drive.google.com" },
	],

	ignoreToggleKeys: ["<A-i>", "<C-Escape>", "<S-Escape>"],
	enableChromeUrls: false,

	siteRules: [
		{
			match: [
				"https://www.figma.com/*",
				"https://excalidraw.com/*",
				"https://monkeytype.com/*",
				"https://docs.google.com/spreadsheets/*",
			],
			mode: "ignore",
		},
	],

	insertKeymaps: {
		"<C-j>": "tab.next",
		"<C-k>": "tab.prev",
	},

	normalKeymaps: {
		// Scrolling (all support numeric counts, e.g. 5j, 3k)
		j: "scroll.down",
		k: "scroll.up",
		h: "scroll.left",
		l: "scroll.right",
		d: "scroll.halfDown",
		u: "scroll.halfUp",
		gg: "scroll.top",
		G: "scroll.bottom",

		// History & reload (H/L support counts)
		H: "nav.back",
		L: "nav.forward",
		r: "nav.reload",
		R: "nav.reloadHard",

		// Tabs (gt/gT/J/K/<C-j>/<C-k> support counts)
		"<C-j>": "tab.next",
		"<C-k>": "tab.prev",
		"<leader>d": "tab.close",
		X: "tab.restore",
		"<leader>u": "tab.restore",
		gt: "tab.next",
		gT: "tab.prev",
		J: "tab.next",
		K: "tab.prev",
		g0: "tab.first",
		"g$": "tab.last",
		"<C-6>": "tab.alternate",
		"<leader><Tab>": "tab.alternate",
		t: "tab.new",
		yt: "tab.duplicate",
		"<leader>p": "tab.pin",
		"<leader>m": "tab.mute",

		// Hints
		f: "hint.open",
		F: "hint.openNewTab",
		s: "hint.cursor",
		yf: "hint.yank",

		// Yank
		yy: "yank.url",

		// Fuzzy palettes (Ctrl+j / Ctrl+k navigation)
		"<leader><Space>": "palette.tabs",
		o: "palette.omni",
		O: "palette.omniNewTab",
		":": "palette.commands",

		// Modes
		i: "mode.insert",
		"<leader>i": "mode.ignore",

		// Site reset
		"<leader>cs": "site.reset",

		// Google multi-account switcher (account chords are auto-generated from googleAccounts)
		"<leader>ga": "google.switchAccount",
	},
}

function mergeMap<T>(base: Record<string, T>, overrides?: Record<string, T | null>): Record<string, T> {
	const out: Record<string, T> = { ...base }
	if (!overrides) return out
	for (const [k, v] of Object.entries(overrides)) {
		if (v === null) delete out[k]
		else out[k] = v
	}
	return out
}

/**
 * Pure config builder: merges defaults, auto-wires Google account chords
 * (`<leader>{acct}{app}` to jump/cycle, `<leader>{ACCT}{app}` to open fresh),
 * and applies user overrides (where `null` unbinds a key or engine).
 */
export function resolveConfig(override?: SuppliantConfigOverride): SuppliantConfig {
	const googleAccounts = override?.googleAccounts ?? defaultConfig.googleAccounts
	const googleApps = override?.googleApps ?? defaultConfig.googleApps

	const generatedGoogleMaps: Record<string, ActionId> = {}
	for (const acct of googleAccounts) {
		for (const app of googleApps) {
			generatedGoogleMaps[`<leader>${acct.key}${app.key}`] = `google.open:${acct.key}:${app.key}`
			generatedGoogleMaps[`<leader>${acct.key.toUpperCase()}${app.key}`] = `google.new:${acct.key}:${app.key}`
		}
	}

	const baseSiteRules = override?.siteRules ?? defaultConfig.siteRules
	const siteRules = override?.extraSiteRules ? [...baseSiteRules, ...override.extraSiteRules] : baseSiteRules

	return {
		leader: override?.leader ?? defaultConfig.leader,
		hintChars: override?.hintChars ?? defaultConfig.hintChars,
		scrollStepPx: override?.scrollStepPx ?? defaultConfig.scrollStepPx,
		halfPageRatio: override?.halfPageRatio ?? defaultConfig.halfPageRatio,
		smoothScroll: override?.smoothScroll ?? defaultConfig.smoothScroll,
		defaultSearchEngine: override?.defaultSearchEngine ?? defaultConfig.defaultSearchEngine,
		searchEngines: mergeMap(defaultConfig.searchEngines, override?.searchEngines),
		searchSuggestions: override?.searchSuggestions ?? defaultConfig.searchSuggestions,
		googleAccounts,
		googleApps,
		ignoreToggleKeys: override?.ignoreToggleKeys ?? defaultConfig.ignoreToggleKeys,
		enableChromeUrls: override?.enableChromeUrls ?? defaultConfig.enableChromeUrls,
		siteRules,
		insertKeymaps: mergeMap(defaultConfig.insertKeymaps, override?.insertKeymaps),
		normalKeymaps: mergeMap(
			{ ...defaultConfig.normalKeymaps, ...generatedGoogleMaps },
			override?.normalKeymaps,
		),
	}
}

export interface CompiledSiteRule {
	regexes: RegExp[]
	mode?: "ignore" | "normal"
	keymaps?: KeymapOverrides
}

export function compileSiteRules(rules: SiteRule[]): CompiledSiteRule[] {
	return rules.map((rule) => ({
		regexes: (Array.isArray(rule.match) ? rule.match : [rule.match]).map(compileUrlPattern),
		mode: rule.mode,
		keymaps: rule.keymaps,
	}))
}

export interface ResolvedSiteBehavior {
	initialMode: "ignore" | "normal"
	normalKeymaps: Record<string, ActionId>
}

/**
 * Evaluate all matching site rules for a URL in order, producing its initial mode
 * and effective normal-mode keymaps.
 */
export function resolveSiteBehavior(
	baseNormalKeymaps: Record<string, ActionId>,
	rules: CompiledSiteRule[],
	url: string,
): ResolvedSiteBehavior {
	let initialMode: "ignore" | "normal" = "normal"
	let effectiveMaps = baseNormalKeymaps
	let cloned = false

	for (const rule of rules) {
		if (!rule.regexes.some((re) => re.test(url))) continue
		if (rule.mode) initialMode = rule.mode
		if (rule.keymaps) {
			if (!cloned) {
				effectiveMaps = { ...baseNormalKeymaps }
				cloned = true
			}
			for (const [k, v] of Object.entries(rule.keymaps)) {
				if (v === null) delete effectiveMaps[k]
				else effectiveMaps[k] = v
			}
		}
	}

	return { initialMode, normalKeymaps: effectiveMaps }
}
