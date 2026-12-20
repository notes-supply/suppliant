import type { BgRequest, BgResponse } from "../shared/types"
import { initShareBridge } from "./share-bridge"

async function sendBg(req: BgRequest): Promise<BgResponse> {
	try {
		return (await chrome.runtime.sendMessage<BgResponse>(req)) ?? { ok: false }
	} catch (err) {
		return { ok: false, error: String(err) }
	}
}

const SHARE_FRAME_KEY = "__suppliant_share_frame__"
const SHARE_TAKEOVER_EVENT = "suppliant:share-takeover"
const scope = window as unknown as Record<string, AbortController | undefined>
if (window !== window.top) {
	scope[SHARE_FRAME_KEY]?.abort()
	document.dispatchEvent(new Event(SHARE_TAKEOVER_EVENT))
	const bridge = new AbortController()
	scope[SHARE_FRAME_KEY] = bridge
	document.addEventListener(SHARE_TAKEOVER_EVENT, () => bridge.abort(), { signal: bridge.signal })
	initShareBridge(bridge.signal, sendBg, () => {})
}
