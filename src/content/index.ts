import { SETTINGS_KEYS, sameJson, storedSettings, storeSettings } from "../settings"
import { startContent } from "./core"
import { initGoogleFaviconDecorator } from "./google-favicon"
import { PaletteOverlay } from "./palette"

async function refreshPackagedTheme(): Promise<void> {
	const stored = storedSettings()
	if (stored[SETTINGS_KEYS.liveTheme] || !stored[SETTINGS_KEYS.theme]) return
	try {
		const res = await fetch(chrome.runtime.getURL("theme.json"), { cache: "no-store" })
		if (!res.ok) return
		const theme: unknown = await res.json()
		if (!sameJson(theme, stored[SETTINGS_KEYS.theme])) {
			await storeSettings({ [SETTINGS_KEYS.theme]: theme })
		}
	} catch {}
}

let googleDecorator: AbortController | null = null

function restartGoogleDecorator(signal: AbortSignal): void {
	googleDecorator?.abort()
	if (signal.aborted) return
	googleDecorator = new AbortController()
	initGoogleFaviconDecorator(googleDecorator.signal)
}

const runtime = startContent({
	createPalette: (rt) => {
		const overlay = new PaletteOverlay({ sendBg: rt.sendBg, onRequestExit: rt.leavePalette })
		return {
			open: (mode) => void overlay.open(mode),
			clear: () => overlay.clear(),
			applyTheme: () => overlay.applyTheme(),
			prefetch: (mode) => overlay.prefetch(mode),
		}
	},
	onReady: (rt) => {
		restartGoogleDecorator(rt.signal)
		void refreshPackagedTheme()
	},
	onSettingsChanged: () => restartGoogleDecorator(runtime.signal),
})

runtime.signal.addEventListener("abort", () => googleDecorator?.abort(), { once: true })
window.addEventListener("focus", () => void refreshPackagedTheme(), { signal: runtime.signal })
document.addEventListener(
	"visibilitychange",
	() => {
		if (!document.hidden) void refreshPackagedTheme()
	},
	{ signal: runtime.signal },
)
