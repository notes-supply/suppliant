import { config } from "../config"
import { getCachedTheme, loadOmarchyTheme } from "../shared/theme"
import type { BgRequest, GoogleAccountConfig } from "../shared/types"

const GOOGLE_ORIGINS = new Set(config.googleApps.map((a) => a.origin))

let lastSignature = ""
let originalFaviconHref: string | null = null

function detectAccountInPage(): GoogleAccountConfig | null {
	const url = new URL(location.href)
	const authuser = url.searchParams.get("authuser")?.toLowerCase()
	if (authuser) {
		const match = config.googleAccounts.find((a) => a.email.toLowerCase() === authuser)
		if (match) return match
	}

	const titleParts = document.title
		.toLowerCase()
		.split(" - ")
		.map((part) => part.trim())
	for (const account of config.googleAccounts) {
		if (titleParts.includes(account.email.toLowerCase())) return account
	}

	const label = document.querySelector('a[aria-label*="Google"][aria-label*="@"]')?.getAttribute("aria-label") ?? ""
	const emails = label.toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g) ?? []
	for (const account of config.googleAccounts) {
		if (emails.includes(account.email.toLowerCase())) return account
	}

	return null
}

function getCurrentIconLink(): HTMLLinkElement | null {
	return (
		document.querySelector<HTMLLinkElement>('link[rel="icon"][data-suppliant-favicon]') ??
		document.querySelector<HTMLLinkElement>('link[rel~="icon"]')
	)
}

async function paintFaviconDot(account: GoogleAccountConfig): Promise<void> {
	const theme = getCachedTheme()
	const dotColor = String(theme[account.colorKey] ?? theme.accent)
	const ringColor = theme.background

	const link = getCurrentIconLink()
	if (link && !link.hasAttribute("data-suppliant-favicon") && link.href) {
		originalFaviconHref = link.href
	}
	const baseHref = originalFaviconHref || `${location.origin}/favicon.ico`
	const signature = `${account.key}|${dotColor}|${ringColor}|${baseHref}`
	if (signature === lastSignature) return

	const img = new Image()
	img.crossOrigin = "anonymous"

	const loaded = await new Promise<boolean>((resolve) => {
		img.onload = () => resolve(true)
		img.onerror = () => resolve(false)
		img.src = baseHref
	})

	const size = 32
	const canvas = document.createElement("canvas")
	canvas.width = size
	canvas.height = size
	const ctx = canvas.getContext("2d")
	if (!ctx) return

	if (loaded) {
		ctx.drawImage(img, 0, 0, size, size)
	} else {
		ctx.fillStyle = theme.lighter_background
		ctx.beginPath()
		ctx.roundRect(2, 2, size - 4, size - 4, 6)
		ctx.fill()
		ctx.fillStyle = theme.bright_foreground
		ctx.font = "bold 18px sans-serif"
		ctx.textAlign = "center"
		ctx.textBaseline = "middle"
		ctx.fillText(account.label[0]?.toUpperCase() ?? "G", size / 2, size / 2 + 1)
	}

	// Lower-right colored account dot with ring (matching Glide google.ts visual cue).
	const r = 7.5
	const cx = size - r - 1
	const cy = size - r - 1
	ctx.beginPath()
	ctx.arc(cx, cy, r + 2, 0, Math.PI * 2)
	ctx.fillStyle = ringColor
	ctx.fill()

	ctx.beginPath()
	ctx.arc(cx, cy, r, 0, Math.PI * 2)
	ctx.fillStyle = dotColor
	ctx.fill()

	let dataUrl: string
	try {
		dataUrl = canvas.toDataURL("image/png")
	} catch {
		return
	}

	let badgeLink = document.querySelector<HTMLLinkElement>('link[data-suppliant-favicon]')
	if (!badgeLink) {
		badgeLink = document.createElement("link")
		badgeLink.rel = "icon"
		badgeLink.type = "image/png"
		badgeLink.setAttribute("data-suppliant-favicon", "1")
		document.head?.appendChild(badgeLink)
	}
	badgeLink.href = dataUrl
	lastSignature = signature
}

async function syncGoogleAccountIndicator(): Promise<void> {
	await loadOmarchyTheme()
	const account = detectAccountInPage()
	const msg: BgRequest = { type: "google.reportAccount", accountKey: account?.key ?? null }
	void chrome.runtime.sendMessage(msg).catch(() => {})
	if (account) {
		await paintFaviconDot(account)
	}
}

export function initGoogleFaviconDecorator(signal: AbortSignal): void {
	if (window !== window.top) return
	if (!GOOGLE_ORIGINS.has(location.origin)) return

	let timer: ReturnType<typeof setTimeout> | undefined
	let titleObserver: MutationObserver | null = null

	const schedule = (delayMs = 250) => {
		if (signal.aborted) return
		if (timer !== undefined) clearTimeout(timer)
		timer = setTimeout(() => {
			timer = undefined
			if (!signal.aborted) void syncGoogleAccountIndicator()
		}, delayMs)
	}

	signal.addEventListener(
		"abort",
		() => {
			if (timer !== undefined) {
				clearTimeout(timer)
				timer = undefined
			}
			titleObserver?.disconnect()
			titleObserver = null
		},
		{ once: true },
	)

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", () => schedule(300), { once: true, signal })
	} else {
		schedule(300)
	}
	window.addEventListener("load", () => schedule(600), { once: true, signal })
	window.addEventListener("focus", () => schedule(100), { signal })
	document.addEventListener(
		"visibilitychange",
		() => {
			if (!document.hidden) schedule(100)
		},
		{ signal },
	)

	const attachTitleObserver = () => {
		if (signal.aborted) return
		const titleEl = document.querySelector("title")
		if (!titleEl) return
		titleObserver = new MutationObserver(() => schedule(200))
		titleObserver.observe(titleEl, { childList: true, subtree: true, characterData: true })
	}
	if (document.head) attachTitleObserver()
	else document.addEventListener("DOMContentLoaded", attachTitleObserver, { once: true, signal })
}
