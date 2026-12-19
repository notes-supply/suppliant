import { compiledSiteRules, config, resolveSiteBehavior } from "../config"
import { eventToKeyToken, KeySequenceMatcher } from "../shared/keymap"
import { loadOmarchyTheme } from "../shared/theme"
import type { ActionId, BgRequest, BgResponse, HintAction, PaletteMode, TabPushMessage } from "../shared/types"
import { cleanHrefForYank } from "../shared/url"
import { dispatchContentAction } from "./actions"
import { blurActiveElement, getDeepActiveElement, isEditableElement } from "./dom"
import { initGoogleFaviconDecorator } from "./google-favicon"
import { HintController } from "./hints"
import { ModeManager } from "./modes"
import { PaletteOverlay } from "./palette"
import { initShareBridge } from "./share-bridge"
import { applyHudTheme, setModeBadge, showToast } from "./toast"

// Cleanly tear down any previous instance (e.g. after live extension reload).
const CLEANUP_KEY = "__suppliant_cleanup__"
const win = window as unknown as Record<string, (() => void) | undefined>
win[CLEANUP_KEY]?.()

const ac = new AbortController()
const { signal } = ac

const siteBehavior = resolveSiteBehavior(config.normalKeymaps, compiledSiteRules, location.href)
const suppressedKeys = new Set<string>()
const ignoreToggleKeys = new Set(config.ignoreToggleKeys)

// ModeManager is the single lifecycle owner of all modes and their overlays.
const modes = new ModeManager(
	{
		normal: { badge: null, switchOnFocus: true },
		insert: { badge: "INSERT", badgeTone: "accent", switchOnFocus: true },
		ignore: {
			badge: "IGNORE (Alt+i)",
			badgeTone: "warn",
			switchOnFocus: false,
			onEnter: () => {
				matcher.reset()
				insertMatcher.reset()
			},
		},
		hint: {
			badge: null,
			switchOnFocus: false,
			onExit: () => hints.clear(),
		},
		palette: {
			badge: null,
			switchOnFocus: false,
			onEnter: () => {
				matcher.reset()
				insertMatcher.reset()
			},
			onExit: () => palette.clear(),
		},
	},
	(label, tone) => setModeBadge(label, tone),
)

const matcher = new KeySequenceMatcher<ActionId>(siteBehavior.normalKeymaps, config.leader, {
	timeoutMs: 1000,
	acceptCounts: true,
	onTimeout: () => {
		if (modes.mode === "normal") modes.syncBadge()
	},
})
const insertMatcher = new KeySequenceMatcher<ActionId>(config.insertKeymaps, config.leader)

async function sendBg(req: BgRequest): Promise<BgResponse> {
	try {
		const res = await chrome.runtime.sendMessage<BgResponse>(req)
		if (res?.toast) showToast(res.toast)
		if (res?.error) showToast(res.error, 2600, "warn")
		return res ?? { ok: false }
	} catch (err) {
		const msg = String(err)
		if (msg.includes("Extension context invalidated")) teardown()
		return { ok: false, error: msg }
	}
}

function exitTransientMode(): void {
	modes.enter(isEditableElement(getDeepActiveElement()) ? "insert" : "normal")
}

function applyIgnoreMode(enabled: boolean): void {
	if (enabled) {
		modes.enter("ignore")
	} else if (modes.mode === "ignore") {
		exitTransientMode()
	}
}

async function toggleIgnoreMode(desired?: boolean): Promise<void> {
	const res = await sendBg({ type: "mode.toggleIgnore", enabled: desired })
	if (res.ok && res.ignored !== undefined) applyIgnoreMode(res.ignored)
	else applyIgnoreMode(desired ?? modes.mode !== "ignore")
}

async function copyText(text: string): Promise<void> {
	try {
		await navigator.clipboard.writeText(text)
		showToast(`Copied: ${text}`)
	} catch {
		const area = document.createElement("textarea")
		area.value = text
		area.style.cssText = "position:fixed;opacity:0;pointer-events:none;"
		document.body.appendChild(area)
		area.select()
		document.execCommand("copy")
		area.remove()
		showToast(`Copied: ${text}`)
	}
}

