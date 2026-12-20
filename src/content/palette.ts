import { fuzzyScore } from "../shared/fuzzy"
import { getCachedTheme, themeToCssVars } from "../shared/theme"
import type { BgRequest, BgResponse, PaletteItem, PaletteMode } from "../shared/types"
import { resolveOmniInput } from "../shared/url"

const MODE_LABELS: Record<PaletteMode, { badge: string; placeholder: string }> = {
	tabs: { badge: "TABS", placeholder: "Switch tab... (Ctrl+j/k move · Ctrl+d close · Tab switch mode)" },
	omni: { badge: "OPEN", placeholder: "Open URL, search, tab, bookmark, or history... (g/gh/cr/dr/mdn/arch/yt)" },
	"omni-newtab": { badge: "NEW TAB", placeholder: "Open in new tab next to current... (g/gh/cr/dr/mdn/arch/yt)" },
	commands: { badge: "CMD", placeholder: "Run Suppliant command..." },
}

const MODE_CYCLE: PaletteMode[] = ["tabs", "omni", "commands"]

const PALETTE_CSS = `
	* { box-sizing: border-box; }
	.backdrop {
		position: fixed;
		inset: 0;
		background: rgba(0, 0, 0, 0.42);
		display: flex;
		align-items: flex-start;
		justify-content: center;
		padding-top: 11vh;
		font-family: ui-monospace, "JetBrainsMono Nerd Font", "Cascadia Code", monospace;
		color: var(--sup-fg);
	}
	.backdrop.embedded {
		position: static;
		inset: auto;
		background: transparent;
		padding: 0;
		display: block;
		width: 100%;
		height: 100%;
	}
	.panel {
		width: min(740px, 92vw);
		background: var(--sup-bg);
		border: 1px solid var(--sup-muted);
		border-radius: 10px;
		box-shadow: 0 20px 56px rgba(0, 0, 0, 0.55);
		overflow: hidden;
		display: flex;
		flex-direction: column;
	}
	.backdrop.embedded .panel {
		width: 100%;
		border: none;
		border-radius: 0;
		box-shadow: none;
	}
	.header {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 10px 14px;
		background: var(--sup-bg-dark);
		border-bottom: 1px solid var(--sup-muted);
	}
	.mode-badge {
		flex-shrink: 0;
		padding: 2px 7px;
		border-radius: 4px;
		background: var(--sup-accent);
		color: var(--sup-bg-darker);
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.05em;
	}
	.input {
		flex: 1;
		min-width: 0;
		border: none;
		outline: none;
		background: transparent;
		color: var(--sup-fg-bright);
		font: inherit;
		font-size: 14px;
	}
	.input::placeholder {
		color: var(--sup-fg-dim);
	}
	.count {
		flex-shrink: 0;
		font-size: 11px;
		color: var(--sup-fg-dim);
	}
	.list {
		max-height: min(440px, 56vh);
		overflow-y: auto;
		padding: 4px 0;
	}
	.backdrop.embedded .list {
		max-height: 430px;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 7px 14px;
		cursor: pointer;
		border-left: 2px solid transparent;
	}
	.row.selected {
		background: var(--sup-selection);
		border-left-color: var(--sup-accent);
	}
	.kind {
		flex-shrink: 0;
		width: 44px;
		font-size: 10px;
		font-weight: 700;
		text-transform: uppercase;
		color: var(--sup-fg-dim);
		letter-spacing: 0.04em;
	}
	.kind.tab { color: var(--sup-cyan); }
	.kind.bookmark { color: var(--sup-yellow); }
	.kind.history { color: var(--sup-fg-dim); }
	.kind.command { color: var(--sup-magenta); }
	.kind.search { color: var(--sup-accent); }
	.kind.google { color: var(--sup-green); }
	.main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 1px;
	}
	.title-line {
		display: flex;
		align-items: center;
		gap: 7px;
		min-width: 0;
	}
	.title {
		color: var(--sup-fg-bright);
		font-size: 13px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.subtitle {
		color: var(--sup-fg-dim);
		font-size: 11px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.acct-pill {
		flex-shrink: 0;
		padding: 1px 6px;
		border-radius: 999px;
		font-size: 10px;
		font-weight: 700;
		color: var(--sup-bg-darker);
	}
	.flag {
		flex-shrink: 0;
		font-size: 10px;
		color: var(--sup-fg-dim);
	}
	.empty {
		padding: 20px 14px;
		color: var(--sup-fg-dim);
		font-size: 12px;
		text-align: center;
	}
	.footer {
		display: flex;
		justify-content: space-between;
		padding: 6px 14px;
		font-size: 11px;
		color: var(--sup-fg-dim);
		background: var(--sup-bg-dark);
		border-top: 1px solid var(--sup-muted);
	}
`

