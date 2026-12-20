import { compiledSiteRules, config, resolveSiteBehavior } from "../config"
import { IGNORE_OVERRIDES_KEY, loadSettings, SETTINGS_KEYS, storeSettings, watchSettings } from "../settings"
import { ARDIA_COMMANDS, ARDIA_TOPICS } from "../shared/ardia"
import { shareSite } from "../shared/share-sites"
import type { BgRequest, BgResponse, TabPushMessage } from "../shared/types"
import { ardiaTab, bridge, connectArdia } from "./ardia"
import { forgetTabGoogleAccount, openOrCycleGoogleApp, recordTabGoogleAccount, switchCurrentTabGoogleAccount } from "./google"
import {
	handleCrossFrameHintKey,
	recordFrameHintCount,
	startCrossFrameHints,
	stopCrossFrameHints,
} from "./hints-coordinator"
import { forgetOpenTabs, omniSearch, refreshOmniData } from "./omnibox"
import { queryPaletteItems } from "./palette-data"
import { sharingLink } from "./sharing"
import { resetActiveOrigin } from "./site-reset"

const MRU_STORAGE_KEY = "suppliant_mru_tabs"
const settingsReady = loadSettings()
watchSettings(() => {})

let mruCache: number[] | null = null
let mruSaveTimer: ReturnType<typeof setTimeout> | undefined
let ignoreOverrides: Record<string, boolean> | null = null
let activePalettePort: chrome.runtime.Port | null = null

// Live in-memory tab-order cache per window so Ctrl+j/k runs in O(1) with ZERO chrome.tabs.query() calls.
const windowTabs = new Map<number, number[]>()
const activeTabByWindow = new Map<number, number>()
const inFlightStepsByWindow = new Map<number, number>()
let lastFocusedWindowId: number | null = null
let initialHydration: Promise<void> | null = null

async function hydrateWindowTabs(windowId: number): Promise<number[]> {
	const tabs = await chrome.tabs.query({ windowId })
	tabs.sort((a, b) => a.index - b.index)
	const ids: number[] = []
	for (const t of tabs) {
		if (t.id === undefined) continue
		ids.push(t.id)
		if (t.active && !(inFlightStepsByWindow.get(windowId) ?? 0)) {
			activeTabByWindow.set(windowId, t.id)
		}
	}
	windowTabs.set(windowId, ids)
	return ids
}

function hydrateAllWindows(): Promise<void> {
	if (initialHydration) return initialHydration
	initialHydration = chrome.tabs
		.query({})
		.then((tabs) => {
			const byWin = new Map<number, chrome.tabs.Tab[]>()
			for (const t of tabs) {
				let list = byWin.get(t.windowId)
				if (!list) {
					list = []
					byWin.set(t.windowId, list)
				}
				list.push(t)
			}
			windowTabs.clear()
			for (const [winId, list] of byWin) {
				list.sort((a, b) => a.index - b.index)
				const ids: number[] = []
				for (const t of list) {
					if (t.id === undefined) continue
					ids.push(t.id)
					if (t.active && !(inFlightStepsByWindow.get(winId) ?? 0)) {
						activeTabByWindow.set(winId, t.id)
					}
				}
				windowTabs.set(winId, ids)
			}
		})
		.finally(() => {
			initialHydration = null
		})
	return initialHydration
}

if (!bridge) void hydrateAllWindows().catch(() => {})

chrome.runtime.onConnect.addListener((port) => {
	if (port.name !== "suppliant-palette") return
	activePalettePort = port
	bridge?.send(ARDIA_TOPICS.palette, { open: true })
	port.onDisconnect.addListener(() => {
		if (activePalettePort !== port) return
		activePalettePort = null
		bridge?.send(ARDIA_TOPICS.palette, { open: false })
	})
})

