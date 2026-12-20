import { config } from "../config"
import type { GoogleAccountConfig, GoogleAppConfig } from "../shared/types"

const CACHE_STORAGE_KEY = "suppliant_google_tab_accounts"

const accountByKey = (key: string): GoogleAccountConfig | undefined => config.googleAccounts.find((a) => a.key === key)
const appByKey = (key: string): GoogleAppConfig | undefined => config.googleApps.find((a) => a.key === key)
const isGoogleOrigin = (origin: string): boolean => config.googleApps.some((a) => a.origin === origin)

// In-memory mirror backed by chrome.storage.session so MV3 service worker restarts stay fast.
let accountCache: Record<string, string> | null = null

async function getCache(): Promise<Record<string, string>> {
	if (accountCache) return accountCache
	const data = await chrome.storage.session.get<Record<string, Record<string, string>>>(CACHE_STORAGE_KEY)
	accountCache = data[CACHE_STORAGE_KEY] ?? {}
	return accountCache
}

async function saveCache(cache: Record<string, string>): Promise<void> {
	accountCache = cache
	await chrome.storage.session.set({ [CACHE_STORAGE_KEY]: cache })
}

export async function recordTabGoogleAccount(tabId: number, accountKey: string | null): Promise<void> {
	const cache = await getCache()
	const key = String(tabId)
	if (accountKey) {
		if (cache[key] === accountKey) return
		cache[key] = accountKey
	} else {
		if (!(key in cache)) return
		delete cache[key]
	}
	await saveCache(cache)
}

export async function forgetTabGoogleAccount(tabId: number): Promise<void> {
	await recordTabGoogleAccount(tabId, null)
}

function detectFromTabMetadata(tab: chrome.tabs.Tab): GoogleAccountConfig | undefined {
	const rawUrl = tab.url || tab.pendingUrl
	if (!rawUrl) return undefined
	let url: URL
	try {
		url = new URL(rawUrl)
	} catch {
		return undefined
	}
	if (!isGoogleOrigin(url.origin)) return undefined

	const authuser = url.searchParams.get("authuser")?.toLowerCase()
	if (authuser) {
		const hit = config.googleAccounts.find((a) => a.email.toLowerCase() === authuser)
		if (hit) return hit
	}

	const titleParts = (tab.title ?? "")
		.toLowerCase()
		.split(" - ")
		.map((part) => part.trim())
	for (const account of config.googleAccounts) {
		if (titleParts.includes(account.email.toLowerCase())) return account
	}

	return undefined
}

function scrapeSignedInEmails(): string[] {
	const label = document.querySelector('a[aria-label*="Google"][aria-label*="@"]')?.getAttribute("aria-label") ?? ""
	return label.toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g) ?? []
}

export async function getGoogleAccountForTab(
	tab: chrome.tabs.Tab,
	allowDomProbe = false,
): Promise<GoogleAccountConfig | undefined> {
	const meta = detectFromTabMetadata(tab)
	if (meta) {
		if (tab.id !== undefined) void recordTabGoogleAccount(tab.id, meta.key)
		return meta
	}

	if (tab.id !== undefined) {
		const cache = await getCache()
		const cachedKey = cache[String(tab.id)]
		if (cachedKey) {
			const cached = accountByKey(cachedKey)
			if (cached) {
				// Confirm tab is still on a Google app origin
				try {
					const origin = new URL(tab.url || tab.pendingUrl || "").origin
					if (isGoogleOrigin(origin)) return cached
				} catch {
					// ignore
				}
			}
		}
	}

	if (!allowDomProbe || tab.id === undefined || tab.discarded) return undefined
	try {
		const results = await chrome.scripting.executeScript({
			target: { tabId: tab.id },
			func: scrapeSignedInEmails,
		})
		for (const account of config.googleAccounts) {
			const email = account.email.toLowerCase()
			if (results.some((r) => Array.isArray(r.result) && r.result.includes(email))) {
				await recordTabGoogleAccount(tab.id, account.key)
				return account
			}
		}
	} catch {
		// Tab may be discarded, restricted, or mid-navigation.
	}
	return undefined
}

/**
 * Upgraded Google app jump:
 * - Jumps to an existing tab for (account, app)
 * - If multiple tabs exist for that (account, app), cycles cleanly through them on repeat presses
 * - If `forceNew` is true (e.g. `<leader>Sg`), opens a fresh tab right next to the current tab
 */
export async function openOrCycleGoogleApp(
	senderTab: chrome.tabs.Tab | undefined,
	accountKey: string,
	appKey: string,
	forceNew = false,
): Promise<string> {
	const account = accountByKey(accountKey)
	const app = appByKey(appKey)
	if (!account || !app) {
		throw new Error(`Unknown Google shortcut: ${accountKey}${appKey}`)
	}

	const currentTab = senderTab ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0]
	const targetUrl = `${app.url}?authuser=${encodeURIComponent(account.email)}`

	if (!forceNew) {
		const candidates = await chrome.tabs.query({ url: `${app.origin}/*` })
		const matches: chrome.tabs.Tab[] = []
		await Promise.all(
			candidates.map(async (tab) => {
				const acct = await getGoogleAccountForTab(tab, true)
				if (acct?.key === account.key) matches.push(tab)
			}),
		)

		matches.sort((a, b) => a.windowId - b.windowId || a.index - b.index)

		if (matches.length > 0) {
			const currentIdx = currentTab?.id !== undefined ? matches.findIndex((t) => t.id === currentTab.id) : -1
			if (matches.length === 1 && currentIdx === 0) {
				return `Already on ${app.name} (${account.label})`
			}
			const nextTab = matches[(currentIdx + 1) % matches.length]!
			if (nextTab.id !== undefined) {
				await chrome.tabs.update(nextTab.id, { active: true })
				await chrome.windows.update(nextTab.windowId, { focused: true })
				const suffix = matches.length > 1 ? ` [${((currentIdx + 1) % matches.length) + 1}/${matches.length}]` : ""
				return `${app.name} (${account.label})${suffix}`
			}
		}
	}

	const created = await chrome.tabs.create({
		url: targetUrl,
		windowId: currentTab?.windowId,
		index: currentTab ? currentTab.index + 1 : undefined,
		openerTabId: currentTab?.id,
		active: true,
	})
	if (created.id !== undefined) {
		await recordTabGoogleAccount(created.id, account.key)
	}
	return `Opened ${app.name} (${account.label})`
}

/**
 * Switch the current Google tab between configured accounts (`<leader>ga`).
 */
export async function switchCurrentTabGoogleAccount(senderTab: chrome.tabs.Tab | undefined): Promise<string> {
	const tab = senderTab ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0]
	if (!tab?.id || !tab.url) throw new Error("No active tab")

	let url: URL
	try {
		url = new URL(tab.url)
	} catch {
		throw new Error("Current tab is not a Google app")
	}

	const app = config.googleApps.find((a) => a.origin === url.origin)
	if (!app) throw new Error("Not on Gmail, Calendar, or Drive")

	const current = await getGoogleAccountForTab(tab, true)
	const idx = current ? config.googleAccounts.findIndex((a) => a.key === current.key) : -1
	const next = config.googleAccounts[(idx + 1) % config.googleAccounts.length]!

	const nextUrl = `${app.url}?authuser=${encodeURIComponent(next.email)}`
	await recordTabGoogleAccount(tab.id, next.key)
	await chrome.tabs.update(tab.id, { url: nextUrl })
	return `${app.name} -> ${next.label}`
}
