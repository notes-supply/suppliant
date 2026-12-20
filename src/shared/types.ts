export type Mode = "normal" | "insert" | "hint" | "palette" | "ignore"

export type PaletteMode = "tabs" | "omni" | "omni-newtab" | "commands"

export type HintAction = "open" | "newtab" | "cursor" | "yank"

export interface SuppliantTheme {
	mode: "dark" | "light"
	background: string
	dark_background: string
	darker_background: string
	lighter_background: string
	foreground: string
	bright_foreground: string
	dark_foreground: string
	accent: string
	selection: string
	muted: string
	red: string
	green: string
	yellow: string
	blue: string
	magenta: string
	cyan: string
}

export interface GoogleAccountConfig {
	key: string
	label: string
	email: string
	colorKey: keyof SuppliantTheme
}

export interface GoogleAppConfig {
	key: string
	name: string
	url: string
	origin: string
}

export type TabRef = number | string

export interface PaletteItem {
	id: string
	kind: "tab" | "bookmark" | "history" | "command" | "search" | "google"
	title: string
	subtitle: string
	url?: string
	tabId?: TabRef
	windowId?: number
	active?: boolean
	pinned?: boolean
	audible?: boolean
	googleAccount?: {
		key: string
		label: string
		colorKey: keyof SuppliantTheme
	}
	commandId?: string
	scoreBoost?: number
}

export type ActionId =
	| "scroll.down"
	| "scroll.up"
	| "scroll.left"
	| "scroll.right"
	| "scroll.halfDown"
	| "scroll.halfUp"
	| "scroll.top"
	| "scroll.bottom"
	| "nav.back"
	| "nav.forward"
	| "nav.reload"
	| "nav.reloadHard"
	| "tab.close"
	| "tab.restore"
	| "tab.next"
	| "tab.prev"
	| "tab.first"
	| "tab.last"
	| "tab.alternate"
	| "tab.new"
	| "tab.duplicate"
	| "tab.pin"
	| "tab.mute"
	| "hint.open"
	| "hint.openNewTab"
	| "hint.cursor"
	| "hint.yank"
	| "yank.url"
	| "palette.tabs"
	| "palette.omni"
	| "palette.omniNewTab"
	| "palette.commands"
	| "mode.insert"
	| "mode.ignore"
	| "site.reset"
	| "google.switchAccount"
	| `google.open:${string}:${string}`
	| `google.new:${string}:${string}`

export type BgRequest =
	| { type: "tab.close"; tabId?: TabRef }
	| { type: "tab.restore" }
	| { type: "tab.step"; delta: number }
	| { type: "tab.heldStep"; delta: number }
	| { type: "tab.edge"; edge: "first" | "last" }
	| { type: "tab.alternate" }
	| { type: "tab.open"; url: string; newTab: boolean; active?: boolean }
	| { type: "tab.activate"; tabId: TabRef; windowId?: number }
	| { type: "tab.duplicate" }
	| { type: "tab.pin" }
	| { type: "tab.mute" }
	| { type: "nav.back"; count?: number }
	| { type: "nav.forward"; count?: number }
	| { type: "nav.reload"; bypassCache: boolean }
	| { type: "site.reset" }
	| { type: "google.open"; accountKey: string; appKey: string; forceNew?: boolean }
	| { type: "google.switchAccount" }
	| { type: "google.reportAccount"; accountKey: string | null }
	| { type: "palette.query"; mode: PaletteMode }
	| { type: "palette.omni"; query: string; suggest: boolean; complete: boolean }
	| { type: "command.run"; commandId: string }
	| { type: "mode.toggleIgnore"; enabled?: boolean }
	| { type: "mode.getIgnore" }
	| { type: "hints.start"; action: HintAction }
	| { type: "frames.inject" }
	| { type: "hints.frameReady"; sessionId: number; count: number }
	| { type: "hints.key"; sessionId: number; key: string }
	| { type: "hints.stop"; sessionId: number }
	| { type: "share.link"; url: string }
	| { type: "extension.reload" }

export interface BgResponse {
	ok: boolean
	toast?: string
	items?: PaletteItem[]
	complete?: string
	ignored?: boolean
	handled?: boolean
	url?: string
	error?: string
}

export type TabPushMessage =
	| { type: "mode.ignoreChanged"; enabled: boolean }
	| { type: "palette.move"; delta: number }
	| { type: "palette.open"; mode: PaletteMode }
	| { type: "hints.prepare"; sessionId: number; action: HintAction }
	| { type: "hints.render"; sessionId: number; labels: string[] }
	| { type: "hints.filter"; sessionId: number; typed: string }
	| { type: "hints.stop"; sessionId: number }