async function reinjectExistingTabs(): Promise<void> {
	const tabs = await chrome.tabs.query({})
	for (const tab of tabs) {
		if (tab.id === undefined || tab.discarded || !tab.url) continue
		if (!/^(https?:|file:|chrome:)/.test(tab.url)) continue
		void chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, files: ["content.js"] }).catch(() => {})
		if (URL.canParse(tab.url) && shareSite(new URL(tab.url).hostname)) {
			void chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["share-frame.js"] }).catch(() => {})
			void chrome.scripting
				.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["share-buttons.js"], world: "MAIN" })
				.catch(() => {})
		}
	}
}

const LOAD_TOKEN_KEY = "suppliant_load_token"
let loadToken: Promise<string> | undefined

function currentLoadToken(): Promise<string> {
	loadToken ??= chrome.storage.session.get<Record<string, string>>(LOAD_TOKEN_KEY).then(async (stored) => {
		const existing = stored[LOAD_TOKEN_KEY]
		if (existing) return existing
		const token = crypto.randomUUID()
		await chrome.storage.session.set({ [LOAD_TOKEN_KEY]: token })
		return token
	})
	return loadToken
}

const injecting = new Map<number, Promise<boolean>>()

function injectFrames(tabId: number): Promise<boolean> {
	const run = (injecting.get(tabId) ?? Promise.resolve(true)).then(() => injectFramesNow(tabId))
	injecting.set(tabId, run)
	void run.finally(() => {
		if (injecting.get(tabId) === run) injecting.delete(tabId)
	})
	return run
}

async function injectFramesNow(tabId: number): Promise<boolean> {
	try {
		const token = await currentLoadToken()
		const probes = await chrome.scripting.executeScript({
			target: { tabId, allFrames: true },
			func: (current: string) => (window as unknown as Record<string, unknown>).__suppliantFrame === current,
			args: [token],
			injectImmediately: true,
		})
		const frameIds = probes.filter((probe) => probe.frameId !== 0 && !probe.result).map((probe) => probe.frameId)
		if (frameIds.length === 0) return true
		await chrome.scripting.executeScript({ target: { tabId, frameIds }, files: ["frame.js"], injectImmediately: true })
		await chrome.scripting.executeScript({
			target: { tabId, frameIds },
			func: (current: string) => {
				const scope = window as unknown as Record<string, unknown>
				if (typeof scope.__suppliant_cleanup__ === "function") scope.__suppliantFrame = current
			},
			args: [token],
			injectImmediately: true,
		})
		return true
	} catch {
		return false
	}
}

async function readPackaged(file: string): Promise<unknown> {
	try {
		const res = await fetch(chrome.runtime.getURL(file))
		return res.ok ? await res.json() : null
	} catch {
		return null
	}
}

async function syncPackagedSettings(): Promise<void> {
	const [packagedConfig, packagedTheme] = await Promise.all([readPackaged("config.json"), readPackaged("theme.json")])
	await storeSettings({ [SETTINGS_KEYS.config]: packagedConfig, [SETTINGS_KEYS.theme]: packagedTheme })
}

async function pruneIgnoreOverrides(): Promise<void> {
	const live = new Set((await chrome.tabs.query({})).map((tab) => String(tab.id)))
	const map = await getIgnoreOverrides()
	const kept = Object.fromEntries(Object.entries(map).filter(([id]) => live.has(id)))
	if (Object.keys(kept).length !== Object.keys(map).length) await saveIgnoreOverrides(kept)
}

chrome.runtime.onInstalled.addListener(() => {
	if (!bridge) void hydrateAllWindows().catch(() => {})
	void pruneIgnoreOverrides().catch(() => {})
	void syncPackagedSettings().finally(() => reinjectExistingTabs())
})

chrome.runtime.onStartup.addListener(() => {
	void chrome.storage.local.remove(IGNORE_OVERRIDES_KEY).catch(() => {})
	void syncPackagedSettings()
})

async function getIgnoreOverrides(): Promise<Record<string, boolean>> {
	if (ignoreOverrides) return ignoreOverrides
	const stored = await chrome.storage.local.get<Record<string, Record<string, boolean>>>(IGNORE_OVERRIDES_KEY)
	ignoreOverrides = stored[IGNORE_OVERRIDES_KEY] ?? {}
	return ignoreOverrides
}

