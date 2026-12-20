import { applyConfig, compiledSiteRules, config, resolveSiteBehavior } from "../config"
import { IGNORE_OVERRIDES_KEY, loadSettings, watchSettings } from "../settings"
import { eventToKeyToken, KeySequenceMatcher } from "../shared/keymap"
import type { ActionId, BgRequest, BgResponse, HintAction, PaletteMode, TabPushMessage } from "../shared/types"
import { cleanHrefForYank } from "../shared/url"
import { dispatchContentAction } from "./actions"
import { blurActiveElement, getDeepActiveElement, isEditableElement } from "./dom"
import { HintController } from "./hints"
import { ModeManager } from "./modes"
import { initShareBridge } from "./share-bridge"
import { applyHudTheme, removeStaleHud, setModeBadge, showToast } from "./toast"

export interface PaletteHost {
	open(mode: PaletteMode): void
	clear(): void
	applyTheme(): void
	prefetch(mode: PaletteMode): void
}

export interface ContentRuntime {
	signal: AbortSignal
	sendBg(req: BgRequest): Promise<BgResponse>
	leavePalette(): void
}

export interface ContentOptions {
	createPalette?: (runtime: ContentRuntime) => PaletteHost
	onReady?: (runtime: ContentRuntime) => void
	onSettingsChanged?: () => void
}

const CLEANUP_KEY = "__suppliant_cleanup__"
const TAKEOVER_EVENT = "suppliant:takeover"

function isFrameElement(el: Element | null | undefined): boolean {
	return el?.tagName === "IFRAME" || el?.tagName === "FRAME"
}