export interface PaletteDeps {
	sendBg: (req: BgRequest) => Promise<BgResponse>
	onClose: () => void
}

export class PaletteWidget {
	private mode: PaletteMode = "tabs"
	private allItems: PaletteItem[] = []
	private filtered: PaletteItem[] = []
	private selectedIndex = 0
	private typed = ""
	private appliedTyped: string | null = null
	private allowCompletion = true
	private submitting = false
	private omniSeq = 0
	private suggestTimer: ReturnType<typeof setTimeout> | undefined
	private inputEl!: HTMLInputElement
	private badgeEl!: HTMLSpanElement
	private countEl!: HTMLSpanElement
	private listEl!: HTMLDivElement
	private footerLeftEl!: HTMLSpanElement
	private rootEl: HTMLDivElement

	constructor(
		container: ShadowRoot | HTMLElement,
		private readonly deps: PaletteDeps,
		private readonly embedded = false,
	) {
		const style = document.createElement("style")
		style.textContent = PALETTE_CSS

		const backdrop = document.createElement("div")
		backdrop.className = embedded ? "backdrop embedded" : "backdrop"
		if (!embedded) {
			backdrop.addEventListener("mousedown", (e) => {
				if (e.target === backdrop) this.deps.onClose()
			})
		}

		const panel = document.createElement("div")
		panel.className = "panel"

		const header = document.createElement("div")
		header.className = "header"

		this.badgeEl = document.createElement("span")
		this.badgeEl.className = "mode-badge"

		this.inputEl = document.createElement("input")
		this.inputEl.className = "input"
		this.inputEl.type = "text"
		this.inputEl.autocomplete = "off"
		this.inputEl.spellcheck = false

		this.countEl = document.createElement("span")
		this.countEl.className = "count"

		header.append(this.badgeEl, this.inputEl, this.countEl)

		this.listEl = document.createElement("div")
		this.listEl.className = "list"

		const footer = document.createElement("div")
		footer.className = "footer"
		this.footerLeftEl = document.createElement("span")
		const footerRight = document.createElement("span")
		footerRight.textContent = "C-j/k nav · Enter open · S-Enter newtab · Tab mode · Esc close"
		footer.append(this.footerLeftEl, footerRight)

		panel.append(header, this.listEl, footer)
		backdrop.appendChild(panel)
		container.append(style, backdrop)
		this.rootEl = backdrop

		this.inputEl.addEventListener("input", (event) => {
			this.typed = this.inputEl.value
			this.allowCompletion = !(event as InputEvent).inputType?.startsWith("delete")
			this.filterAndRender(this.allowCompletion)
		})
		this.inputEl.addEventListener("keydown", (e) => void this.onKeyDown(e))
	}

	async setMode(mode: PaletteMode): Promise<void> {
		this.mode = mode
		const meta = MODE_LABELS[mode]
		this.badgeEl.textContent = meta.badge
		this.inputEl.placeholder = meta.placeholder
		this.footerLeftEl.textContent = mode === "tabs" ? "C-d close tab" : "Suppliant"
		this.selectedIndex = 0
		this.appliedTyped = null
		this.allowCompletion = true

		const res = await this.deps.sendBg({ type: "palette.query", mode })
		this.allItems = res.items ?? []
		this.filterAndRender()
		this.inputEl.focus()
	}

	focus(): void {
		this.inputEl.focus()
	}

	destroy(): void {
		if (this.suggestTimer !== undefined) clearTimeout(this.suggestTimer)
		this.rootEl.remove()
	}