async function saveIgnoreOverrides(map: Record<string, boolean>): Promise<void> {
	ignoreOverrides = map
	await chrome.storage.local.set({ [IGNORE_OVERRIDES_KEY]: map })
}

async function isTabIgnored(tab: chrome.tabs.Tab): Promise<boolean> {
	if (tab.id === undefined) return false
	const map = await getIgnoreOverrides()
	const key = String(tab.id)
	if (key in map) return Boolean(map[key])
	if (!tab.url) return false
	return resolveSiteBehavior(config.normalKeymaps, compiledSiteRules, tab.url).initialMode === "ignore"
}

async function setTabIgnore(tab: chrome.tabs.Tab, desired?: boolean): Promise<boolean> {
	if (tab.id === undefined) return false
	const next = desired !== undefined ? desired : !(await isTabIgnored(tab))
	const map = await getIgnoreOverrides()
	const ruleIgnores = Boolean(tab.url) && resolveSiteBehavior(config.normalKeymaps, compiledSiteRules, tab.url!).initialMode === "ignore"
	if (next === ruleIgnores) delete map[String(tab.id)]
	else map[String(tab.id)] = next
	await saveIgnoreOverrides(map)

	const msg: TabPushMessage = { type: "mode.ignoreChanged", enabled: next }
	void chrome.tabs.sendMessage(tab.id, msg).catch(() => {})
	return next
}

async function clearTabIgnore(tabId: number): Promise<void> {
	const map = await getIgnoreOverrides()
	const key = String(tabId)
	if (!(key in map)) return
	delete map[key]
	await saveIgnoreOverrides(map)
}

async function getMru(): Promise<number[]> {
	if (mruCache) return mruCache
	const stored = await chrome.storage.session.get<Record<string, number[]>>(MRU_STORAGE_KEY)
	mruCache = stored[MRU_STORAGE_KEY] ?? []
	return mruCache
}

function scheduleMruSave(): void {
	if (mruSaveTimer !== undefined) clearTimeout(mruSaveTimer)
	mruSaveTimer = setTimeout(() => {
		mruSaveTimer = undefined
		if (mruCache) void chrome.storage.session.set({ [MRU_STORAGE_KEY]: mruCache }).catch(() => {})
	}, 250)
}

async function touchMru(tabId: number): Promise<void> {
	const mru = (await getMru()).filter((id) => id !== tabId)
	mru.unshift(tabId)
	if (mru.length > 80) mru.length = 80
	mruCache = mru
	scheduleMruSave()
}

async function removeMru(tabId: number): Promise<void> {
	if (bridge) return
	const mru = (await getMru()).filter((id) => id !== tabId)
	mruCache = mru
	scheduleMruSave()
}

function trackTabOrder(): void {
	// Keep windowTabs cache in lockstep with Chrome's tab strip.
	chrome.tabs.onCreated.addListener((tab) => {
		if (tab.id === undefined) return
		const list = windowTabs.get(tab.windowId)
		if (!list) {
			void hydrateWindowTabs(tab.windowId).catch(() => {})
			return
		}
		const existing = list.indexOf(tab.id)
		if (existing !== -1) list.splice(existing, 1)
		list.splice(Math.min(tab.index, list.length), 0, tab.id)
		if (tab.active) activeTabByWindow.set(tab.windowId, tab.id)
	})

	chrome.tabs.onMoved.addListener((tabId, { windowId, toIndex }) => {
		const list = windowTabs.get(windowId)
		if (!list) {
			void hydrateWindowTabs(windowId).catch(() => {})
			return
		}
		const from = list.indexOf(tabId)
		if (from !== -1) list.splice(from, 1)
		list.splice(Math.min(toIndex, list.length), 0, tabId)
	})

	chrome.tabs.onAttached.addListener((tabId, { newWindowId, newPosition }) => {
		const list = windowTabs.get(newWindowId)
		if (!list) {
			void hydrateWindowTabs(newWindowId).catch(() => {})
			return
		}
		const existing = list.indexOf(tabId)
		if (existing !== -1) list.splice(existing, 1)
		list.splice(Math.min(newPosition, list.length), 0, tabId)
	})

	chrome.tabs.onDetached.addListener((tabId, { oldWindowId }) => {
		const list = windowTabs.get(oldWindowId)
		if (!list) return
		const idx = list.indexOf(tabId)
		if (idx !== -1) list.splice(idx, 1)
	})

	chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
		lastFocusedWindowId = windowId
		// Don't let stale in-flight onActivated events roll back rapid optimistic Ctrl+j/k stepping.
		if (!(inFlightStepsByWindow.get(windowId) ?? 0)) {
			activeTabByWindow.set(windowId, tabId)
		}
		void touchMru(tabId).catch(() => {})
	})
}