let latestYank = 0

async function yank(href: string): Promise<void> {
	const id = ++latestYank
	const res = await sendBg({ type: "share.link", url: href })
	if (id === latestYank) await copyText(res.url ?? cleanHrefForYank(href))
}

const hints = new HintController({
	onOpenNewTab: (url) => void sendBg({ type: "tab.open", url, newTab: true, active: false }),
	onYank: (href) => void yank(href),
	onRequestExit: () => {
		if (modes.mode === "hint") exitTransientMode()
		else hints.clear()
	},
	onMultiFrameKey: (sessionId, key) => void sendBg({ type: "hints.key", sessionId, key }),
	onMultiFrameStop: (sessionId) => void sendBg({ type: "hints.stop", sessionId }),
})

function hasVisibleIframe(): boolean {
	const iframes = document.getElementsByTagName("iframe")
	for (let i = 0; i < iframes.length; i++) {
		const r = iframes[i]!.getBoundingClientRect()
		if (r.width >= 16 && r.height >= 16 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth) {
			return true
		}
	}
	return false
}

function triggerHints(action: HintAction): void {
	// Zero-latency synchronous fast path whenever no visible iframe is in the viewport
	// (ignores hidden 0x0 analytics/OAuth iframes that almost every modern site embeds).
	if (window === window.top && !hasVisibleIframe()) {
		if (hints.startLocal(action)) modes.enter("hint")
		else showToast("No hintable elements", 1100)
		return
	}
	void sendBg({ type: "hints.start", action })
}

const palette = new PaletteOverlay({
	sendBg,
	onRequestExit: () => {
		if (modes.mode === "palette") exitTransientMode()
		else palette.clear()
	},
})

function openPalette(paletteMode: PaletteMode): void {
	if (window !== window.top) {
		window.top?.postMessage({ __suppliant: "open-palette", paletteMode }, "*")
		return
	}
	modes.enter("palette")
	void palette.open(paletteMode)
}

function runAction(action: ActionId, count = 1): void {
	dispatchContentAction(action, {
		count,
		sendBg,
		yank,
		openPalette,
		triggerHints,
		enterManualInsert: () => modes.enter("insert", { lock: true }),
		enterIgnore: () => void toggleIgnoreMode(true),
	})
}

function consumeKeyEvent(event: KeyboardEvent): void {
	event.preventDefault()
	event.stopImmediatePropagation()
	if (event.code) suppressedKeys.add(event.code)
}

window.addEventListener(
	"keydown",
	(event: KeyboardEvent) => {
		if (!event.isTrusted) return
		if (modes.mode === "palette") return

		if (modes.mode === "hint") {
			if (hints.handleKey(event)) {
				if (event.code) suppressedKeys.add(event.code)
				return
			}
			// Defensive recovery: if hint state is already idle, immediately drop back to normal/insert.
			exitTransientMode()
		}

		const token = eventToKeyToken(event)
		if (!token) return

		if (ignoreToggleKeys.has(token)) {
			consumeKeyEvent(event)
			void toggleIgnoreMode()
			return
		}

		if (modes.mode === "ignore") return

		const activeEditable = isEditableElement(getDeepActiveElement())

		if (token === "<Escape>") {
			if (matcher.hasPending()) {
				matcher.reset()
				modes.syncBadge()
				consumeKeyEvent(event)
				return
			}
			if (modes.mode === "insert" || activeEditable) {
				modes.enter("normal")
				blurActiveElement()
				consumeKeyEvent(event)
			}
			return
		}

		if (modes.mode === "insert" || activeEditable) {
			const insRes = insertMatcher.feed(token)
			if (insRes.status === "matched") {
				consumeKeyEvent(event)
				runAction(insRes.action, insRes.count)
			}
			return
		}

		const result = matcher.feed(token)
		if (result.status === "none") {
			modes.syncBadge()
			return
		}

		consumeKeyEvent(event)

		if (result.status === "pending") {
			setModeBadge(result.buffer.join(" "))
			return
		}

		modes.syncBadge()
		runAction(result.action, result.count)
	},
	{ capture: true, signal },
)