	private isOmni(): boolean {
		return this.mode === "omni" || this.mode === "omni-newtab"
	}

	private async omniQuery(typed: string, suggest: boolean, complete: boolean): Promise<boolean> {
		const seq = suggest ? this.omniSeq : ++this.omniSeq
		const res = await this.deps.sendBg({ type: "palette.omni", query: typed, suggest, complete: this.allowCompletion })
		if (seq !== this.omniSeq || this.typed !== typed || !this.isOmni()) return false
		const selectedId = suggest ? this.filtered[this.selectedIndex]?.id : undefined
		this.filtered = res.items ?? []
		this.appliedTyped = typed
		const kept = selectedId ? this.filtered.findIndex((item) => item.id === selectedId) : -1
		this.selectedIndex = kept === -1 ? 0 : kept
		this.countEl.textContent = `${this.filtered.length}`
		this.renderList()
		const completion = res.complete
		const caretAtEnd = this.inputEl.selectionStart === typed.length && this.inputEl.value === typed
		if (!suggest && complete && caretAtEnd && completion && completion.length > typed.length && completion.toLowerCase().startsWith(typed.toLowerCase())) {
			this.inputEl.value = typed + completion.slice(typed.length)
			this.inputEl.setSelectionRange(typed.length, this.inputEl.value.length)
		}
		return true
	}

	private acceptCompletion(): boolean {
		const { selectionStart, selectionEnd, value } = this.inputEl
		if (!this.isOmni() || selectionStart === null || selectionStart === selectionEnd || selectionEnd !== value.length) return false
		this.inputEl.setSelectionRange(value.length, value.length)
		this.typed = value
		this.filterAndRender(false)
		return true
	}

	private filterAndRender(complete = false): void {
		const query = this.typed.trim()
		this.appliedTyped = null
		if (this.isOmni() && query) {
			void this.omniQuery(this.typed, false, complete)
			if (this.suggestTimer !== undefined) clearTimeout(this.suggestTimer)
			const typed = this.typed
			this.suggestTimer = setTimeout(() => {
				this.suggestTimer = undefined
				if (this.typed === typed) void this.omniQuery(typed, true, false)
			}, 120)
			return
		}

		let results: PaletteItem[]
		if (!query) {
			results = this.allItems.slice(0, 60)
		} else {
			const scored: Array<{ item: PaletteItem; score: number }> = []
			for (const item of this.allItems) {
				const accountText = item.googleAccount ? ` ${item.googleAccount.label}` : ""
				const titleScore = fuzzyScore(query, item.title + accountText)
				const subScore = fuzzyScore(query, item.subtitle)
				let best: number | null = null
				if (titleScore !== null) best = titleScore + 40
				if (subScore !== null && (best === null || subScore > best)) best = subScore
				if (best !== null) {
					scored.push({ item, score: best + (item.scoreBoost ?? 0) })
				}
			}
			scored.sort((a, b) => b.score - a.score)
			results = scored.slice(0, 60).map((s) => s.item)
		}

		this.filtered = results
		if (this.selectedIndex >= results.length) {
			this.selectedIndex = Math.max(0, results.length - 1)
		}
		this.countEl.textContent = `${results.length}`
		this.renderList()
	}