if (!bridge) trackTabOrder()

chrome.tabs.onRemoved.addListener((tabId, { windowId, isWindowClosing }) => {
	if (isWindowClosing) {
		windowTabs.delete(windowId)
		activeTabByWindow.delete(windowId)
	} else {
		const list = windowTabs.get(windowId)
		if (list) {
			const idx = list.indexOf(tabId)
			if (idx !== -1) list.splice(idx, 1)
		}
	}
	stopCrossFrameHints(tabId)
	void removeMru(tabId).catch(() => {})
	void forgetTabGoogleAccount(tabId).catch(() => {})
	void clearTabIgnore(tabId).catch(() => {})
})

async function resolveCurrentTab(senderTab?: chrome.tabs.Tab): Promise<chrome.tabs.Tab | undefined> {
	if (senderTab?.id !== undefined) return senderTab
	const tabs = await chrome.tabs.query({ active: true, currentWindow: true })
	return tabs[0]
}

/**
 * Zero-query hot-path tab switcher: reads tab order directly from RAM and
 * optimistically advances `activeTabByWindow` so rapid Ctrl+j/k taps never race.
 */
const HELD_STEP_WINDOW_MS = 1000
let lastStep = { at: 0, delta: 0 }
let stepsPending = 0

async function stepWindowFast(windowId: number | undefined, currentTabId: number | undefined, delta: number): Promise<void> {
	lastStep = { at: Date.now(), delta }
	stepsPending++
	try {
		await stepWindowNow(windowId, currentTabId, delta)
	} finally {
		stepsPending--
	}
}

async function stepWindowNow(windowId: number | undefined, currentTabId: number | undefined, delta: number): Promise<void> {
	if (initialHydration) await initialHydration

	let winId = windowId ?? lastFocusedWindowId
	if (winId === null || !windowTabs.has(winId)) {
		const active = (await chrome.tabs.query({ active: true, currentWindow: true }))[0]
		if (!active) return
		winId = active.windowId
		if (active.id !== undefined) activeTabByWindow.set(winId, active.id)
		if (!windowTabs.has(winId)) await hydrateWindowTabs(winId)
	}

	const list = windowTabs.get(winId)
	if (!list || list.length < 2) return

	const activeId = activeTabByWindow.get(winId) ?? currentTabId
	const idx = activeId !== undefined ? list.indexOf(activeId) : -1
	if (idx === -1) {
		const fresh = await hydrateWindowTabs(winId)
		if (fresh.length < 2) return
		const freshActive = activeTabByWindow.get(winId)
		const freshIdx = freshActive !== undefined ? fresh.indexOf(freshActive) : 0
		const targetId = fresh[(((freshIdx + delta) % fresh.length) + fresh.length) % fresh.length]!
		activeTabByWindow.set(winId, targetId)
		await chrome.tabs.update(targetId, { active: true })
		return
	}

	const nextId = list[(((idx + delta) % list.length) + list.length) % list.length]!
	activeTabByWindow.set(winId, nextId)
	inFlightStepsByWindow.set(winId, (inFlightStepsByWindow.get(winId) ?? 0) + 1)
	try {
		await chrome.tabs.update(nextId, { active: true })
	} catch {
		await hydrateWindowTabs(winId)
	} finally {
		const left = (inFlightStepsByWindow.get(winId) ?? 1) - 1
		if (left <= 0) inFlightStepsByWindow.delete(winId)
		else inFlightStepsByWindow.set(winId, left)
	}
}

