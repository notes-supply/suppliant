// Direct port of Glide's site-reset.ts for Chrome MV3.
// Clears only the active origin's SW, localStorage, sessionStorage, Cache Storage,
// IndexedDB, and first-party cookies. HTTP cache is intentionally left alone.

const activeResets = new Set<string>()

interface PageResetResult {
	cleared: string[]
	failed: string[]
}

async function resetPageStorageInTab(expectedOrigin: string): Promise<PageResetResult> {
	if (location.origin !== expectedOrigin) {
		throw new Error("The tab navigated. Nothing was cleared.")
	}
	const cleared: string[] = []
	const failed: string[] = []

	async function clear(name: string, action: () => unknown): Promise<void> {
		try {
			await action()
			cleared.push(name)
		} catch (error) {
			failed.push(`${name}: ${String(error)}`)
		}
	}

	// Stop service workers before wiping storage they might recreate.
	if ("serviceWorker" in navigator) {
		await clear("service workers", async () => {
			for (const reg of await navigator.serviceWorker.getRegistrations()) {
				await reg.unregister()
			}
		})
	}
	await clear("localStorage", () => localStorage.clear())
	await clear("sessionStorage", () => sessionStorage.clear())
	if ("caches" in globalThis) {
		await clear("Cache Storage", async () => {
			for (const name of await caches.keys()) await caches.delete(name)
		})
	}
	if ("indexedDB" in globalThis && typeof indexedDB.databases === "function") {
		await clear("IndexedDB", async () => {
			for (const db of await indexedDB.databases()) {
				if (!db.name) continue
				await new Promise<void>((resolve, reject) => {
					const req = indexedDB.deleteDatabase(db.name!)
					const timer = setTimeout(
						() => reject(new Error("Deletion timed out. Close other tabs for this origin.")),
						5000,
					)
					req.onsuccess = () => {
						clearTimeout(timer)
						resolve()
					}
					req.onerror = () => {
						clearTimeout(timer)
						reject(req.error)
					}
					req.onblocked = () => {
						clearTimeout(timer)
						reject(new Error("Open connection blocked deletion. Close other tabs for this origin."))
					}
				})
			}
		})
	}

	return { cleared, failed }
}

const NOTIF_ICON =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII="

export async function resetActiveOrigin(senderTab: chrome.tabs.Tab | undefined): Promise<string> {
	const tab = senderTab ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0]
	if (!tab?.id) throw new Error("No active tab.")

	const url = new URL(tab.url || "about:blank")
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw new Error("Open an HTTP or HTTPS page first.")
	}

	if (activeResets.has(url.origin)) {
		throw new Error("A reset for this origin is already running.")
	}
	activeResets.add(url.origin)

	try {
		const domainMatches = (domain: string) => url.hostname === domain || url.hostname.endsWith(`.${domain}`)
		const allCookies = await chrome.cookies.getAll({ partitionKey: {} })
		const matchingCookies = allCookies.filter((cookie) => {
			const domain = cookie.domain.replace(/^\./, "")
			if (cookie.hostOnly ? url.hostname !== domain : !domainMatches(domain)) return false
			if (!cookie.partitionKey?.topLevelSite) return true
			try {
				const part = new URL(cookie.partitionKey.topLevelSite)
				return (
					part.protocol === url.protocol &&
					domainMatches(part.hostname) &&
					!cookie.partitionKey.hasCrossSiteAncestor
				)
			} catch {
				return false
			}
		})

		const execRes = await chrome.scripting.executeScript({
			target: { tabId: tab.id },
			func: resetPageStorageInTab,
			args: [url.origin],
		})
		const result: PageResetResult = execRes[0]?.result ?? { cleared: [], failed: ["page storage script returned empty"] }

		let removed = 0
		let shared = false
		for (const cookie of matchingCookies) {
			try {
				const host = cookie.domain.replace(/^\./, "")
				const cookieUrl = new URL(url.origin)
				cookieUrl.protocol = cookie.secure ? "https:" : url.protocol
				cookieUrl.hostname = host
				cookieUrl.pathname = cookie.path
				await chrome.cookies.remove({
					url: cookieUrl.href,
					name: cookie.name,
					storeId: cookie.storeId,
					partitionKey: cookie.partitionKey,
				})
				removed++
				shared ||= !cookie.hostOnly
			} catch (error) {
				result.failed.push(`cookie ${cookie.name}: ${String(error)}`)
			}
		}
		result.cleared.push(`${removed} cookies`)

		const title = result.failed.length ? "Site reset incomplete" : "Site storage cleared"
		let message = `${url.origin}: ${result.cleared.join(", ")}.`
		if (result.failed.length) message += `\nIncomplete: ${result.failed.join(". ")}`
		if (shared) message += "\nDomain cookies may sign out related subdomains."

		void chrome.notifications
			.create(`suppliant-reset-${Date.now()}`, {
				type: "basic",
				iconUrl: NOTIF_ICON,
				title,
				message,
			})
			.catch(() => {})

		return `${url.hostname}: cleared ${result.cleared.join(", ")}`
	} finally {
		activeResets.delete(url.origin)
	}
}
