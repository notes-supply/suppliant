import { SHARE_REQUEST_EVENT, SHARE_RESPONSE_EVENT, shareSite } from "../shared/share-sites"
import type { BgRequest, BgResponse } from "../shared/types"

function parseRequest(detail: unknown): { id: number; url: string } | null {
	if (typeof detail !== "string") return null
	try {
		const { id, url } = JSON.parse(detail) as { id: unknown; url: unknown }
		return typeof id === "number" && typeof url === "string" ? { id, url } : null
	} catch {
		return null
	}
}

export function initShareBridge(
	signal: AbortSignal,
	sendBg: (req: BgRequest) => Promise<BgResponse>,
	onShared: (url: string) => void,
): void {
	if (!shareSite(location.hostname)) return
	document.addEventListener(
		SHARE_REQUEST_EVENT,
		(event) => {
			const request = parseRequest((event as CustomEvent<unknown>).detail)
			if (!request) return
			void sendBg({ type: "share.link", url: request.url }).then((res) => {
				if (res.url) onShared(res.url)
				const detail = JSON.stringify({ id: request.id, url: res.url ?? null })
				document.dispatchEvent(new CustomEvent(SHARE_RESPONSE_EVENT, { detail }))
			})
		},
		{ signal },
	)
}
