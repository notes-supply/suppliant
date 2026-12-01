import { getCachedTheme, loadOmarchyTheme, themeToCssVars } from "../shared/theme"

let host: HTMLDivElement | null = null
let shadow: ShadowRoot | null = null
let toastEl: HTMLDivElement | null = null
let badgeEl: HTMLDivElement | null = null
let hideTimer: ReturnType<typeof setTimeout> | undefined

function ensureMounted(): void {
	if (host && host.isConnected) return
	host = document.createElement("div")
	host.setAttribute("data-suppliant-hud", "")
	host.style.cssText = "all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;"
	shadow = host.attachShadow({ mode: "closed" })

	const style = document.createElement("style")
	style.textContent = `
		.wrap {
			position: fixed;
			right: 14px;
			bottom: 14px;
			display: flex;
			flex-direction: column;
			align-items: flex-end;
			gap: 6px;
			font-family: ui-monospace, "JetBrainsMono Nerd Font", "Cascadia Code", monospace;
			font-size: 12px;
			line-height: 1.35;
			pointer-events: none;
		}
		.pill {
			display: none;
			max-width: 420px;
			padding: 6px 11px;
			border-radius: 6px;
			background: var(--sup-bg-dark);
			color: var(--sup-fg-bright);
			border: 1px solid var(--sup-muted);
			box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
			white-space: pre-wrap;
			word-break: break-word;
		}
		.pill.visible { display: block; }
		.pill.accent {
			border-color: var(--sup-accent);
			color: var(--sup-accent);
			font-weight: 600;
		}
		.pill.warn {
			border-color: var(--sup-yellow);
			color: var(--sup-yellow);
			font-weight: 600;
		}
	`

	const wrap = document.createElement("div")
	wrap.className = "wrap"

	toastEl = document.createElement("div")
	toastEl.className = "pill"

	badgeEl = document.createElement("div")
	badgeEl.className = "pill accent"

	wrap.append(toastEl, badgeEl)
	shadow.append(style, wrap)
	;(document.documentElement || document.body).appendChild(host)
	applyHudTheme()
}

export function applyHudTheme(): void {
	if (!host) return
	host.style.cssText = `all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;${themeToCssVars(getCachedTheme())}`
}

export function showToast(message: string, durationMs = 1800, tone: "normal" | "accent" | "warn" = "normal"): void {
	if (window !== window.top) return
	ensureMounted()
	void loadOmarchyTheme().then(({ changed }) => {
		if (changed) applyHudTheme()
	})
	if (!toastEl) return
	toastEl.textContent = message
	toastEl.className = tone === "normal" ? "pill visible" : `pill visible ${tone}`
	if (hideTimer !== undefined) clearTimeout(hideTimer)
	hideTimer = setTimeout(() => {
		if (toastEl) toastEl.classList.remove("visible")
		hideTimer = undefined
	}, durationMs)
}

export function setModeBadge(label: string | null, tone: "accent" | "warn" = "accent"): void {
	if (window !== window.top) return
	if (!label) {
		if (badgeEl) badgeEl.classList.remove("visible")
		return
	}
	ensureMounted()
	void loadOmarchyTheme().then(({ changed }) => {
		if (changed) applyHudTheme()
	})
	if (!badgeEl) return
	badgeEl.textContent = label
	badgeEl.className = `pill visible ${tone}`
}
