import type { SuppliantConfigOverride } from "suppliant"

// Power-user config with multi-account Google navigation and per-site rules.
// Copy to ~/.config/suppliant/config.ts and adjust emails/rules to taste.
export default {
	// Auto-generates:
	//   <leader>wg / <leader>wc / <leader>wd  -> jump or cycle Work Gmail / Calendar / Drive
	//   <leader>pg / <leader>pc / <leader>pd  -> jump or cycle Personal Gmail / Calendar / Drive
	//   <leader>Wg / <leader>Pg ...           -> open a fresh tab next to current
	//   <leader>ga                            -> switch account on the active Google tab
	googleAccounts: [
		{ key: "w", label: "work", email: "you@company.com", colorKey: "blue" },
		{ key: "p", label: "personal", email: "you@gmail.com", colorKey: "green" },
	],

	extraSiteRules: [
		// Let media players and canvas apps own all keys automatically (Alt+i overrides anytime).
		{
			match: ["https://www.netflix.com/*", "https://open.spotify.com/*"],
			mode: "ignore",
		},
		// On YouTube, let the player keep j/k/l/f/m while keeping Suppliant's <Space>d, <Space><Space>, Ctrl+j/k.
		{
			match: "https://www.youtube.com/watch*",
			keymaps: {
				j: null,
				k: null,
				l: null,
				f: null,
			},
		},
	],

	normalKeymaps: {
		// Unbind or rebind any default key:
		// x: "tab.close",
	},
} satisfies SuppliantConfigOverride
