import { call } from "ardia/browser"
import { command } from "ardia/chrome"
import { broadcast, disconnected, message, reload, reply, send } from "ardia/extensions"
import { changed, paths, readText, watch } from "ardia/fs"
import { activate, active, activeChanged, close, closed, list, open } from "ardia/tabs"
import {
	ARDIA_COMMANDS,
	ARDIA_TOPICS,
	type ArdiaSettings,
	type ArdiaTab,
	type ArdiaTabRequest,
	type ArdiaTabResult,
} from "../src/shared/ardia"

const ardiaConfig = paths().configDir
const configHome = ardiaConfig?.endsWith("/ardia") ? ardiaConfig.slice(0, -"/ardia".length) : "~/.config"
const CONFIG_FILE = `${configHome}/suppliant/config.json`
const THEME_FILES = [`${configHome}/suppliant/theme.json`, "~/.local/state/omarchy/current/theme/suppliant-theme.json"]
const WATCHED_FOLDERS = [`${configHome}/suppliant`, "~/.local/state/omarchy/current"]

async function readJson(path: string): Promise<unknown> {
	try {
		return JSON.parse(await readText(path))
	} catch {
		return null
	}
}

async function readSettings(): Promise<ArdiaSettings> {
	const config = await readJson(CONFIG_FILE)
	for (const file of THEME_FILES) {
		const theme = await readJson(file)
		if (theme) return { config, theme }
	}
	return { config, theme: null }
}

let lastSettings = ""

async function pushSettings(): Promise<void> {
	const settings = await readSettings()
	const text = JSON.stringify(settings)
	if (text === lastSettings) return
	lastSettings = text
	if (broadcast(ARDIA_TOPICS.settings, settings) === 0) reload()
}

let pushTimer: ReturnType<typeof setTimeout> | undefined

function schedulePush(): void {
	if (pushTimer !== undefined) clearTimeout(pushTimer)
	pushTimer = setTimeout(() => {
		pushTimer = undefined
		void pushSettings()
	}, 150)
}

const HELD_STEP_WINDOW_MS = 1000
let lastStep = { at: 0, delta: 0 }
let stepsPending = 0
const recent: string[] = []
const paletteClients: number[] = []
let tabQueue: Promise<unknown> = Promise.resolve()

activeChanged.on((tab) => {
	if (!tab) return
	const index = recent.indexOf(tab.id)
	if (index !== -1) recent.splice(index, 1)
	recent.unshift(tab.id)
	if (recent.length > 80) recent.length = 80
})

closed.on(({ id }) => {
	const index = recent.indexOf(id)
	if (index !== -1) recent.splice(index, 1)
})

function dropPaletteClient(client: number): void {
	const index = paletteClients.indexOf(client)
	if (index !== -1) paletteClients.splice(index, 1)
}

disconnected.on(({ client }) => dropPaletteClient(client))

function queuedStep(request: ArdiaTabRequest): Promise<ArdiaTabResult> {
	stepsPending++
	return queued(() => handleTab(request)).finally(() => {
		stepsPending--
	})
}

function queued<T>(run: () => Promise<T>): Promise<T> {
	const next = tabQueue.then(run, run)
	tabQueue = next.catch(() => {})
	return next
}

async function focusTab(target: ArdiaTabInfo, current: ArdiaTabInfo | undefined): Promise<void> {
	await activate(target.id)
	if (current && target.windowId !== current.windowId) await call("windows.focus", { window: target.windowId })
}

function currentWindowTabs(): { tabs: ArdiaTabInfo[]; current: ArdiaTabInfo } | null {
	const current = active()
	if (!current) return null
	const tabs = list()
		.filter((tab) => tab.windowId === current.windowId && tab.space === current.space)
		.sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER))
	return { tabs, current }
}

function listTabs(): ArdiaTab[] {
	return list()
		.filter((tab) => !tab.private)
		.map((tab) => ({
			id: tab.id,
			title: tab.title,
			url: tab.url,
			active: tab.active,
			pinned: tab.pinned,
			audible: tab.audible,
			lastActiveAt: tab.lastActiveAt,
		}))
}

