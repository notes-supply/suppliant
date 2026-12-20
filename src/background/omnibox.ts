import { config } from "../config"
import { ARDIA_TOPICS } from "../shared/ardia"
import { type OmniPage, type OmniResult, pageKey, rankOmni } from "../shared/omnibox"
import type { TabRef } from "../shared/types"
import { resolveOmniInput } from "../shared/url"
import { ardiaTabs, bridge } from "./ardia"

const HISTORY_LIMIT = 20_000
const HISTORY_TTL_MS = 60_000
const TABS_TTL_MS = 5_000
const SUGGESTION_CACHE = 100

interface Link {
	url: string
	title: string
}

interface TabLink extends Link {
	tabId: TabRef
	windowId?: number
}

let library: { at: number; pages: Map<string, OmniPage> } | null = null
let openTabs: { at: number; tabs: TabLink[] } | null = null
const suggestionCache = new Map<string, string[]>()

function flattenBookmarks(nodes: chrome.bookmarks.BookmarkTreeNode[], out: Link[]): Link[] {
	for (const node of nodes) {
		if (node.url) out.push({ url: node.url, title: node.title })
		if (node.children) flattenBookmarks(node.children, out)
	}
	return out
}

async function bookmarks(): Promise<Link[]> {
	if (bridge) return bridge.request<Link[]>(ARDIA_TOPICS.bookmarks).catch(() => [])
	return flattenBookmarks(await chrome.bookmarks.getTree(), [])
}

async function loadLibrary(): Promise<Map<string, OmniPage>> {
	if (library && Date.now() - library.at < HISTORY_TTL_MS) return library.pages
	const [history, marks] = await Promise.all([
		chrome.history.search({ text: "", startTime: 0, maxResults: HISTORY_LIMIT }),
		bookmarks(),
	])
	const pages = new Map<string, OmniPage>()
	const page = (url: string, title: string) => {
		const key = pageKey(url)
		let found = pages.get(key)
		if (!found) {
			found = { url, title, visits: 0, lastVisit: 0, bookmarked: false }
			pages.set(key, found)
		} else if (!found.title && title) {
			found.title = title
		}
		return found
	}
	for (const item of history) {
		if (!item.url) continue
		const found = page(item.url, item.title ?? "")
		found.visits += item.visitCount ?? 0
		found.lastVisit = Math.max(found.lastVisit, item.lastVisitTime ?? 0)
	}
	for (const mark of marks) page(mark.url, mark.title).bookmarked = true
	library = { at: Date.now(), pages }
	return pages
}

export function forgetOpenTabs(): void {
	openTabs = null
}

async function loadTabs(): Promise<TabLink[]> {
	if (openTabs && Date.now() - openTabs.at < TABS_TTL_MS) return openTabs.tabs
	const tabs: TabLink[] = bridge
		? (await ardiaTabs()).map((tab) => ({ url: tab.url, title: tab.title, tabId: tab.id }))
		: (await chrome.tabs.query({}))
				.filter((tab) => tab.url && tab.id !== undefined)
				.map((tab) => ({ url: tab.url!, title: tab.title ?? "", tabId: tab.id!, windowId: tab.windowId }))
	openTabs = { at: Date.now(), tabs }
	return tabs
}

async function suggestions(query: string): Promise<string[]> {
	const engine = config.searchEngines[config.defaultSearchEngine]
	if (!config.searchSuggestions || !engine?.suggest || !query.trim()) return []
	const key = `${engine.suggest}\n${query}`
	const cached = suggestionCache.get(key)
	if (cached) return cached
	try {
		const res = await fetch(engine.suggest.replace("%s", encodeURIComponent(query)), {
			credentials: "omit",
			signal: AbortSignal.timeout(1500),
		})
		const data: unknown = await res.json()
		const list = Array.isArray(data) && Array.isArray(data[1]) ? data[1].filter((s): s is string => typeof s === "string") : []
		if (suggestionCache.size >= SUGGESTION_CACHE) suggestionCache.delete(suggestionCache.keys().next().value!)
		suggestionCache.set(key, list.slice(0, 4))
		return list.slice(0, 4)
	} catch {
		return []
	}
}

export async function omniSearch(query: string, withSuggestions: boolean, currentUrl?: string): Promise<OmniResult> {
	const [library, tabs, suggested] = await Promise.all([
		loadLibrary(),
		loadTabs(),
		withSuggestions ? suggestions(query.trim()) : Promise.resolve([]),
	])
	const pages = new Map(library)
	for (const tab of tabs) {
		const key = pageKey(tab.url)
		const known = pages.get(key)
		pages.set(key, { ...(known ?? { url: tab.url, title: tab.title, visits: 0, lastVisit: 0, bookmarked: false }), tabId: tab.tabId, windowId: tab.windowId })
	}
	if (currentUrl) {
		const key = pageKey(currentUrl)
		const current = pages.get(key)
		if (current) pages.set(key, { ...current, current: true })
	}
	const engine = config.searchEngines[config.defaultSearchEngine]
	const searchUrl = (text: string) => (engine?.url ?? "https://www.google.com/search?q=%s").replace("%s", encodeURIComponent(text))
	const resolved = resolveOmniInput(query)
	return rankOmni(query, [...pages.values()], {
		now: Date.now(),
		searchUrl,
		searchLabel: engine?.name ?? "Web",
		directUrl: resolved === searchUrl(query.trim()) ? undefined : resolved,
		suggestions: suggested,
	})
}
