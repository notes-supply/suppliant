import type { BgRequest, BgResponse } from "../shared/types"
import { initShareBridge } from "./share-bridge"

async function sendBg(req: BgRequest): Promise<BgResponse> {
	try {
		return (await chrome.runtime.sendMessage<BgResponse>(req)) ?? { ok: false }
	} catch (err) {
		return { ok: false, error: String(err) }
	}
}

if (window !== window.top) initShareBridge(new AbortController().signal, sendBg, () => {})