function handleStepCommand(delta: number, cmdTab?: chrome.tabs.Tab): void {
	if (activePalettePort) {
		try {
			const msg: TabPushMessage = { type: "palette.move", delta }
			activePalettePort.postMessage(msg)
			return
		} catch {
			activePalettePort = null
		}
	}
	if (bridge) void ardiaTab({ action: "step", delta })
	else void stepWindowFast(cmdTab?.windowId, cmdTab?.id, delta)
}

chrome.action?.onClicked.addListener((tab) => {
	if (tab.id === undefined) return
	const msg: TabPushMessage = { type: "palette.open", mode: "tabs" }
	void chrome.tabs.sendMessage(tab.id, msg, { frameId: 0 }).catch(() => {})
})

connectArdia((command) => {
	if (command === ARDIA_COMMANDS.tabNext) handleStepCommand(1)
	else if (command === ARDIA_COMMANDS.tabPrev) handleStepCommand(-1)
})

chrome.commands.onCommand.addListener((command, tab) => {
	if (command === "toggle-ignore") {
		void settingsReady
			.then(() => resolveCurrentTab(tab))
			.then((active) => {
				if (active) return setTabIgnore(active)
			})
		return
	}
	if (command === "tab-next") handleStepCommand(1, tab)
	else if (command === "tab-prev") handleStepCommand(-1, tab)
})

type RequestHandlerMap = {
	[K in BgRequest["type"]]: (
		req: Extract<BgRequest, { type: K }>,
		tab: chrome.tabs.Tab | undefined,
		sender: chrome.runtime.MessageSender,
	) => Promise<BgResponse> | BgResponse
}

const COMMAND_TO_REQUEST: Record<string, BgRequest> = {
	"mode.toggleIgnore": { type: "mode.toggleIgnore" },
	"site.reset": { type: "site.reset" },
	"google.switchAccount": { type: "google.switchAccount" },
	"tab.close": { type: "tab.close" },
	"tab.restore": { type: "tab.restore" },
	"tab.duplicate": { type: "tab.duplicate" },
	"tab.pin": { type: "tab.pin" },
	"tab.mute": { type: "tab.mute" },
	"tab.alternate": { type: "tab.alternate" },
	"nav.reloadHard": { type: "nav.reload", bypassCache: true },
	"extension.reload": { type: "extension.reload" },
}

