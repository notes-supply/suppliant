import { call } from "ardia/browser"
import { command } from "ardia/chrome"
import { broadcast, message, reload, reply } from "ardia/extensions"
import { changed, readText, watch } from "ardia/fs"
import { activate, active, close, list, open } from "ardia/tabs"
import {
	ARDIA_COMMANDS,
	ARDIA_TOPICS,
	type ArdiaSettings,
	type ArdiaTab,
	type ArdiaTabRequest,
	type ArdiaTabResult,
} from "../src/shared/ardia"

const CONFIG_FILE = "~/.config/suppliant/config.json"
const THEME_FILES = ["~/.config/suppliant/theme.json", "~/.local/state/omarchy/current/theme/suppliant-theme.json"]
const WATCHED_FOLDERS = ["~/.config/suppliant", "~/.local/state/omarchy/current"]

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
		case "step": {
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
			const previous = list()
				.filter((tab) => !tab.private && tab.id !== window?.current.id)
				.sort((a, b) => b.lastActiveAt - a.lastActiveAt)[0]
			if (!previous) return { ok: false, error: "No previous tab" }
			await activate(previous.id)
			return { ok: true }
		}
		case "activate":
			await activate(request.id)
			return { ok: true }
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
		void readSettings().then((settings) => {
			lastSettings = JSON.stringify(settings)
			respond(settings)
		})
	} else if (event.topic === ARDIA_TOPICS.tabs) {
		respond(listTabs())
	} else if (event.topic === ARDIA_TOPICS.tab) {
		handleTab(event.payload as ArdiaTabRequest).then(respond, (err: unknown) => respond({ ok: false, error: String(err) }))
	} else {
		respond(null)
	}
})

command.on((event) => {
	const delta = event.command === ARDIA_COMMANDS.tabNext ? 1 : event.command === ARDIA_COMMANDS.tabPrev ? -1 : 0
	if (delta === 0) return
	if (broadcast(ARDIA_TOPICS.command, { command: event.command }) === 0) void handleTab({ action: "step", delta })
})

changed.on(() => schedulePush())
for (const folder of WATCHED_FOLDERS) watch(folder).catch(() => {})
void readSettings().then((settings) => {
	lastSettings = JSON.stringify(settings)
})
