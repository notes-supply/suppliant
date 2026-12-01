import { config } from "../config"
import { generateHintLabels } from "../shared/hints"
import { getCachedTheme, themeToCssVars } from "../shared/theme"
import type { HintAction } from "../shared/types"
import { cleanHrefForYank } from "../shared/url"
import { isEditableElement } from "./dom"

export { generateHintLabels }
export type { HintAction }

interface HintTarget {
	element: HTMLElement
	rect: DOMRect
}

interface HintEntry {
	label: string
	element: HTMLElement
	badge: HTMLDivElement
	matchedSpan: HTMLSpanElement
	restSpan: HTMLSpanElement
}

type HintState =
	| { kind: "idle" }
	| { kind: "preparing"; sessionId: number; action: HintAction; targets: HintTarget[] }
	| {
			kind: "active"
			sessionId: number | null
			action: HintAction
			typed: string
			entries: HintEntry[]
			host: HTMLDivElement
			dismissAc: AbortController
	  }

const BASE_CONTROLS = [
	"a[href]",
	"button",
	"input:not([type='hidden'])",
	"textarea",
	"select",
	"summary",
	"details > summary",
	"label[for]",
	"[contenteditable]:not([contenteditable='false'])",
	"[role='button']",
	"[role='link']",
	"[role='textbox']",
	"[role='option']",
	"[role='menuitem']",
	"[role='menuitemcheckbox']",
	"[role='menuitemradio']",
	"[role='tab']",
	"[role='checkbox']",
	"[role='radio']",
	"[role='switch']",
	"[role='combobox']",
	"[role='treeitem']",
	"[role='slider']",
	"[role='spinbutton']",
	"[onclick]",
	"[tabindex]:not([tabindex^='-'])",
	"[aria-expanded]",
	"[aria-controls]",
	"[aria-haspopup]",
	"[data-toggle]",
	"[data-bs-toggle]",
].join(", ")

const DISABLED_ANCESTOR = "[inert], [disabled], [aria-disabled='true']"

const CURSOR_BASE_CONTROLS =
	"a, button, input, textarea, select, summary, option, label, " +
	"[contenteditable]:not([contenteditable='false']), [role='button'], [role='link'], [role='textbox'], " +
	"[role='option'], [role='menuitem'], [role='menuitemcheckbox'], [role='menuitemradio'], [role='tab'], " +
	"[role='checkbox'], [role='radio'], [role='switch'], [role='combobox']"

function isVisibleRect(rect: DOMRect): boolean {
	if (rect.width < 2 || rect.height < 2) return false
	if (rect.bottom <= 0 || rect.right <= 0) return false
	if (rect.top >= window.innerHeight || rect.left >= window.innerWidth) return false
	return true
}

function isSuppliantNode(el: Element): boolean {
	return el.hasAttribute("data-suppliant-hud") || el.hasAttribute("data-suppliant-overlay")
}

function isElementVisible(el: HTMLElement): boolean {
	// Native Blink C++ check avoids allocating a JS CSSStyleDeclaration on every element.
	if (typeof el.checkVisibility === "function") {
		return el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
	}
	const style = getComputedStyle(el)
	return style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0"
}

function collectMatchingTargets(
	root: Document | ShadowRoot,
	selector: string,
	seen: Set<HTMLElement>,
	out: HintTarget[],
): void {
	const matched = root.querySelectorAll(selector)
	for (let i = 0; i < matched.length; i++) {
		const el = matched[i]
		if (!(el instanceof HTMLElement) || seen.has(el) || isSuppliantNode(el)) continue
		seen.add(el)
		const rect = el.getBoundingClientRect()
		if (!isVisibleRect(rect)) continue
		if (el.closest(DISABLED_ANCESTOR)) continue
		if (!isElementVisible(el)) continue
		out.push({ element: el, rect })
	}

	// Only walk open shadow roots if the document actually has custom elements (fast check)
	// or we're already inside a ShadowRoot.
	const startNode = root instanceof Document ? root.body ?? root.documentElement : root
	if (!startNode) return
	const walker = document.createTreeWalker(startNode, NodeFilter.SHOW_ELEMENT)
	let node: Node | null = walker.nextNode()
	while (node) {
		const el = node as Element
		if (el.shadowRoot && !isSuppliantNode(el)) {
			const hostRect = el.getBoundingClientRect()
			if ((hostRect.width === 0 && hostRect.height === 0) || isVisibleRect(hostRect)) {
				collectMatchingTargets(el.shadowRoot, selector, seen, out)
			}
		}
		node = walker.nextNode()
	}
}

