export interface KeyTrieNode<T> {
	action?: T
	children?: Map<string, KeyTrieNode<T>>
}

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "NumLock"])

const SPECIAL_KEY_NAMES: Record<string, string> = {
	" ": "Space",
	Escape: "Escape",
	Enter: "Enter",
	Tab: "Tab",
	Backspace: "Backspace",
	Delete: "Delete",
	ArrowUp: "Up",
	ArrowDown: "Down",
	ArrowLeft: "Left",
	ArrowRight: "Right",
	Home: "Home",
	End: "End",
	PageUp: "PageUp",
	PageDown: "PageDown",
}

/**
 * Convert a KeyboardEvent into a canonical Suppliant key token:
 * e.g. "j", "G", "<Space>", "<C-j>", "<S-Escape>", "<C-6>"
 */
export function eventToKeyToken(event: {
	key: string
	ctrlKey: boolean
	altKey: boolean
	metaKey: boolean
	shiftKey: boolean
}): string | null {
	if (MODIFIER_KEYS.has(event.key)) return null

	const special = SPECIAL_KEY_NAMES[event.key]
	const base = special ?? event.key

	if (!event.ctrlKey && !event.altKey && !event.metaKey) {
		if (special) {
			return event.shiftKey ? `<S-${special}>` : `<${special}>`
		}
		if (base.length === 1) return base
		return event.shiftKey ? `<S-${base}>` : `<${base}>`
	}

	const mods: string[] = []
	if (event.ctrlKey) mods.push("C")
	if (event.altKey) mods.push("A")
	if (event.metaKey) mods.push("M")
	if (event.shiftKey && (special || base.length > 1 || /^[a-zA-Z]$/.test(base))) {
		mods.push("S")
	}

	const normalizedBase = base.length === 1 && !event.shiftKey ? base.toLowerCase() : base
	return `<${mods.join("-")}-${normalizedBase}>`
}

/**
 * Parse a keymap specification string like `"<leader>sg"`, `"gg"`, `"<C-6>"`
 * into canonical key tokens.
 */
export function parseKeySequence(sequence: string, leader: string): string[] {
	const expanded = sequence.replaceAll("<leader>", leader)
	const tokens: string[] = []
	let i = 0
	while (i < expanded.length) {
		if (expanded[i] === "<") {
			const end = expanded.indexOf(">", i + 1)
			if (end !== -1) {
				tokens.push(canonicalizeBracketToken(expanded.slice(i, end + 1)))
				i = end + 1
				continue
			}
		}
		tokens.push(expanded[i]!)
		i++
	}
	return tokens
}

function canonicalizeBracketToken(raw: string): string {
	const inner = raw.slice(1, -1)
	const parts = inner.split("-")
	if (parts.length === 1) {
		const key = parts[0]!
		if (key.toLowerCase() === "space") return "<Space>"
		if (key.toLowerCase() === "esc" || key.toLowerCase() === "escape") return "<Escape>"
		if (key.toLowerCase() === "tab") return "<Tab>"
		if (key.toLowerCase() === "cr" || key.toLowerCase() === "enter") return "<Enter>"
		return `<${key}>`
	}
	const key = parts.pop()!
	const mods = parts.map((m) => m.toUpperCase())
	const normKey =
		key.toLowerCase() === "space"
			? "Space"
			: key.toLowerCase() === "esc" || key.toLowerCase() === "escape"
				? "Escape"
				: key.toLowerCase() === "tab"
					? "Tab"
					: key
	return `<${mods.join("-")}-${normKey}>`
}

export function buildKeyTrie<T>(bindings: Record<string, T>, leader: string): KeyTrieNode<T> {
	const root: KeyTrieNode<T> = {}
	for (const [sequence, action] of Object.entries(bindings)) {
		const tokens = parseKeySequence(sequence, leader)
		if (tokens.length === 0) continue
		let node = root
		for (const token of tokens) {
			if (!node.children) node.children = new Map()
			let next = node.children.get(token)
			if (!next) {
				next = {}
				node.children.set(token, next)
			}
			node = next
		}
		node.action = action
	}
	return root
}

export type KeyMatchResult<T> =
	| { status: "matched"; action: T; count: number }
	| { status: "pending"; buffer: string[] }
	| { status: "none" }

export interface KeyMatcherOptions {
	timeoutMs?: number
	acceptCounts?: boolean
	maxCount?: number
	onTimeout?: () => void
}

export class KeySequenceMatcher<T> {
	private root: KeyTrieNode<T>
	private current: KeyTrieNode<T>
	private buffer: string[] = []
	private countDigits = ""
	private timer: ReturnType<typeof setTimeout> | undefined
	private readonly timeoutMs: number
	private readonly acceptCounts: boolean
	private readonly maxCount: number
	private readonly onTimeout?: () => void

	constructor(bindings: Record<string, T>, leader: string, opts: KeyMatcherOptions = {}) {
		this.root = buildKeyTrie(bindings, leader)
		this.current = this.root
		this.timeoutMs = opts.timeoutMs ?? 1000
		this.acceptCounts = opts.acceptCounts ?? false
		this.maxCount = opts.maxCount ?? 999
		this.onTimeout = opts.onTimeout
	}

	reset(): void {
		this.current = this.root
		this.buffer.length = 0
		this.countDigits = ""
		if (this.timer !== undefined) {
			clearTimeout(this.timer)
			this.timer = undefined
		}
	}

	hasPending(): boolean {
		return this.buffer.length > 0 || this.countDigits.length > 0
	}

	private armTimer(): void {
		if (this.timer !== undefined) clearTimeout(this.timer)
		this.timer = setTimeout(() => {
			this.reset()
			this.onTimeout?.()
		}, this.timeoutMs)
	}

	reachableActions(): T[] {
		const actions: T[] = []
		const stack = [this.current]
		while (stack.length > 0) {
			const node = stack.pop()!
			if (node.action !== undefined) actions.push(node.action)
			for (const child of node.children?.values() ?? []) stack.push(child)
		}
		return actions
	}

	private displayBuffer(): string[] {
		return this.countDigits ? [this.countDigits, ...this.buffer] : [...this.buffer]
	}

	feed(token: string): KeyMatchResult<T> {
		// Accept leading Vim count prefix (e.g. `5j`, `12k`, `2gt`) before a chord starts.
		if (this.acceptCounts && this.buffer.length === 0 && token.length === 1) {
			const code = token.charCodeAt(0)
			const isZero = code === 48
			const isNonZeroDigit = code >= 49 && code <= 57
			if (isNonZeroDigit || (isZero && this.countDigits.length > 0)) {
				if (this.countDigits.length < 3) {
					this.countDigits += token
				}
				this.armTimer()
				return { status: "pending", buffer: this.displayBuffer() }
			}
		}

		const next = this.current.children?.get(token)
		if (!next) {
			const hadPending = this.hasPending()
			this.reset()
			if (hadPending) return this.feed(token)
			return { status: "none" }
		}

		this.buffer.push(token)
		if (next.action !== undefined && !next.children) {
			const action = next.action
			const parsed = this.countDigits ? Math.min(this.maxCount, Number.parseInt(this.countDigits, 10) || 1) : 1
			this.reset()
			return { status: "matched", action, count: parsed }
		}

		this.current = next
		this.armTimer()
		return { status: "pending", buffer: this.displayBuffer() }
	}
}