	private renderList(): void {
		const theme = getCachedTheme()
		this.listEl.textContent = ""

		if (this.filtered.length === 0) {
			const empty = document.createElement("div")
			empty.className = "empty"
			empty.textContent = "No matches"
			this.listEl.appendChild(empty)
			return
		}

		const frag = document.createDocumentFragment()
		for (let i = 0; i < this.filtered.length; i++) {
			const item = this.filtered[i]!
			const row = document.createElement("div")
			row.className = i === this.selectedIndex ? "row selected" : "row"
			row.addEventListener("mouseenter", () => {
				if (this.selectedIndex !== i) {
					this.selectedIndex = i
					this.updateSelectionHighlight()
				}
			})
			row.addEventListener("mousedown", (e) => {
				e.preventDefault()
				void this.activate(item, e.shiftKey)
			})

			const kind = document.createElement("span")
			kind.className = `kind ${item.kind}`
			kind.textContent = item.kind

			const main = document.createElement("div")
			main.className = "main"

			const titleLine = document.createElement("div")
			titleLine.className = "title-line"

			if (item.googleAccount) {
				const pill = document.createElement("span")
				pill.className = "acct-pill"
				pill.textContent = item.googleAccount.label
				pill.style.background = String(theme[item.googleAccount.colorKey] ?? theme.accent)
				titleLine.appendChild(pill)
			}

			const title = document.createElement("span")
			title.className = "title"
			title.textContent = item.title
			titleLine.appendChild(title)

			if (item.pinned) {
				const pin = document.createElement("span")
				pin.className = "flag"
				pin.textContent = "[pin]"
				titleLine.appendChild(pin)
			}
			if (item.audible) {
				const aud = document.createElement("span")
				aud.className = "flag"
				aud.textContent = "[audio]"
				titleLine.appendChild(aud)
			}

			const subtitle = document.createElement("span")
			subtitle.className = "subtitle"
			subtitle.textContent = item.subtitle

			main.append(titleLine, subtitle)
			row.append(kind, main)
			frag.appendChild(row)
		}

		this.listEl.appendChild(frag)
		this.scrollSelectedIntoView()
	}

	private updateSelectionHighlight(): void {
		const children = this.listEl.children
		for (let i = 0; i < children.length; i++) {
			children[i]?.classList.toggle("selected", i === this.selectedIndex)
		}
		this.scrollSelectedIntoView()
	}

	private scrollSelectedIntoView(): void {
		const selected = this.listEl.children[this.selectedIndex]
		if (selected instanceof HTMLElement) {
			selected.scrollIntoView({ block: "nearest" })
		}
	}

	move(delta: number): void {
		if (this.filtered.length === 0) return
		this.selectedIndex = (this.selectedIndex + delta + this.filtered.length) % this.filtered.length
		this.updateSelectionHighlight()
	}

	private async onKeyDown(event: KeyboardEvent): Promise<void> {
		event.stopPropagation()

		if (event.key === "Escape") {
			event.preventDefault()
			this.deps.onClose()
			return
		}

		if ((event.ctrlKey && (event.key === "j" || event.key === "n")) || event.key === "ArrowDown") {
			event.preventDefault()
			this.move(1)
			return
		}

		if ((event.ctrlKey && (event.key === "k" || event.key === "p")) || event.key === "ArrowUp") {
			event.preventDefault()
			this.move(-1)
			return
		}

		if ((event.key === "Tab" && !event.shiftKey) || event.key === "ArrowRight") {
			if (this.acceptCompletion()) {
				event.preventDefault()
				return
			}
		}

		if (event.key === "Tab") {
			event.preventDefault()
			const baseMode = this.mode === "omni-newtab" ? "omni" : this.mode
			const idx = MODE_CYCLE.indexOf(baseMode)
			const next = MODE_CYCLE[(idx + (event.shiftKey ? -1 : 1) + MODE_CYCLE.length) % MODE_CYCLE.length]!
			await this.setMode(next)
			return
		}

		if (event.ctrlKey && event.key === "d") {
			const item = this.filtered[this.selectedIndex]
			if (item?.kind === "tab" && item.tabId !== undefined) {
				event.preventDefault()
				await this.deps.sendBg({ type: "tab.close", tabId: item.tabId })
				this.allItems = this.allItems.filter((x) => x.tabId !== item.tabId)
				this.filterAndRender()
			}
			return
		}

		if (event.key === "Enter") {
			event.preventDefault()
			if (this.submitting) return
			this.submitting = true
			try {
				await this.submit(event.shiftKey)
			} finally {
				this.submitting = false
			}
		}
	}

	private async submit(shiftNewTab: boolean): Promise<void> {
		if (this.isOmni() && this.typed.trim() && this.appliedTyped !== this.typed && !(await this.omniQuery(this.typed, false, false))) return
		const item = this.filtered[this.selectedIndex]
		if (item) {
			await this.activate(item, shiftNewTab)
		} else if (this.inputEl.value.trim()) {
			const url = resolveOmniInput(this.inputEl.value)
			await this.deps.sendBg({
				type: "tab.open",
				url,
				newTab: this.mode === "omni-newtab" || shiftNewTab,
				active: true,
			})
			this.deps.onClose()
		}
	}