function collectCursorTargets(root: Document | ShadowRoot, seen: Set<HTMLElement>, out: HintTarget[]): void {
	const startNode = root instanceof Document ? root.body ?? root.documentElement : root
	if (!startNode) return
	const walker = document.createTreeWalker(startNode, NodeFilter.SHOW_ELEMENT)
	let node: Node | null = walker.nextNode()
	while (node) {
		const el = node as HTMLElement
		if (isSuppliantNode(el)) {
			node = walker.nextNode()
			continue
		}

		if (el.shadowRoot) {
			collectCursorTargets(el.shadowRoot, seen, out)
		}

		if (!seen.has(el)) {
			seen.add(el)
			const rect = el.getBoundingClientRect()
			if (isVisibleRect(rect) && !el.closest(DISABLED_ANCESTOR) && isControlOrHandCursor(el)) {
				out.push({ element: el, rect })
			}
		}
		node = walker.nextNode()
	}
}

function isControlOrHandCursor(element: HTMLElement): boolean {
	if (element.matches(CURSOR_BASE_CONTROLS)) {
		return isElementVisible(element)
	}
	const root = element.getRootNode()
	const parent = element.parentElement ?? (root instanceof ShadowRoot ? root.host : null)
	if (parent?.closest(CURSOR_BASE_CONTROLS)) return false
	if (element.matches("[onclick]")) return isElementVisible(element)
	if (!isElementVisible(element)) return false
	const style = getComputedStyle(element)
	if (style.cursor !== "pointer") return false
	if (parent && getComputedStyle(parent).cursor === "pointer") return false
	return !element.querySelector(CURSOR_BASE_CONTROLS)
}

function collectHintTargets(action: HintAction): HintTarget[] {
	const seen = new Set<HTMLElement>()
	const results: HintTarget[] = []

	if (action === "yank") {
		collectMatchingTargets(document, "a[href], [href]", seen, results)
	} else if (action === "cursor") {
		collectCursorTargets(document, seen, results)
	} else {
		collectMatchingTargets(document, BASE_CONTROLS, seen, results)
	}

	results.sort((a, b) => (Math.abs(a.rect.top - b.rect.top) > 12 ? a.rect.top - b.rect.top : a.rect.left - b.rect.left))
	return results
}

function mountOverlay(
	targets: HintTarget[],
	labels: string[],
): { host: HTMLDivElement; entries: HintEntry[] } {
	const host = document.createElement("div")
	host.setAttribute("data-suppliant-overlay", "hints")
	host.style.cssText = `all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483646;${themeToCssVars(getCachedTheme())}`
	const shadow = host.attachShadow({ mode: "closed" })

	const style = document.createElement("style")
	style.textContent = `
		.hint {
			position: fixed;
			padding: 1px 4px;
			border-radius: 3px;
			background: var(--sup-accent);
			color: var(--sup-bg-darker);
			border: 1px solid var(--sup-accent);
			font-family: ui-monospace, "JetBrainsMono Nerd Font", monospace;
			font-size: 11px;
			font-weight: 700;
			line-height: 1.25;
			letter-spacing: 0.03em;
			text-transform: uppercase;
			box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35);
			white-space: nowrap;
			user-select: none;
		}
		.matched { opacity: 0.45; }
	`
	shadow.appendChild(style)

	const frag = document.createDocumentFragment()
	const entries: HintEntry[] = []

	for (let i = 0; i < targets.length; i++) {
		const target = targets[i]!
		const label = labels[i]!
		const badge = document.createElement("div")
		badge.className = "hint"
		badge.style.top = `${Math.max(0, Math.min(window.innerHeight - 18, target.rect.top))}px`
		badge.style.left = `${Math.max(0, Math.min(window.innerWidth - 28, target.rect.left))}px`

		const matchedSpan = document.createElement("span")
		matchedSpan.className = "matched"
		const restSpan = document.createElement("span")
		restSpan.textContent = label
		badge.append(matchedSpan, restSpan)
		frag.appendChild(badge)

		entries.push({ label, element: target.element, badge, matchedSpan, restSpan })
	}

	shadow.appendChild(frag)
	;(document.documentElement || document.body).appendChild(host)
	return { host, entries }
}

/**
 * Hint overlay controller backed by a single explicit state enum (`Idle | Preparing | Active`).
 * Lifecycle exit is owned solely by `ModeManager`: calling `clear()` only tears down DOM/listeners,
 * while user-initiated cancellation/activation requests mode exit via `onRequestExit()`.
 */
export class HintController {
	private state: HintState = { kind: "idle" }

	constructor(
		private readonly callbacks: {
			onOpenNewTab: (url: string) => void
			onYank: (url: string) => void
			onRequestExit: () => void
			onMultiFrameKey?: (sessionId: number, key: string) => void
			onMultiFrameStop?: (sessionId: number) => void
		},
	) {}

	/**
	 * Pure teardown called by ModeManager onExit (never re-enters ModeManager).
	 */
	clear(): void {
		if (this.state.kind === "active") {
			this.state.dismissAc.abort()
			this.state.host.remove()
		}
		this.state = { kind: "idle" }
	}

	startLocal(action: HintAction): boolean {
		this.clear()
		const targets = collectHintTargets(action)
		if (targets.length === 0) return false

		const labels = generateHintLabels(targets.length, config.hintChars)
		const { host, entries } = mountOverlay(targets, labels)
		const dismissAc = this.armAutoDismiss(null)
		this.state = { kind: "active", sessionId: null, action, typed: "", entries, host, dismissAc }
		return true
	}

