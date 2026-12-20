// Minimal, dependency-free MV3 Chrome API typings for Suppliant.
declare namespace chrome {
	namespace runtime {
		interface MessageSender {
			tab?: tabs.Tab
			frameId?: number
			id?: string
			url?: string
		}
		interface Port {
			name: string
			postMessage(message: unknown): void
			disconnect(): void
			onMessage: { addListener(cb: (message: unknown) => void): void }
			onDisconnect: { addListener(cb: () => void): void }
		}
		const lastError: { message?: string } | undefined
		function getURL(path: string): string
		function sendMessage<T = unknown>(message: unknown): Promise<T>
		function connect(connectInfo?: { name?: string }): Port
		const onConnect: {
			addListener(cb: (port: Port) => void): void
		}
		const onInstalled: {
			addListener(cb: (details: { reason: string }) => void): void
		}
		const onStartup: {
			addListener(cb: () => void): void
		}
		const onMessage: {
			addListener(
				cb: (
					message: unknown,
					sender: MessageSender,
					sendResponse: (response?: unknown) => void,
				) => boolean | void,
			): void
			removeListener(
				cb: (
					message: unknown,
					sender: MessageSender,
					sendResponse: (response?: unknown) => void,
				) => boolean | void,
			): void
		}
		function reload(): void
		function getManifest(): { version: string; name: string }
	}

	namespace tabs {
		interface Tab {
			id?: number
			index: number
			windowId: number
			active: boolean
			pinned: boolean
			discarded?: boolean
			audible?: boolean
			mutedInfo?: { muted?: boolean }
			status?: string
			url?: string
			pendingUrl?: string
			title?: string
			favIconUrl?: string
			openerTabId?: number
			lastAccessed?: number
		}
		function query(queryInfo: {
			active?: boolean
			currentWindow?: boolean
			windowId?: number
			url?: string | string[]
		}): Promise<Tab[]>
		function get(tabId: number): Promise<Tab>
		function create(props: {
			url?: string
			windowId?: number
			index?: number
			active?: boolean
			openerTabId?: number
		}): Promise<Tab>
		function update(
			tabId: number,
			props: { url?: string; active?: boolean; pinned?: boolean; muted?: boolean },
		): Promise<Tab>
		function remove(tabIds: number | number[]): Promise<void>
		function reload(tabId: number, props?: { bypassCache?: boolean }): Promise<void>
		function duplicate(tabId: number): Promise<Tab | undefined>
		function goBack(tabId: number): Promise<void>
		function goForward(tabId: number): Promise<void>
		function sendMessage<T = unknown>(
			tabId: number,
			message: unknown,
			options?: { frameId?: number },
		): Promise<T>
		const onActivated: {
			addListener(cb: (info: { tabId: number; windowId: number }) => void): void
		}
		const onCreated: {
			addListener(cb: (tab: Tab) => void): void
		}
		const onMoved: {
			addListener(cb: (tabId: number, info: { windowId: number; fromIndex: number; toIndex: number }) => void): void
		}
		const onAttached: {
			addListener(cb: (tabId: number, info: { newWindowId: number; newPosition: number }) => void): void
		}
		const onDetached: {
			addListener(cb: (tabId: number, info: { oldWindowId: number; oldPosition: number }) => void): void
		}
		const onRemoved: {
			addListener(cb: (tabId: number, info: { windowId: number; isWindowClosing: boolean }) => void): void
		}
		const onUpdated: {
			addListener(
				cb: (
					tabId: number,
					changeInfo: { url?: string; title?: string; status?: string; discarded?: boolean },
					tab: Tab,
				) => void,
			): void
		}
	}

	namespace windows {
		function update(windowId: number, info: { focused?: boolean }): Promise<unknown>
		function getCurrent(): Promise<{ id?: number }>
	}

	namespace cookies {
		interface PartitionKey {
			topLevelSite?: string
			hasCrossSiteAncestor?: boolean
		}
		interface Cookie {
			name: string
			value: string
			domain: string
			hostOnly: boolean
			path: string
			secure: boolean
			httpOnly: boolean
			sameSite: string
			session: boolean
			expirationDate?: number
			storeId: string
			partitionKey?: PartitionKey
		}
		function getAll(details: {
			domain?: string
			storeId?: string
			partitionKey?: PartitionKey
		}): Promise<Cookie[]>
		function remove(details: {
			url: string
			name: string
			storeId?: string
			partitionKey?: PartitionKey
		}): Promise<unknown>
	}

	namespace scripting {
		function executeScript<Args extends unknown[], Result>(injection: {
			target: { tabId: number; allFrames?: boolean; frameIds?: number[] }
			func: (...args: Args) => Result
			args?: Args
		}): Promise<Array<{ frameId: number; result?: Awaited<Result> }>>
		function executeScript(injection: {
			target: { tabId: number; allFrames?: boolean; frameIds?: number[] }
			files: string[]
			world?: "ISOLATED" | "MAIN"
		}): Promise<Array<{ frameId: number; result?: unknown }>>
	}

	namespace history {
		interface HistoryItem {
			id: string
			url?: string
			title?: string
			lastVisitTime?: number
			visitCount?: number
		}
		function search(query: {
			text: string
			startTime?: number
			maxResults?: number
		}): Promise<HistoryItem[]>
	}

	namespace bookmarks {
		interface BookmarkTreeNode {
			id: string
			title: string
			url?: string
			children?: BookmarkTreeNode[]
		}
		function getTree(): Promise<BookmarkTreeNode[]>
	}

	namespace sessions {
		function restore(sessionId?: string): Promise<unknown>
	}

	namespace storage {
		interface StorageArea {
			get<T = Record<string, unknown>>(keys?: string | string[] | null): Promise<T>
			set(items: Record<string, unknown>): Promise<void>
			remove(keys: string | string[]): Promise<void>
		}
		interface StorageChange {
			oldValue?: unknown
			newValue?: unknown
		}
		type ChangeListener = (changes: Record<string, StorageChange>, areaName: string) => void
		const session: StorageArea & {
			setAccessLevel(options: { accessLevel: "TRUSTED_CONTEXTS" | "TRUSTED_AND_UNTRUSTED_CONTEXTS" }): Promise<void>
		}
		const local: StorageArea
		const onChanged: {
			addListener(cb: ChangeListener): void
			removeListener(cb: ChangeListener): void
		}
	}

	namespace notifications {
		function create(
			notificationId: string,
			options: {
				type: "basic"
				iconUrl: string
				title: string
				message: string
			},
		): Promise<string>
	}

	namespace commands {
		const onCommand: {
			addListener(cb: (command: string, tab?: tabs.Tab) => void): void
		}
	}
}
