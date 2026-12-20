interface ArdiaEvent<T> {
	on(handler: (event: T) => void): () => void
}

interface ArdiaTabInfo {
	id: string
	windowId: string
	url: string
	title: string
	space: string
	active: boolean
	pinned: boolean
	audible: boolean
	order: number | null
	lastActiveAt: number
	private: boolean
}

declare module "ardia/browser" {
	export function call(method: string, params?: Record<string, unknown>): Promise<unknown>
}

declare module "ardia/chrome" {
	export const command: ArdiaEvent<{ command: string }>
}

declare module "ardia/extensions" {
	export const message: ArdiaEvent<{ client: number; topic: string; payload: unknown; requestId: number | null }>
	export const disconnected: ArdiaEvent<{ client: number }>
	export function send(client: number, topic: string, payload: unknown): void
	export function broadcast(topic: string, payload: unknown): number
	export function reply(client: number, requestId: number, payload: unknown): void
	export function reload(): boolean
}

declare module "ardia/fs" {
	export const changed: ArdiaEvent<{ id: number; path: string; kind: "created" | "modified" | "removed" }>
	export function paths(): { storageDir: string; pluginDir: string; homeDir: string | null; dataDir: string | null; configDir: string | null }
	export function readText(path: string): Promise<string>
	export function watch(path: string): Promise<number>
}

declare module "ardia/tabs" {
	export const activeChanged: ArdiaEvent<ArdiaTabInfo | null>
	export const closed: ArdiaEvent<{ id: string }>
	export function active(): ArdiaTabInfo | null
	export function list(): ArdiaTabInfo[]
	export function activate(tabId: string): Promise<void>
	export function close(tabId: string): Promise<void>
	export function open(url: string, options?: { background?: boolean; after?: string }): Promise<string | null>
}
