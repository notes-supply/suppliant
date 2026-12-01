import type { SuppliantConfigOverride } from "suppliant"

// Copy to ~/.config/suppliant/config.ts (or $XDG_CONFIG_HOME/suppliant/config.ts).
// Running `mise run build` also generates ~/.config/suppliant/tsconfig.json for editor autocomplete.
export default {
	googleAccounts: [
		// { key: "w", label: "work", email: "you@company.com", colorKey: "blue" },
		// { key: "p", label: "personal", email: "you@gmail.com", colorKey: "green" },
	],
	extraSiteRules: [
		// { match: "https://www.netflix.com/*", mode: "ignore" },
		// { match: "https://www.youtube.com/*", keymaps: { j: null, k: null, l: null, f: null } },
	],
	normalKeymaps: {
		// Rebind or set to `null` to unbind any default key:
		// "<leader>d": "tab.close",
	},
} satisfies SuppliantConfigOverride
