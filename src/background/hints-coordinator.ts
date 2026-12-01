import { config } from "../config"
import { generateHintLabels } from "../shared/hints"
import type { HintAction, TabPushMessage } from "../shared/types"

interface ActiveHintSession {
	sessionId: number
	tabId: number
	action: HintAction
	frameCounts: Map<number, number>
	allLabels: string[]
	typed: string
	dispatched: boolean
	collectTimer: ReturnType<typeof setTimeout> | undefined
}

let nextSessionId = 1
const sessionsByTab = new Map<number, ActiveHintSession>()

function cleanupSession(tabId: number): void {
	const existing = sessionsByTab.get(tabId)
	if (!existing) return
	if (existing.collectTimer !== undefined) clearTimeout(existing.collectTimer)
	sessionsByTab.delete(tabId)
}

export function startCrossFrameHints(tabId: number, action: HintAction): number {
	stopCrossFrameHints(tabId)
	const sessionId = nextSessionId++
	const session: ActiveHintSession = {
		sessionId,
		tabId,
		action,
		frameCounts: new Map(),
		allLabels: [],
		typed: "",
		dispatched: false,
		collectTimer: undefined,
	}
	sessionsByTab.set(tabId, session)

	const prepareMsg: TabPushMessage = { type: "hints.prepare", sessionId, action }
	void chrome.tabs.sendMessage(tabId, prepareMsg).catch(() => {})

	// Tight 12ms window for visible iframes to report their counts (top frame already handles
	// pages with no visible iframes synchronously in 0ms without hitting this coordinator).
	session.collectTimer = setTimeout(() => {
		finalizeAndRender(session)
	}, 12)

	return sessionId
}

export function recordFrameHintCount(tabId: number, frameId: number, sessionId: number, count: number): void {
	const session = sessionsByTab.get(tabId)
	if (!session || session.sessionId !== sessionId || session.dispatched) return
	session.frameCounts.set(frameId, count)
}

function finalizeAndRender(session: ActiveHintSession): void {
	if (session.dispatched) return
	session.dispatched = true
	session.collectTimer = undefined

	// Sort frame 0 (top frame) first for predictable short labels.
	const orderedFrames = [...session.frameCounts.entries()].sort((a, b) => a[0] - b[0])
	let total = 0
	for (const [, count] of orderedFrames) total += count

	if (total === 0) {
		stopCrossFrameHints(session.tabId, session.sessionId)
		return
	}

	const labels = generateHintLabels(total, config.hintChars)
	session.allLabels = labels

	let offset = 0
	for (const [frameId, count] of orderedFrames) {
		const slice = labels.slice(offset, offset + count)
		offset += count
		const msg: TabPushMessage = { type: "hints.render", sessionId: session.sessionId, labels: slice }
		void chrome.tabs.sendMessage(session.tabId, msg, { frameId }).catch(() => {})
	}
}

export function handleCrossFrameHintKey(tabId: number, sessionId: number, key: string): void {
	const session = sessionsByTab.get(tabId)
	if (!session || session.sessionId !== sessionId) return

	if (key === "Backspace") {
		if (session.typed.length === 0) {
			stopCrossFrameHints(tabId, sessionId)
			return
		}
		session.typed = session.typed.slice(0, -1)
	} else {
		session.typed += key
	}

	const hasAnyMatch = session.allLabels.some((label) => label.startsWith(session.typed))
	if (!hasAnyMatch) {
		stopCrossFrameHints(tabId, sessionId)
		return
	}

	const filterMsg: TabPushMessage = { type: "hints.filter", sessionId, typed: session.typed }
	for (const frameId of session.frameCounts.keys()) {
		void chrome.tabs.sendMessage(tabId, filterMsg, { frameId }).catch(() => {})
	}
}

export function stopCrossFrameHints(tabId: number, sessionId?: number): void {
	const existing = sessionsByTab.get(tabId)
	if (!existing) return
	if (sessionId !== undefined && existing.sessionId !== sessionId) return
	cleanupSession(tabId)
	const stopMsg: TabPushMessage = { type: "hints.stop", sessionId: existing.sessionId }
	void chrome.tabs.sendMessage(tabId, stopMsg).catch(() => {})
}
