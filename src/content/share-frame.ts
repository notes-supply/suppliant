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
const scope = window as unknown as Record<string, AbortController | undefined>
if (window !== window.top) {
	scope[SHARE_FRAME_KEY]?.abort()
	const bridge = new AbortController()
	scope[SHARE_FRAME_KEY] = bridge
	initShareBridge(bridge.signal, sendBg, () => {})
}