async function handleTab(request: ArdiaTabRequest): Promise<ArdiaTabResult> {
	const window = currentWindowTabs()
	switch (request.action) {
		case "heldStep":
		case "step": {
			lastStep = { at: Date.now(), delta: request.delta }
			if (!window || window.tabs.length < 2) return { ok: true }
			const index = Math.max(0, window.tabs.findIndex((tab) => tab.id === window.current.id))
			const count = window.tabs.length
			await activate(window.tabs[(((index + request.delta) % count) + count) % count]!.id)
			return { ok: true }
		}
		case "edge": {
			const target = request.edge === "first" ? window?.tabs[0] : window?.tabs.at(-1)
			if (target) await activate(target.id)
			return { ok: true }
		}
		case "alternate": {
			const tabs = list().filter((tab) => !tab.private && tab.id !== window?.current.id)
			const previous = recent.map((id) => tabs.find((tab) => tab.id === id)).find((tab) => tab !== undefined)
			if (!previous) return { ok: false, error: "No previous tab" }
			await focusTab(previous, window?.current)
			return { ok: true }
		}
		case "activate": {
			const target = list().find((tab) => tab.id === request.id)
			if (!target) return { ok: false, error: "That tab is gone" }
			await focusTab(target, window?.current)
			return { ok: true }
		}
		case "close": {
			const id = request.id ?? window?.current.id
			if (id) await close(id)
			return { ok: true }
		}
		case "open":
			await open(request.url, { background: request.background, after: window?.current.id })
			return { ok: true }
		case "duplicate":
			if (window) await call("tabs.duplicate", { tab: window.current.id })
			return { ok: true }
	}
}

message.on((event) => {
	const requestId = event.requestId
	if (requestId === null) return
	const respond = (value: unknown) => reply(event.client, requestId, value)
	if (event.topic === ARDIA_TOPICS.settings) {
		void readSettings().then(respond)
	} else if (event.topic === ARDIA_TOPICS.tabs) {
		respond(listTabs())
	} else if (event.topic === ARDIA_TOPICS.bookmarks) {
		call("bookmarks.search", { limit: 1000 }).then(
			(result) => {
				const items = (result as { items?: Array<{ url?: string; title: string }> }).items ?? []
				respond(items.filter((item) => item.url).map((item) => ({ url: item.url, title: item.title })))
			},
			() => respond([]),
		)
	} else if (event.topic === ARDIA_TOPICS.tab) {
		const request = event.payload as ArdiaTabRequest
		if (request.action === "heldStep") {
			const recentStep = Date.now() - lastStep.at <= HELD_STEP_WINDOW_MS && Math.sign(lastStep.delta) === Math.sign(request.delta)
			if (!recentStep || stepsPending > 0) {
				respond({ ok: recentStep })
				return
			}
		}
		const run = request.action === "heldStep" || request.action === "step" ? queuedStep(request) : queued(() => handleTab(request))
		run.then(respond, (err: unknown) => respond({ ok: false, error: String(err) }))
	} else {
		respond(null)
	}
})

message.on((event) => {
	if (event.topic !== ARDIA_TOPICS.palette || event.requestId !== null) return
	dropPaletteClient(event.client)
	if ((event.payload as { open?: unknown } | null)?.open === true) paletteClients.push(event.client)
})

command.on((event) => {
	const delta = event.command === ARDIA_COMMANDS.tabNext ? 1 : event.command === ARDIA_COMMANDS.tabPrev ? -1 : 0
	if (delta === 0) return
	const paletteClient = paletteClients.at(-1)
	if (paletteClient !== undefined) send(paletteClient, ARDIA_TOPICS.command, { command: event.command })
	else void queuedStep({ action: "step", delta })
})

changed.on(() => schedulePush())
for (const folder of WATCHED_FOLDERS) watch(folder).catch(() => {})
void readSettings().then((settings) => {
	lastSettings = JSON.stringify(settings)
})