	private async activate(item: PaletteItem, shiftNewTab: boolean): Promise<void> {
		if (item.kind === "tab" && item.tabId !== undefined) {
			await this.deps.sendBg({ type: "tab.activate", tabId: item.tabId, windowId: item.windowId })
			this.deps.onClose()
			return
		}
		if (item.kind === "command" && item.commandId) {
			this.deps.onClose()
			await this.deps.sendBg({ type: "command.run", commandId: item.commandId })
			return
		}
		if (item.url) {
			const newTab = this.mode === "omni-newtab" || shiftNewTab
			await this.deps.sendBg({ type: "tab.open", url: item.url, newTab, active: true })
			this.deps.onClose()
		}
	}
}

interface ActivePalette {
	host: HTMLDivElement
	widget: PaletteWidget
	port: chrome.runtime.Port | null
	previousFocus: Element | null
	leave: AbortController
}

/**
 * In-page palette overlay backed by a single explicit `ActivePalette | null` state
 * and a `suppliant-palette` Port (so Chrome auto-cleans up on tab close/navigation).
 * Lifecycle exit is owned solely by `ModeManager`: `clear()` tears down DOM/port without re-entering.
 */
export class PaletteOverlay {
	private active: ActivePalette | null = null
	private prefetched: { mode: PaletteMode; at: number; response: Promise<BgResponse> } | null = null

	constructor(
		private readonly deps: {
			sendBg: (req: BgRequest) => Promise<BgResponse>
			onRequestExit: () => void
		},
	) {}

	prefetch(mode: PaletteMode): void {
		this.prefetched = { mode, at: Date.now(), response: this.deps.sendBg({ type: "palette.query", mode }) }
	}

	private sendBg = (req: BgRequest): Promise<BgResponse> => {
		const prefetched = this.prefetched
		this.prefetched = null
		if (req.type === "palette.query" && prefetched?.mode === req.mode && Date.now() - prefetched.at < 2000) return prefetched.response
		return this.deps.sendBg(req)
	}

	async open(mode: PaletteMode): Promise<void> {
		this.clear()
		const previousFocus = document.activeElement

		const host = document.createElement("div")
		host.setAttribute("data-suppliant-overlay", "palette")
		host.style.cssText = `all:initial;position:fixed;inset:0;z-index:2147483647;${themeToCssVars(getCachedTheme())}`
		const shadow = host.attachShadow({ mode: "closed" })

		;(document.documentElement || document.body).appendChild(host)
		const widget = new PaletteWidget(shadow, {
			sendBg: this.sendBg,
			onClose: () => this.deps.onRequestExit(),
		})

		let port: chrome.runtime.Port | null = null
		try {
			port = chrome.runtime.connect({ name: "suppliant-palette" })
			port.onMessage.addListener((message) => {
				const msg = message as { type?: string; delta?: number } | null
				if (msg?.type === "palette.move" && typeof msg.delta === "number") {
					widget.move(msg.delta)
				}
			})
		} catch {
			port = null
		}

		const leave = new AbortController()
		document.addEventListener("visibilitychange", () => document.hidden && this.deps.onRequestExit(), { signal: leave.signal })
		this.active = { host, widget, port, previousFocus, leave }
		await widget.setMode(mode)
	}

	applyTheme(): void {
		if (!this.active) return
		this.active.host.style.cssText = `all:initial;position:fixed;inset:0;z-index:2147483647;${themeToCssVars(getCachedTheme())}`
	}

	/**
	 * Pure teardown called by ModeManager onExit (never re-enters ModeManager).
	 */
	clear(): void {
		if (!this.active) return
		const { host, widget, port, previousFocus, leave } = this.active
		this.active = null
		leave.abort()
		try {
			port?.disconnect()
		} catch {
			// ignore
		}
		widget.destroy()
		host.remove()
		if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
			previousFocus.focus({ preventScroll: true })
		}
	}
}