export function startContent(options: ContentOptions = {}): ContentRuntime {
	const win = window as unknown as Record<string, (() => void) | undefined>
	win[CLEANUP_KEY]?.()
	document.dispatchEvent(new Event(TAKEOVER_EVENT))
	if (window === window.top) removeStaleHud()

	const ac = new AbortController()
	const { signal } = ac
	const isTop = window === window.top

	const suppressedKeys = new Set<string>()
	let ready = false
	let ignoreToggleKeys = new Set<string>()
	let initialMode: "ignore" | "normal" = "normal"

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
				onExit: () => palette?.clear(),
			},
		},
		(label, tone) => setModeBadge(label, tone),
	)

	const onMatcherTimeout = () => {
		if (modes.mode === "normal") modes.syncBadge()
	}
	let matcher = new KeySequenceMatcher<ActionId>({}, config.leader)
	let insertMatcher = new KeySequenceMatcher<ActionId>({}, config.leader)

	function applyKeymaps(): void {
		try {
			buildKeymaps()
		} catch (err) {
			console.warn("[suppliant] ignoring invalid keymaps", err)
			applyConfig()
			buildKeymaps()
		}
	}

	function buildKeymaps(): void {
		const siteBehavior = resolveSiteBehavior(config.normalKeymaps, compiledSiteRules, location.href)
		initialMode = siteBehavior.initialMode
		matcher = new KeySequenceMatcher<ActionId>(siteBehavior.normalKeymaps, config.leader, {
			timeoutMs: 1000,
			acceptCounts: true,
			onTimeout: onMatcherTimeout,
		})
		insertMatcher = new KeySequenceMatcher<ActionId>(config.insertKeymaps, config.leader)
		ignoreToggleKeys = new Set(config.ignoreToggleKeys)
	}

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
		if (signal.aborted) return
		if (enabled) {
			modes.enter("ignore")
		} else if (modes.mode === "ignore") {
			exitTransientMode()
			if (isFrameElement(getDeepActiveElement())) requestFrames()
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

	function requestFrames(): void {
		void sendBg({ type: "frames.inject" })
	}

	window.addEventListener(
		"blur",
		() => {
			if (isFrameElement(getDeepActiveElement())) requestFrames()
		},
		{ signal },
	)
	document.addEventListener(
		"load",
		(event) => {
			if (isFrameElement(event.target as Element) && (!isTop || isFrameElement(getDeepActiveElement()))) requestFrames()
		},
		{ capture: true, signal },
	)

	function triggerHints(action: HintAction): void {
		if (isTop && !hasVisibleIframe()) {
			if (hints.startLocal(action)) modes.enter("hint")
			else showToast("No hintable elements", 1100)
			return
		}
		void sendBg({ type: "hints.start", action })
	}

	const runtime: ContentRuntime = {
		signal,
		sendBg,
		leavePalette: () => {
			if (modes.mode === "palette") exitTransientMode()
			else palette?.clear()
		},
	}
	const palette = options.createPalette?.(runtime) ?? null

	function openPalette(paletteMode: PaletteMode): void {
		if (!palette) {
			window.top?.postMessage({ __suppliant: "open-palette", paletteMode }, "*")
			return
		}
		modes.enter("palette")
		palette.open(paletteMode)
	}

	if (palette) {
		window.addEventListener(
			"message",
			(event) => {
				const data = event.data as { __suppliant?: string; paletteMode?: PaletteMode } | null
				if (data?.__suppliant === "open-palette" && data.paletteMode) openPalette(data.paletteMode)
			},
			{ signal },
		)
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

	const pressedHere = new Set<string>()
	const heldOrphans = new Set<string>()

	window.addEventListener(
		"keydown",
		(event: KeyboardEvent) => {
			if (!event.isTrusted) return
			if (!chrome.runtime?.id) {
				teardown()
				return
			}
			if (!event.repeat) pressedHere.add(event.code)
			if (modes.mode === "palette") return
			if (ready && event.repeat && modes.mode !== "ignore" && !pressedHere.has(event.code) && !event.altKey && !event.metaKey && !event.shiftKey) {
				const delta = event.code === "KeyJ" ? 1 : event.code === "KeyK" ? -1 : 0
				if (delta !== 0) {
					const code = event.code
					consumeKeyEvent(event)
					heldOrphans.add(code)
					void sendBg({ type: "tab.heldStep", delta }).then((res) => {
						if (!res.ok && heldOrphans.has(code)) pressedHere.add(code)
					})
					return
				}
			}

			if (modes.mode === "hint") {
				if (hints.handleKey(event)) {
					if (event.code) suppressedKeys.add(event.code)
					return
				}
				exitTransientMode()
			}
			if (!ready) return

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
				if (palette && matcher.reachableActions().includes("palette.tabs")) palette.prefetch("tabs")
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
			pressedHere.delete(event.code)
			heldOrphans.delete(event.code)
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
			pressedHere.clear()
			heldOrphans.clear()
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
			case "palette.open":
				if (palette && ready) openPalette(msg.mode)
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
		palette?.clear()
		setModeBadge(null)
		suppressedKeys.clear()
	}
	win[CLEANUP_KEY] = teardown
	document.addEventListener(TAKEOVER_EVENT, teardown, { signal })

	async function resolveIgnore(): Promise<void> {
		if (isTop) {
			try {
				const stored = await chrome.storage.local.get<Record<string, Record<string, boolean>>>(IGNORE_OVERRIDES_KEY)
				if (Object.keys(stored[IGNORE_OVERRIDES_KEY] ?? {}).length === 0) {
					applyIgnoreMode(initialMode === "ignore")
					return
				}
			} catch {}
		}
		const res = await sendBg({ type: "mode.getIgnore" })
		if (res.ok && res.ignored !== undefined) applyIgnoreMode(res.ignored)
	}

	void loadSettings()
		.then(() => {
			if (signal.aborted) return
			applyKeymaps()
			applyHudTheme()
			return resolveIgnore()
		})
		.catch((err) => console.warn("[suppliant] content start failed", err))
		.finally(() => {
			if (signal.aborted) return
			ready = true
			options.onReady?.(runtime)
		})
	watchSettings(() => {
		applyKeymaps()
		applyHudTheme()
		palette?.applyTheme()
		void resolveIgnore()
		options.onSettingsChanged?.()
	}, signal)

	if (isTop) initShareBridge(signal, sendBg, (url) => showToast(`Copied: ${url}`))
	return runtime
}
