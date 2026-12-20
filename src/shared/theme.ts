import defaultTheme from "./default-theme.json"
import type { SuppliantTheme } from "./types"

let cachedTheme: SuppliantTheme = defaultTheme as SuppliantTheme

export function getCachedTheme(): SuppliantTheme {
	return cachedTheme
}

export function setTheme(theme?: Partial<SuppliantTheme> | null): boolean {
	const next = { ...(defaultTheme as SuppliantTheme), ...(theme ?? {}) }
	if (Object.keys(next).every((key) => next[key as keyof SuppliantTheme] === cachedTheme[key as keyof SuppliantTheme])) return false
	cachedTheme = next
	return true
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
