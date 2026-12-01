import type { SuppliantConfigOverride } from "suppliant"

// Minimal starter config — copy to ~/.config/suppliant/config.ts
export default {
	leader: "<Space>",
	scrollStepPx: 72,
	searchEngines: {
		g: { name: "Google", url: "https://www.google.com/search?q=%s" },
		gh: { name: "GitHub", url: "https://github.com/search?q=%s" },
		cr: { name: "crates.io", url: "https://crates.io/search?q=%s" },
		dr: { name: "docs.rs", url: "https://docs.rs/releases/search?query=%s" },
	},
} satisfies SuppliantConfigOverride