window.addEventListener(
	"keypress",
	(event: KeyboardEvent) => {
		if (!event.isTrusted) return
		if (event.code && suppressedKeys.has(event.code)) {
			event.preventDefault()
			event.stopImmediatePropagation()
		}
	},
	{ capture: true, signal },
)

window.addEventListener(
	"keyup",
	(event: KeyboardEvent) => {
		if (!event.isTrusted) return
		if (event.code && suppressedKeys.delete(event.code)) {
			event.preventDefault()
			event.stopImmediatePropagation()
		}
	},
	{ capture: true, signal },
)

window.addEventListener(
	"blur",
	() => {
		if (matcher.hasPending()) {
			matcher.reset()
			if (modes.mode === "normal") modes.syncBadge()
		}
		suppressedKeys.clear()
	},
	{ signal },
)

const syncFocus = () => modes.syncWithEditableFocus(isEditableElement(getDeepActiveElement()))
document.addEventListener("focusin", syncFocus, { capture: true, signal })
document.addEventListener(
	"focusout",
	() => {
		if (modes.canSwitchOnFocus() && !modes.isLocked) queueMicrotask(syncFocus)
	},
	{ capture: true, signal },
)

if (document.readyState === "loading") {
	document.addEventListener("DOMContentLoaded", syncFocus, { once: true, signal })
} else {
	syncFocus()
}

const onBgMessage = (message: unknown) => {
	if (signal.aborted) return false
	const msg = message as TabPushMessage | null
	if (!msg) return false

	switch (msg.type) {
		case "mode.ignoreChanged":
			applyIgnoreMode(msg.enabled)
			return false
		case "hints.prepare": {
			const count = hints.prepareFrame(msg.sessionId, msg.action)
			void sendBg({ type: "hints.frameReady", sessionId: msg.sessionId, count })
			return false
		}
		case "hints.render":
			if (hints.renderFrame(msg.sessionId, msg.labels)) {
				modes.enter("hint")
			}
			return false
		case "hints.filter":
			hints.applyTypedFilter(msg.sessionId, msg.typed)
			return false
		case "hints.stop":
			if (modes.mode === "hint") exitTransientMode()
			else hints.clear()
			return false
	}
	return false
}
chrome.runtime.onMessage.addListener(onBgMessage)

function teardown(): void {
	ac.abort()
	try {
		chrome.runtime.onMessage.removeListener(onBgMessage)
	} catch {
		// Extension context may already be invalidated.
	}
	matcher.reset()
	insertMatcher.reset()
	hints.clear()
	palette.clear()
	setModeBadge(null)
	suppressedKeys.clear()
}
win[CLEANUP_KEY] = teardown

if (window === window.top && siteBehavior.initialMode === "ignore") {
	applyIgnoreMode(true)
}
void sendBg({ type: "mode.getIgnore" }).then((res) => {
	if (res.ok && res.ignored !== undefined) applyIgnoreMode(res.ignored)
})

if (window === window.top) {
	const refreshTheme = () => {
		void loadOmarchyTheme().then(({ changed }) => {
			if (changed) applyHudTheme()
		})
	}
	window.addEventListener("focus", refreshTheme, { signal })
	document.addEventListener(
		"visibilitychange",
		() => {
			if (!document.hidden) refreshTheme()
		},
		{ signal },
	)
	refreshTheme()

	window.addEventListener(
		"message",
		(event) => {
			const data = event.data as { __suppliant?: string; paletteMode?: PaletteMode } | null
			if (data?.__suppliant === "open-palette" && data.paletteMode) {
				openPalette(data.paletteMode)
			}
		},
		{ signal },
	)
}

initGoogleFaviconDecorator(signal)
initShareBridge(signal, sendBg, (url) => showToast(`Copied: ${url}`))
