import { applyConfig, type SuppliantConfigOverride } from "./config"
import { setTheme } from "./shared/theme"
import type { SuppliantTheme } from "./shared/types"

export const SETTINGS_KEYS = {
	config: "suppliant_config",
	liveConfig: "suppliant_config_live",
	theme: "suppliant_theme",
	liveTheme: "suppliant_theme_live",
} as const

export const IGNORE_OVERRIDES_KEY = "suppliant_ignore_overrides"

type SettingsKey = (typeof SETTINGS_KEYS)[keyof typeof SETTINGS_KEYS]
const KEYS = Object.values(SETTINGS_KEYS)

const stored: Partial<Record<SettingsKey, unknown>> = {}

function canonical(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(canonical)
	if (value && typeof value === "object") {
		return Object.fromEntries(
			Object.keys(value)
				.sort()
				.map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
		)
	}
	return value ?? null
}

export function sameJson(a: unknown, b: unknown): boolean {
	return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))
}

function apply(): void {
	const override = stored[SETTINGS_KEYS.liveConfig] ?? stored[SETTINGS_KEYS.config] ?? undefined
	try {
		applyConfig(override as SuppliantConfigOverride | undefined)
	} catch (err) {
		console.warn("[suppliant] ignoring invalid config", err)
	}
	const theme = stored[SETTINGS_KEYS.liveTheme] ?? stored[SETTINGS_KEYS.theme] ?? undefined
	setTheme(theme as Partial<SuppliantTheme> | undefined)
}

export function storedSettings(): Readonly<Partial<Record<SettingsKey, unknown>>> {
	return stored
}

export async function loadSettings(): Promise<void> {
	try {
		const values = await chrome.storage.local.get<Partial<Record<SettingsKey, unknown>>>(KEYS)
		for (const key of KEYS) stored[key] = values[key]
	} catch (err) {
		console.warn("[suppliant] couldn't read settings", err)
	}
	apply()
}

export function watchSettings(onChange: () => void, signal?: AbortSignal): void {
	const listener: chrome.storage.ChangeListener = (changes, area) => {
		if (area !== "local") return
		let changed = false
		for (const key of KEYS) {
			if (!(key in changes)) continue
			stored[key] = changes[key]!.newValue
			changed = true
		}
		if (!changed) return
		apply()
		onChange()
	}
	chrome.storage.onChanged.addListener(listener)
	signal?.addEventListener("abort", () => chrome.storage.onChanged.removeListener(listener), { once: true })
}

export async function storeSettings(values: Partial<Record<SettingsKey, unknown>>): Promise<void> {
	const current = await chrome.storage.local.get<Partial<Record<SettingsKey, unknown>>>(Object.keys(values))
	const next: Record<string, unknown> = {}
	for (const [key, value] of Object.entries(values)) {
		if (!sameJson(current[key as SettingsKey], value)) next[key] = value ?? null
	}
	if (Object.keys(next).length > 0) await chrome.storage.local.set(next)
}