const HANDLERS: RequestHandlerMap = {
	"tab.close": async (req, tab) => {
		try {
			if (bridge && typeof req.tabId !== "number") return await ardiaTab({ action: "close", id: req.tabId })
			const id = typeof req.tabId === "number" ? req.tabId : tab?.id
			if (id !== undefined) await chrome.tabs.remove(id)
			return { ok: true }
		} finally {
			forgetOpenTabs()
		}
	},
	"tab.restore": async () => {
		await chrome.sessions.restore()
		return { ok: true, toast: "Restored closed tab" }
	},
	"tab.step": async (req, tab) => {
		if (bridge) return ardiaTab({ action: "step", delta: req.delta })
		await stepWindowFast(tab?.windowId, tab?.id, req.delta)
		return { ok: true }
	},
	"tab.heldStep": async (req, tab) => {
		if (bridge) return ardiaTab({ action: "heldStep", delta: req.delta })
		if (Date.now() - lastStep.at > HELD_STEP_WINDOW_MS || Math.sign(lastStep.delta) !== Math.sign(req.delta)) return { ok: false }
		if (stepsPending > 0) return { ok: true }
		await stepWindowFast(tab?.windowId, tab?.id, req.delta)
		return { ok: true }
	},
	"tab.edge": async (req, tab) => {
		if (bridge) return ardiaTab({ action: "edge", edge: req.edge })
		if (!tab) return { ok: false }
		const list = windowTabs.get(tab.windowId) ?? (await hydrateWindowTabs(tab.windowId))
		const targetId = req.edge === "first" ? list[0] : list[list.length - 1]
		if (targetId !== undefined) {
			activeTabByWindow.set(tab.windowId, targetId)
			await chrome.tabs.update(targetId, { active: true })
		}
		return { ok: true }
	},
	"tab.alternate": async (_req, tab) => {
		if (bridge) return ardiaTab({ action: "alternate" })
		for (const id of await getMru()) {
			if (id === tab?.id) continue
			try {
				const target = await chrome.tabs.get(id)
				if (target.id !== undefined) {
					activeTabByWindow.set(target.windowId, target.id)
					await chrome.tabs.update(target.id, { active: true })
					await chrome.windows.update(target.windowId, { focused: true })
					return { ok: true }
				}
			} catch {
				// Tab no longer exists
			}
		}
		return { ok: true, toast: "No previous tab" }
	},
	"tab.open": async (req, tab) => {
		if (bridge && req.newTab) {
			const url = req.url === chrome.runtime.getURL("newtab.html") ? "ardia://newtab" : req.url
			return ardiaTab({ action: "open", url, background: req.active === false })
		}
		if (req.newTab) {
			await chrome.tabs.create({
				url: req.url,
				windowId: tab?.windowId,
				index: tab ? tab.index + 1 : undefined,
				openerTabId: tab?.id,
				active: req.active ?? true,
			})
		} else if (tab?.id !== undefined) {
			await chrome.tabs.update(tab.id, { url: req.url })
		} else {
			await chrome.tabs.create({ url: req.url, active: true })
		}
		return { ok: true }
	},
	"tab.activate": async (req) => {
		if (typeof req.tabId === "string") return ardiaTab({ action: "activate", id: req.tabId })
		if (req.windowId !== undefined) activeTabByWindow.set(req.windowId, req.tabId)
		await chrome.tabs.update(req.tabId, { active: true })
		if (req.windowId !== undefined) await chrome.windows.update(req.windowId, { focused: true })
		return { ok: true }
	},
	"tab.duplicate": async (_req, tab) => {
		if (bridge) {
			const res = await ardiaTab({ action: "duplicate" })
			return res.ok ? { ...res, toast: "Duplicated tab" } : res
		}
		if (tab?.id !== undefined) await chrome.tabs.duplicate(tab.id)
		return { ok: true, toast: "Duplicated tab" }
	},
	"tab.pin": async (_req, tab) => {
		if (tab?.id === undefined) return { ok: false }
		const next = !tab.pinned
		await chrome.tabs.update(tab.id, { pinned: next })
		return { ok: true, toast: next ? "Pinned tab" : "Unpinned tab" }
	},
	"tab.mute": async (_req, tab) => {
		if (tab?.id === undefined) return { ok: false }
		const next = !tab.mutedInfo?.muted
		await chrome.tabs.update(tab.id, { muted: next })
		return { ok: true, toast: next ? "Muted tab" : "Unmuted tab" }
	},
	"nav.back": async (req, tab) => {
		if (tab?.id !== undefined) {
			const n = Math.min(20, Math.max(1, req.count ?? 1))
			for (let i = 0; i < n; i++) await chrome.tabs.goBack(tab.id).catch(() => {})
		}
		return { ok: true }
	},
	"nav.forward": async (req, tab) => {
		if (tab?.id !== undefined) {
			const n = Math.min(20, Math.max(1, req.count ?? 1))
			for (let i = 0; i < n; i++) await chrome.tabs.goForward(tab.id).catch(() => {})
		}
		return { ok: true }
	},
	"nav.reload": async (req, tab) => {
		if (tab?.id !== undefined) await chrome.tabs.reload(tab.id, { bypassCache: req.bypassCache })
		return { ok: true }
	},
	"site.reset": async (_req, tab) => ({ ok: true, toast: await resetActiveOrigin(tab) }),
	"google.open": async (req, tab) => ({
		ok: true,
		toast: await openOrCycleGoogleApp(tab, req.accountKey, req.appKey, req.forceNew),
	}),
	"google.switchAccount": async (_req, tab) => ({ ok: true, toast: await switchCurrentTabGoogleAccount(tab) }),
	"google.reportAccount": async (req, _tab, sender) => {
		if (sender.tab?.id !== undefined) await recordTabGoogleAccount(sender.tab.id, req.accountKey)
		return { ok: true }
	},
	"palette.query": async (req) => {
		const items = await queryPaletteItems(req.mode, getMru)
		if (req.mode === "omni" || req.mode === "omni-newtab") refreshOmniData()
		return { ok: true, items }
	},
	"palette.omni": async (req, tab) => ({ ok: true, ...(await omniSearch(req.query, req.suggest, req.complete, tab?.url)) }),
	"command.run": async (req, _tab, sender) => {
		if (req.commandId.startsWith("google.open:")) {
			const [, accountKey, appKey] = req.commandId.split(":")
			if (accountKey && appKey) return dispatch({ type: "google.open", accountKey, appKey }, sender)
		}
		const mapped = COMMAND_TO_REQUEST[req.commandId]
		if (!mapped) return { ok: false, error: `Unknown command: ${req.commandId}` }
		return dispatch(mapped, sender)
	},
	"mode.toggleIgnore": async (req, tab) => {
		if (!tab) return { ok: false }
		return { ok: true, ignored: await setTabIgnore(tab, req.enabled) }
	},
	"mode.getIgnore": async (_req, tab) => ({ ok: true, ignored: tab ? await isTabIgnored(tab) : false }),
	"hints.start": async (req, tab) => {
		if (tab?.id === undefined) return { ok: false }
		const injected = await injectFrames(tab.id)
		startCrossFrameHints(tab.id, req.action)
		return { ok: injected }
	},
	"frames.inject": async (_req, tab) => ({ ok: tab?.id !== undefined && (await injectFrames(tab.id)) }),
	"hints.frameReady": (req, _tab, sender) => {
		if (sender.tab?.id !== undefined && sender.frameId !== undefined) {
			recordFrameHintCount(sender.tab.id, sender.frameId, req.sessionId, req.count)
		}
		return { ok: true }
	},
	"hints.key": (req, tab) => {
		if (tab?.id !== undefined) handleCrossFrameHintKey(tab.id, req.sessionId, req.key)
		return { ok: true }
	},
	"hints.stop": (req, tab) => {
		if (tab?.id !== undefined) stopCrossFrameHints(tab.id, req.sessionId)
		return { ok: true }
	},
	"share.link": async (req) => {
		const url = await sharingLink(req.url).catch((err) => {
			console.warn("[suppliant] sharing.sh link failed", err)
			return null
		})
		return url ? { ok: true, url } : { ok: false }
	},
	"extension.reload": () => {
		chrome.runtime.reload()
		return { ok: true }
	},
}

async function dispatch<K extends BgRequest["type"]>(
	req: Extract<BgRequest, { type: K }>,
	sender: chrome.runtime.MessageSender,
): Promise<BgResponse> {
	await settingsReady
	const tab = await resolveCurrentTab(sender.tab)
	const handler = HANDLERS[req.type] as (
		r: Extract<BgRequest, { type: K }>,
		t: chrome.tabs.Tab | undefined,
		s: chrome.runtime.MessageSender,
	) => Promise<BgResponse> | BgResponse
	return handler(req, tab, sender)
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
	const req = message as BgRequest | null
	if (!req || typeof req !== "object" || !("type" in req) || !(req.type in HANDLERS)) return false

	dispatch(req, sender)
		.then((res) => sendResponse(res))
		.catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }))
	return true
})
