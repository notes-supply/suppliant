import { SETTINGS_KEYS, storeSettings } from "../settings"
import {
	ARDIA_TOPICS,
	type ArdiaSettings,
	type ArdiaTab,
	type ArdiaTabRequest,
	type ArdiaTabResult,
	ardiaBridge,
} from "../shared/ardia"

export const bridge = ardiaBridge()

export async function ardiaTab(request: ArdiaTabRequest): Promise<ArdiaTabResult> {
	if (!bridge) return { ok: false, error: "Ardia isn't connected" }
	return bridge.request<ArdiaTabResult>(ARDIA_TOPICS.tab, request)
}

export async function ardiaTabs(): Promise<ArdiaTab[]> {
	if (!bridge) return []
	return bridge.request<ArdiaTab[]>(ARDIA_TOPICS.tabs)
}

function storeArdiaSettings(payload: unknown): Promise<void> {
	const settings = payload as Partial<ArdiaSettings> | null
	return storeSettings({
		[SETTINGS_KEYS.liveConfig]: settings?.config ?? null,
		[SETTINGS_KEYS.liveTheme]: settings?.theme ?? null,
	})
}

export function connectArdia(onCommand: (command: string) => void): void {
	if (!bridge) return
	bridge.on(ARDIA_TOPICS.settings, (payload) => void storeArdiaSettings(payload))
	bridge.on(ARDIA_TOPICS.command, (payload) => {
		const command = (payload as { command?: unknown } | null)?.command
		if (typeof command === "string") onCommand(command)
	})
	bridge.request(ARDIA_TOPICS.settings).then(storeArdiaSettings, (err) => console.warn("[suppliant] Ardia settings failed", err))
}
