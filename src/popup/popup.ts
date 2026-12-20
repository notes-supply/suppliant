import { PaletteWidget } from "../content/palette"
import { loadSettings, watchSettings } from "../settings"
import { getCachedTheme, themeToCssVars } from "../shared/theme"
import type { BgRequest, BgResponse, TabPushMessage } from "../shared/types"

async function boot(): Promise<void> {
	await loadSettings()
	document.documentElement.style.cssText = themeToCssVars(getCachedTheme())
	watchSettings(() => {
		document.documentElement.style.cssText = themeToCssVars(getCachedTheme())
	})

	const mount = document.getElementById("mount")
	if (!mount) return

	const widget = new PaletteWidget(
		mount,
		{
			sendBg: async (req: BgRequest): Promise<BgResponse> => {
				try {
					return (await chrome.runtime.sendMessage<BgResponse>(req)) ?? { ok: false }
				} catch (err) {
					return { ok: false, error: String(err) }
				}
			},
			onClose: () => window.close(),
		},
		true,
	)

	// Keep a lightweight port open while the popup exists so browser-level Ctrl+J/K
	// commands navigate the popup list instead of switching tabs.
	try {
		const port = chrome.runtime.connect({ name: "suppliant-palette" })
		port.onMessage.addListener((message) => {
			const msg = message as TabPushMessage | null
			if (msg?.type === "palette.move") {
				widget.move(msg.delta)
			}
		})
	} catch {
		// ignore
	}

	await widget.setMode("tabs")
}

void boot()
