import { config } from "../config"
import { BUILTIN_COMMANDS, keysForAction } from "../shared/actions"
import type { PaletteItem, PaletteMode } from "../shared/types"
import { getGoogleAccountForTab } from "./google"

export interface CommandDescriptor {
	id: string
	title: string
	subtitle: string
}

export function getBuiltinCommands(): CommandDescriptor[] {
	const cmds: CommandDescriptor[] = BUILTIN_COMMANDS.map((cmd) => {
		const keys = cmd.action ? keysForAction(config, cmd.action) : []
		const hint = cmd.shortcutHint ?? (keys.length > 0 ? keys.join(" / ") : "")
		return {
			id: cmd.id,
			title: cmd.title,
			subtitle: hint ? `${hint} · ${cmd.description}` : cmd.description,
		}
	})

	for (const acct of config.googleAccounts) {
		for (const app of config.googleApps) {
			cmds.push({
				id: `google.open:${acct.key}:${app.key}`,
				title: `${app.name} (${acct.label})`,
				subtitle: `<leader>${acct.key}${app.key} · Jump or cycle ${acct.email}`,
			})
		}
	}

	return cmds
}

function flattenBookmarks(nodes: chrome.bookmarks.BookmarkTreeNode[], out: PaletteItem[], limit: number): void {
	for (const node of nodes) {
		if (out.length >= limit) return
		if (node.url) {
			out.push({
				id: `bm:${node.id}`,
				kind: "bookmark",
				title: node.title || node.url,
				subtitle: node.url,
				url: node.url,
				scoreBoost: 20,
			})
		}
		if (node.children) flattenBookmarks(node.children, out, limit)
	}
}

export async function queryPaletteItems(mode: PaletteMode, mruTabIds: number[]): Promise<PaletteItem[]> {
	if (mode === "commands") {
		return getBuiltinCommands().map((cmd) => ({
			id: `cmd:${cmd.id}`,
			kind: "command",
			title: cmd.title,
			subtitle: cmd.subtitle,
			commandId: cmd.id,
		}))
	}

	const mruRank = new Map<number, number>()
	for (let i = 0; i < mruTabIds.length; i++) {
		mruRank.set(mruTabIds[i]!, mruTabIds.length - i)
	}

	const tabs = await chrome.tabs.query({})
	const tabItems: Array<{ item: PaletteItem; rank: number; active: boolean }> = await Promise.all(
		tabs.map(async (tab) => {
			const googleAcct = await getGoogleAccountForTab(tab, false)
			const url = tab.url || tab.pendingUrl || ""
			const rank = tab.id !== undefined ? (mruRank.get(tab.id) ?? 0) : 0
			return {
				active: tab.active,
				rank,
				item: {
					id: `tab:${tab.id}`,
					kind: "tab",
					title: tab.title || url || "Untitled",
					subtitle: url,
					url,
					tabId: tab.id,
					windowId: tab.windowId,
					active: tab.active,
					pinned: tab.pinned,
					audible: tab.audible,
					googleAccount: googleAcct
						? { key: googleAcct.key, label: googleAcct.label, colorKey: googleAcct.colorKey }
						: undefined,
					scoreBoost: 45 + Math.min(30, rank),
				},
			}
		}),
	)

	tabItems.sort((a, b) => {
		if (a.active !== b.active) return a.active ? 1 : -1
		return b.rank - a.rank
	})

	if (mode === "tabs") {
		return tabItems.map((t) => t.item)
	}

	const items: PaletteItem[] = tabItems.map((t) => t.item)
	const seenUrls = new Set(items.map((i) => i.url).filter(Boolean))

	try {
		const tree = await chrome.bookmarks.getTree()
		const bookmarks: PaletteItem[] = []
		flattenBookmarks(tree, bookmarks, 200)
		for (const bm of bookmarks) {
			if (bm.url && !seenUrls.has(bm.url)) {
				seenUrls.add(bm.url)
				items.push(bm)
			}
		}
	} catch {
		// ignore bookmark read errors
	}

	try {
		const history = await chrome.history.search({ text: "", maxResults: 150, startTime: 0 })
		for (const h of history) {
			if (!h.url || seenUrls.has(h.url)) continue
			seenUrls.add(h.url)
			items.push({
				id: `hist:${h.id}`,
				kind: "history",
				title: h.title || h.url,
				subtitle: h.url,
				url: h.url,
				scoreBoost: Math.min(18, Math.log2((h.visitCount ?? 1) + 1) * 4),
			})
		}
	} catch {
		// ignore history read errors
	}

	return items
}
