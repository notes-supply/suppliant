import defaultTheme from "./default-theme.json"
import type { SuppliantTheme } from "./types"

let cachedSignature = ""
let cachedTheme: SuppliantTheme = defaultTheme as SuppliantTheme

export function getCachedTheme(): SuppliantTheme {
	return cachedTheme
}

/**
 * Lazily fetches theme.json (symlinked to Omarchy's rendered theme).
 * Cheap: returns immediately if the raw JSON hasn't changed.
 */
export async function loadOmarchyTheme(): Promise<{ theme: SuppliantTheme; changed: boolean }> {
	try {
		const url = chrome.runtime.getURL("theme.json")
		const res = await fetch(url, { cache: "no-store" })
		if (!res.ok) return { theme: cachedTheme, changed: false }
		const raw = await res.text()
		if (raw === cachedSignature) return { theme: cachedTheme, changed: false }
		const parsed = JSON.parse(raw) as Partial<SuppliantTheme>
		cachedTheme = { ...(defaultTheme as SuppliantTheme), ...parsed }
		cachedSignature = raw
		return { theme: cachedTheme, changed: true }
	} catch {
		return { theme: cachedTheme, changed: false }
	}
}

export function themeToCssVars(t: SuppliantTheme): string {
	return [
		`--sup-bg:${t.background}`,
		`--sup-bg-dark:${t.dark_background}`,
		`--sup-bg-darker:${t.darker_background}`,
		`--sup-bg-light:${t.lighter_background}`,
		`--sup-fg:${t.foreground}`,
		`--sup-fg-bright:${t.bright_foreground}`,
		`--sup-fg-dim:${t.dark_foreground}`,
		`--sup-accent:${t.accent}`,
		`--sup-selection:${t.selection}`,
		`--sup-muted:${t.muted}`,
		`--sup-red:${t.red}`,
		`--sup-green:${t.green}`,
		`--sup-yellow:${t.yellow}`,
		`--sup-blue:${t.blue}`,
		`--sup-magenta:${t.magenta}`,
		`--sup-cyan:${t.cyan}`,
	].join(";")
}
