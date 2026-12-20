import type { PaletteItem, TabRef } from "./types"

export interface OmniPage {
	url: string
	title: string
	visits: number
	lastVisit: number
	bookmarked: boolean
	bookmarkTitle?: string
	tabId?: TabRef
	windowId?: number
	current?: boolean
}

export interface OmniResult {
	items: PaletteItem[]
	complete?: string
}

export interface OmniOptions {
	now: number
	limit?: number
	searchUrl: (query: string) => string
	searchLabel: string
	directUrl?: string
	suggestions?: string[]
	complete?: boolean
}

export interface HistoryLink {
	url?: string
	title?: string
	visitCount?: number
	lastVisitTime?: number
}

export function buildLibrary(history: HistoryLink[], bookmarks: Array<{ url: string; title: string }>): Map<string, OmniPage> {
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
	for (const mark of bookmarks) {
		const found = page(mark.url, mark.title)
		found.bookmarked = true
		if (mark.title && mark.title !== found.title) found.bookmarkTitle = mark.title
	}
	return pages
}

const STRONG_MATCH = 40
const DAY_MS = 86_400_000

export function displayUrl(url: string): string {
	return url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/^www\./i, "")
}

export function pageKey(url: string): string {
	const page = url.replace(/#[^/]*$/, "").replace(/\/$/, "")
	const origin = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i.exec(page)?.[0] ?? ""
	return origin.toLowerCase() + page.slice(origin.length)
}

function startsAtSegment(text: string, word: string): boolean {
	for (let i = text.indexOf(word, 1); i !== -1; i = text.indexOf(word, i + 1)) {
		const before = text[i - 1]
		if (before === "." || before === "/") return true
	}
	return false
}

function startsTitleWord(title: string, word: string): boolean {
	return title.split(/[^\p{L}\p{N}]+/u).some((part) => part.startsWith(word))
}

export function scoreWord(word: string, url: string, title: string): number {
	let score = 0
	if (url.startsWith(word)) score = 100
	else if (startsAtSegment(url, word)) score = 60
	else if (word.length >= 2 && url.includes(word)) score = 30
	if (title.startsWith(word)) score += 40
	else if (word.length >= 2 && title.includes(word)) score += 20
	else if (word.length === 1 && startsTitleWord(title, word)) score += 20
	return score
}

function wholeWord(text: string, word: string): boolean {
	return text.split(/[^\p{L}\p{N}]+/u).includes(word)
}

export function scoreWords(input: string, url: string, title: string): number {
	const phrase = scoreWord(input, url, title)
	if (phrase > 0 || !/\s/.test(input)) return phrase
	let total = 0
	for (const token of input.split(/\s+/).filter(Boolean)) {
		if (wholeWord(title, token)) total += 15
		else if (wholeWord(url, token)) total += 10
		else if (token.length >= 3 && (title.includes(token) || url.includes(token))) total += 5
		else return 0
	}
	return total
}

export function pageScore(match: number, page: OmniPage, now: number): number {
	const recency = page.visits > 0 ? Math.min(Math.max(0, (now - page.lastVisit) / DAY_MS), 30) : 10
	return (
		match +
		8 * Math.log2(1 + page.visits) -
		recency +
		(page.bookmarked ? 20 : 0) +
		(page.tabId !== undefined ? 6 : 0) -
		(page.current ? 80 : 0)
	)
}

interface Scored {
	page: OmniPage
	match: number
	score: number
}

function byRank(a: Scored, b: Scored): number {
	return b.score - a.score || b.page.lastVisit - a.page.lastVisit || Number(b.page.bookmarked) - Number(a.page.bookmarked)
}

function hostOf(url: string): string {
	return displayUrl(url).split(/[/?#]/)[0]!.toLowerCase()
}

export function inlineCompletion(input: string, scored: Scored[]): { text: string; page: Scored } | null {
	if (!input || /\s/.test(input)) return null
	const lower = input.toLowerCase()
	const slash = input.indexOf("/")
	const hasSlash = slash !== -1
	let best: Scored | null = null
	for (const candidate of scored) {
		if (candidate.page.visits === 0) continue
		const host = hostOf(candidate.page.url)
		const fits = hasSlash
			? host === lower.slice(0, slash) && displayUrl(candidate.page.url).slice(host.length).startsWith(input.slice(slash))
			: host.startsWith(lower)
		if (fits && (!best || byRank(candidate, best) < 0)) best = candidate
	}
	if (!best) return null
	const url = displayUrl(best.page.url)
	if (!hasSlash) return { text: hostOf(best.page.url), page: best }
	const next = url.indexOf("/", input.length)
	return { text: next === -1 ? url : url.slice(0, next + 1), page: best }
}

function completedAddress(url: string, text: string): string {
	const parsed = URL.canParse(url) ? new URL(url) : null
	if (!parsed) return `https://${text}`
	const www = parsed.host.toLowerCase().startsWith("www.") ? "www." : ""
	return `${parsed.protocol}//${www}${text}${text.includes("/") ? "" : "/"}`
}

function pageItem(page: OmniPage): PaletteItem {
	const open = page.tabId !== undefined
	return {
		id: `omni:${pageKey(page.url)}`,
		kind: open ? "tab" : page.bookmarked ? "bookmark" : "history",
		title: page.bookmarkTitle || page.title || displayUrl(page.url),
		subtitle: page.url,
		url: page.url,
		tabId: page.tabId,
		windowId: page.windowId,
	}
}

function searchItem(query: string, options: OmniOptions, id = "omni:search"): PaletteItem {
	return {
		id,
		kind: "search",
		title: query,
		subtitle: `${options.searchLabel} search`,
		url: options.searchUrl(query),
	}
}

export function rankOmni(input: string, pages: OmniPage[], options: OmniOptions): OmniResult {
	const query = input.trim().toLowerCase()
	const limit = options.limit ?? 8
	if (!query) return { items: [] }

	const scored: Scored[] = []
	for (const page of pages) {
		const url = displayUrl(page.url).toLowerCase()
		const match = Math.max(scoreWords(query, url, page.title.toLowerCase()), page.bookmarkTitle ? scoreWords(query, url, page.bookmarkTitle.toLowerCase()) : 0)
		if (match > 0) scored.push({ page, match, score: pageScore(match, page, options.now) })
	}
	scored.sort(byRank)

	const items: PaletteItem[] = []
	const used = new Set<string>()
	const push = (item: PaletteItem) => {
		if (items.length >= limit || used.has(item.id)) return
		used.add(item.id)
		items.push(item)
	}

	const direct: PaletteItem | null = options.directUrl
		? { id: `omni:${pageKey(options.directUrl)}`, kind: "search", title: input.trim(), subtitle: "Go to address", url: options.directUrl }
		: null
	const completion = options.complete === false || input.endsWith(" ") ? null : inlineCompletion(input.trim(), scored)
	if (completion) {
		const completedUrl = completedAddress(completion.page.page.url, completion.text)
		const openTab = pages.find((page) => page.tabId !== undefined && pageKey(page.url) === pageKey(completedUrl))
		push(
			openTab
				? pageItem(openTab)
				: {
						id: `omni:${pageKey(completedUrl)}`,
						kind: "history",
						title: completion.text,
						subtitle: completedUrl,
						url: completedUrl,
					},
		)
	} else if (!direct && scored[0] && scored[0].match >= STRONG_MATCH) {
		push(pageItem(scored[0].page))
	}
	if (direct) push(direct)
	push(searchItem(input.trim(), options))

	const pagesOnly = scored.filter((s) => s.page.tabId === undefined)
	const tabsOnly = scored.filter((s) => s.page.tabId !== undefined)
	const topPages = pagesOnly.slice(0, 3)
	for (const s of topPages) push(pageItem(s.page))
	const tabFloor = topPages[2]?.match ?? 0
	for (const s of tabsOnly.filter((t) => t.match >= tabFloor).slice(0, 2)) push(pageItem(s.page))
	for (const [i, suggestion] of (options.suggestions ?? []).slice(0, 4).entries()) {
		if (suggestion.toLowerCase() !== query) push(searchItem(suggestion, options, `omni:suggest:${i}:${suggestion}`))
	}
	for (const s of scored) push(pageItem(s.page))

	return { items, complete: completion?.text }
}
