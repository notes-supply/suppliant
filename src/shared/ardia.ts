export interface ArdiaBridge {
	pluginId: string
	send(topic: string, payload?: unknown): boolean
	request<T = unknown>(topic: string, payload?: unknown): Promise<T>
	on(topic: string, handler: (payload: unknown) => void): () => void
}

export function ardiaBridge(): ArdiaBridge | undefined {
	return (globalThis as { ardiaPluginBridge?: ArdiaBridge }).ardiaPluginBridge
}

export const ARDIA_TOPICS = {
	settings: "settings",
	command: "command",
	tabs: "tabs",
	tab: "tab",
	palette: "palette",
	bookmarks: "bookmarks",
} as const

export const ARDIA_COMMANDS = {
	tabNext: "suppliant.tabNext",
	tabPrev: "suppliant.tabPrev",
} as const

export interface ArdiaSettings {
	config: unknown
	theme: unknown
}

export interface ArdiaTab {
	id: string
	title: string
	url: string
	active: boolean
	pinned: boolean
	audible: boolean
	lastActiveAt: number
}

export type ArdiaTabRequest =
	| { action: "step"; delta: number }
	| { action: "heldStep"; delta: number }
	| { action: "edge"; edge: "first" | "last" }
	| { action: "alternate" }
	| { action: "activate"; id: string }
	| { action: "close"; id?: string }
	| { action: "open"; url: string; background: boolean }
	| { action: "duplicate" }

export interface ArdiaTabResult {
	ok: boolean
	error?: string
}
