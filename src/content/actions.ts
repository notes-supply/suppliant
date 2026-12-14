import { config } from "../config"
import type { ActionId, BgRequest, BgResponse, HintAction, PaletteMode } from "../shared/types"
import { cleanHrefForYank } from "../shared/url"
import { scrollHalfPage, scrollPage, scrollToEdge } from "./dom"

export interface ActionContext {
	count: number
	sendBg: (req: BgRequest) => Promise<BgResponse>
	copyText: (text: string) => Promise<void>
	openPalette: (mode: PaletteMode) => void
	triggerHints: (action: HintAction) => void
	enterManualInsert: () => void
	enterIgnore: () => void
}

type StaticActionId = Exclude<ActionId, `google.open:${string}:${string}` | `google.new:${string}:${string}`>
type ActionHandler = (ctx: ActionContext) => void

const ACTION_HANDLERS: Record<StaticActionId, ActionHandler> = {
	"scroll.down": ({ count }) => scrollPage(0, config.scrollStepPx * count, config.smoothScroll),
	"scroll.up": ({ count }) => scrollPage(0, -config.scrollStepPx * count, config.smoothScroll),
	"scroll.left": ({ count }) => scrollPage(-config.scrollStepPx * count, 0, config.smoothScroll),
	"scroll.right": ({ count }) => scrollPage(config.scrollStepPx * count, 0, config.smoothScroll),
	"scroll.halfDown": ({ count }) => scrollHalfPage(1, config.halfPageRatio * count, config.smoothScroll),
	"scroll.halfUp": ({ count }) => scrollHalfPage(-1, config.halfPageRatio * count, config.smoothScroll),
	"scroll.top": () => scrollToEdge("top"),
	"scroll.bottom": () => scrollToEdge("bottom"),

	"nav.back": ({ count, sendBg }) => void sendBg({ type: "nav.back", count }),
	"nav.forward": ({ count, sendBg }) => void sendBg({ type: "nav.forward", count }),
	"nav.reload": ({ sendBg }) => void sendBg({ type: "nav.reload", bypassCache: false }),
	"nav.reloadHard": ({ sendBg }) => void sendBg({ type: "nav.reload", bypassCache: true }),

	"tab.close": ({ sendBg }) => void sendBg({ type: "tab.close" }),
	"tab.restore": ({ sendBg }) => void sendBg({ type: "tab.restore" }),
	"tab.next": ({ count, sendBg }) => void sendBg({ type: "tab.step", delta: count }),
	"tab.prev": ({ count, sendBg }) => void sendBg({ type: "tab.step", delta: -count }),
	"tab.first": ({ sendBg }) => void sendBg({ type: "tab.edge", edge: "first" }),
	"tab.last": ({ sendBg }) => void sendBg({ type: "tab.edge", edge: "last" }),
	"tab.alternate": ({ sendBg }) => void sendBg({ type: "tab.alternate" }),
	"tab.new": ({ sendBg }) =>
		void sendBg({ type: "tab.open", url: chrome.runtime.getURL("newtab.html"), newTab: true, active: true }),
	"tab.duplicate": ({ sendBg }) => void sendBg({ type: "tab.duplicate" }),
	"tab.pin": ({ sendBg }) => void sendBg({ type: "tab.pin" }),
	"tab.mute": ({ sendBg }) => void sendBg({ type: "tab.mute" }),

	"hint.open": ({ triggerHints }) => triggerHints("open"),
	"hint.openNewTab": ({ triggerHints }) => triggerHints("newtab"),
	"hint.cursor": ({ triggerHints }) => triggerHints("cursor"),
	"hint.yank": ({ triggerHints }) => triggerHints("yank"),

	"yank.url": ({ copyText }) => void copyText(cleanHrefForYank(location.href)),

	"palette.tabs": ({ openPalette }) => openPalette("tabs"),
	"palette.omni": ({ openPalette }) => openPalette("omni"),
	"palette.omniNewTab": ({ openPalette }) => openPalette("omni-newtab"),
	"palette.commands": ({ openPalette }) => openPalette("commands"),

	"mode.insert": ({ enterManualInsert }) => enterManualInsert(),
	"mode.ignore": ({ enterIgnore }) => enterIgnore(),

	"site.reset": ({ sendBg }) => void sendBg({ type: "site.reset" }),
	"google.switchAccount": ({ sendBg }) => void sendBg({ type: "google.switchAccount" }),
}

export function dispatchContentAction(action: ActionId, ctx: ActionContext): void {
	if (action.startsWith("google.open:") || action.startsWith("google.new:")) {
		const [kind, accountKey, appKey] = action.split(":")
		if (accountKey && appKey) {
			void ctx.sendBg({
				type: "google.open",
				accountKey,
				appKey,
				forceNew: kind === "google.new",
			})
		}
		return
	}
	const handler = ACTION_HANDLERS[action as StaticActionId]
	handler?.(ctx)
}
