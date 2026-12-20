import { afterAll, describe, expect, test } from "bun:test"

type Listener = (changes: Record<string, { newValue?: unknown }>, area: string) => void
const local: Record<string, unknown> = {}
const listeners = new Set<Listener>()

globalThis.chrome = {
	storage: {
		local: {
			get: async (keys: string[]) => Object.fromEntries(keys.filter((k) => k in local).map((k) => [k, local[k]])),
			set: async (items: Record<string, unknown>) => {
				Object.assign(local, items)
				const changes = Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { newValue: v }]))
				for (const listener of listeners) listener(changes, "local")
			},
		},
		onChanged: { addListener: (l: Listener) => listeners.add(l), removeListener: (l: Listener) => listeners.delete(l) },
	},
} as unknown as typeof chrome

const configModule = await import("../src/config")
const settings = await import("../src/settings")
const theme = await import("../src/shared/theme")

afterAll(() => {
	delete (globalThis as { chrome?: unknown }).chrome
})

describe("settings", () => {
	test("packaged config applies, and Ardia's live config wins over it", async () => {
		local[settings.SETTINGS_KEYS.config] = { leader: ",", extraSiteRules: [{ match: "/^https:\\/\\/ignored\\./", mode: "ignore" }] }
		await settings.loadSettings()
		expect(configModule.config.leader).toBe(",")
		const rule = configModule.compiledSiteRules.at(-1)!
		expect(rule.mode).toBe("ignore")
		expect(rule.regexes[0]!.test("https://ignored.example/")).toBe(true)

		let changes = 0
		settings.watchSettings(() => changes++)
		await settings.storeSettings({ [settings.SETTINGS_KEYS.liveConfig]: { leader: ";" } })
		expect(changes).toBe(1)
		expect(configModule.config.leader).toBe(";")

		await settings.storeSettings({ [settings.SETTINGS_KEYS.liveConfig]: { leader: ";" } })
		expect(changes).toBe(1)

		await settings.storeSettings({ [settings.SETTINGS_KEYS.liveConfig]: null })
		expect(configModule.config.leader).toBe(",")
	})

	test("live theme overrides the packaged theme and falls back to defaults", async () => {
		await settings.storeSettings({ [settings.SETTINGS_KEYS.theme]: { accent: "#111111" } })
		expect(theme.getCachedTheme().accent).toBe("#111111")
		await settings.storeSettings({ [settings.SETTINGS_KEYS.liveTheme]: { accent: "#222222" } })
		expect(theme.getCachedTheme().accent).toBe("#222222")
		await settings.storeSettings({ [settings.SETTINGS_KEYS.liveTheme]: null, [settings.SETTINGS_KEYS.theme]: null })
		expect(theme.getCachedTheme().accent).not.toBe("#111111")
	})
})
