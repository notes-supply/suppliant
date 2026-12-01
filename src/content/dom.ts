const EDITABLE_INPUT_TYPES = new Set([
	"",
	"text",
	"search",
	"url",
	"email",
	"password",
	"tel",
	"number",
	"date",
	"datetime-local",
	"month",
	"time",
	"week",
])

/**
 * Traverse into open Shadow DOMs to find the true focused element.
 */
export function getDeepActiveElement(root: Document | ShadowRoot = document): Element | null {
	let active = root.activeElement
	while (active?.shadowRoot?.activeElement) {
		active = active.shadowRoot.activeElement
	}
	return active
}

export function isEditableElement(el: Element | null): boolean {
	if (!el || !(el instanceof HTMLElement)) return false
	if (el.isContentEditable) return true
	const tag = el.tagName
	if (tag === "TEXTAREA" || tag === "SELECT") return true
	if (tag === "INPUT") {
		const input = el as HTMLInputElement
		if (input.readOnly || input.disabled) return false
		const type = (input.type || "").toLowerCase()
		return EDITABLE_INPUT_TYPES.has(type)
	}
	const role = el.getAttribute("role")
	// Note: many buttons/divs use role="combobox" as a dropdown trigger, not a text box.
	return role === "textbox" || role === "searchbox"
}

export function blurActiveElement(): void {
	const active = getDeepActiveElement()
	if (active instanceof HTMLElement) {
		active.blur()
	}
}

function isScrollable(el: Element, axis: "x" | "y"): boolean {
	const style = getComputedStyle(el)
	const overflow = axis === "y" ? style.overflowY : style.overflowX
	if (overflow !== "auto" && overflow !== "scroll" && overflow !== "overlay") {
		return false
	}
	return axis === "y"
		? el.scrollHeight > el.clientHeight + 2
		: el.scrollWidth > el.clientWidth + 2
}

/**
 * Find the best scrollable container:
 * 1) Active element's scrollable ancestor (if any)
 * 2) Document scrollingElement (if scrollable)
 * 3) Largest visible scrollable container near viewport center (for SPAs like Gmail/Notion/Discord)
 */
export function findScrollTarget(axis: "x" | "y"): Element | Window {
	let el = getDeepActiveElement()
	while (el && el !== document.body && el !== document.documentElement) {
		if (isScrollable(el, axis)) return el
		const root = el.getRootNode()
		el = el.parentElement ?? (root instanceof ShadowRoot ? root.host : null)
	}

	const docEl = document.scrollingElement
	if (docEl) {
		const hasScroll =
			axis === "y"
				? docEl.scrollHeight > window.innerHeight + 2
				: docEl.scrollWidth > window.innerWidth + 2
		if (hasScroll) return window
	}

	// SPA fallback: walk up from element at viewport center
	const center = document.elementFromPoint(window.innerWidth * 0.5, window.innerHeight * 0.5)
	let cur: Element | null = center
	while (cur && cur !== document.documentElement) {
		if (isScrollable(cur, axis)) return cur
		cur = cur.parentElement
	}

	return window
}

export function scrollPage(dx: number, dy: number, smooth: boolean): void {
	const axis: "x" | "y" = dy !== 0 ? "y" : "x"
	const target = findScrollTarget(axis)
	const behavior: ScrollBehavior = smooth ? "smooth" : "instant"
	target.scrollBy({ left: dx, top: dy, behavior })
}

export function scrollHalfPage(direction: 1 | -1, ratio: number, smooth: boolean): void {
	const target = findScrollTarget("y")
	const height = target === window ? window.innerHeight : (target as Element).clientHeight
	const behavior: ScrollBehavior = smooth ? "smooth" : "instant"
	target.scrollBy({ top: Math.round(height * ratio) * direction, behavior })
}

export function scrollToEdge(edge: "top" | "bottom"): void {
	const target = findScrollTarget("y")
	if (target === window) {
		const maxY = Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0)
		window.scrollTo({ top: edge === "top" ? 0 : maxY, behavior: "instant" })
	} else {
		const el = target as Element
		el.scrollTo({ top: edge === "top" ? 0 : el.scrollHeight, behavior: "instant" })
	}
}