	prepareFrame(sessionId: number, action: HintAction): number {
		this.clear()
		const targets = collectHintTargets(action)
		this.state = { kind: "preparing", sessionId, action, targets }
		return targets.length
	}

	renderFrame(sessionId: number, labels: string[]): boolean {
		if (this.state.kind !== "preparing" || this.state.sessionId !== sessionId) return false
		const { action, targets } = this.state
		const count = Math.min(labels.length, targets.length)
		const { host, entries } =
			count > 0
				? mountOverlay(targets.slice(0, count), labels.slice(0, count))
				: { host: document.createElement("div"), entries: [] }
		const dismissAc = this.armAutoDismiss(sessionId)
		this.state = { kind: "active", sessionId, action, typed: "", entries, host, dismissAc }
		return true
	}

	applyTypedFilter(sessionId: number, typed: string): void {
		if (this.state.kind !== "active" || this.state.sessionId !== sessionId) return
		this.state.typed = typed
		this.updateMatches()
	}

	handleKey(event: KeyboardEvent): boolean {
		if (this.state.kind !== "active") return false
		event.preventDefault()
		event.stopImmediatePropagation()

		const { sessionId } = this.state

		if (event.key === "Escape") {
			this.cancel(sessionId)
			return true
		}

		if (sessionId !== null) {
			if (event.key === "Backspace") {
				this.callbacks.onMultiFrameKey?.(sessionId, "Backspace")
				return true
			}
			if (event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return true
			const ch = event.key.toLowerCase()
			if (!config.hintChars.toLowerCase().includes(ch)) {
				this.cancel(sessionId)
				return true
			}
			this.callbacks.onMultiFrameKey?.(sessionId, ch)
			return true
		}

		if (event.key === "Backspace") {
			if (this.state.typed.length === 0) {
				this.cancel(null)
				return true
			}
			this.state.typed = this.state.typed.slice(0, -1)
			this.updateMatches()
			return true
		}

		if (event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return true
		const ch = event.key.toLowerCase()
		if (!config.hintChars.toLowerCase().includes(ch)) {
			this.cancel(null)
			return true
		}

		this.state.typed += ch
		this.updateMatches()
		return true
	}

	private cancel(sessionId: number | null): void {
		this.callbacks.onRequestExit()
		if (sessionId !== null) this.callbacks.onMultiFrameStop?.(sessionId)
	}

	private armAutoDismiss(sessionId: number | null): AbortController {
		const ac = new AbortController()
		const dismiss = () => this.cancel(sessionId)
		// Only dismiss on real document/viewport scroll (not unrelated child widgets scrolling)
		// and ignore any immediate layout reflow in the same tick as mounting.
		const onScroll = (e: Event) => {
			if (e.target === document || e.target === document.documentElement || e.target === document.body) {
				dismiss()
			}
		}
		requestAnimationFrame(() => {
			if (ac.signal.aborted) return
			window.addEventListener("scroll", onScroll, { passive: true, signal: ac.signal })
			window.addEventListener("resize", dismiss, { passive: true, once: true, signal: ac.signal })
		})
		return ac
	}

	private updateMatches(): void {
		if (this.state.kind !== "active") return
		const { typed, entries, action, sessionId } = this.state
		let exact: HintEntry | null = null
		let remaining = 0

		for (const entry of entries) {
			if (entry.label.startsWith(typed)) {
				entry.badge.style.display = ""
				entry.matchedSpan.textContent = typed
				entry.restSpan.textContent = entry.label.slice(typed.length)
				remaining++
				if (entry.label === typed) exact = entry
			} else {
				entry.badge.style.display = "none"
			}
		}

		if (exact) {
			const target = exact.element
			this.cancel(sessionId)
			this.activateTarget(target, action)
			return
		}

		if (sessionId === null && remaining === 0) {
			this.cancel(null)
		}
	}

	private activateTarget(el: HTMLElement, action: HintAction): void {
		if (action === "yank") {
			const anchor = el.closest("a[href]") as HTMLAnchorElement | null
			const rawHref = anchor?.href || el.getAttribute("href") || ""
			if (rawHref) this.callbacks.onYank(cleanHrefForYank(rawHref))
			return
		}

		if (action === "newtab") {
			const anchor = el.closest("a[href]") as HTMLAnchorElement | null
			if (anchor?.href && !anchor.href.startsWith("javascript:")) {
				this.callbacks.onOpenNewTab(anchor.href)
				return
			}
			el.dispatchEvent(
				new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, ctrlKey: true, button: 0 }),
			)
			return
		}

		if (isEditableElement(el)) {
			el.focus()
			if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
				const end = el.value.length
				try {
					el.setSelectionRange(end, end)
				} catch {
					// Not all input types support setSelectionRange.
				}
			}
			return
		}

		el.focus({ preventScroll: true })
		el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, cancelable: true, composed: true }))
		el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, composed: true, button: 0 }))
		el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, composed: true, button: 0 }))
		el.click()
	}
}
