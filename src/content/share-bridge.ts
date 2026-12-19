import { SHARE_COPIED_EVENT, SHARE_REQUEST_EVENT, SHARE_RESPONSE_EVENT, shareSite } from "../shared/share-sites"
import type { BgRequest, BgResponse } from "../shared/types"

function parseRequest(detail: unknown, site: readonly string[]): { id: number; url: string } | null {
	if (typeof detail !== "string") return null
	try {
		const { id, url } = JSON.parse(detail) as { id: unknown; url: unknown }
		if (typeof id !== "number" || typeof url !== "string" || !URL.canParse(url)) return null
		return shareSite(new URL(url).hostname) === site ? { id, url } : null
	} catch {
		return null
	}
}

export function initShareBridge(
	signal: AbortSignal,
	sendBg: (req: BgRequest) => Promise<BgResponse>,
	onShared: (url: string) => void,
): void {
	const site = shareSite(location.hostname)
	if (!site) return
	document.addEventListener(
		SHARE_REQUEST_EVENT,
		(event) => {
			const request = parseRequest((event as CustomEvent<unknown>).detail, site)
			if (!request) return
			void sendBg({ type: "share.link", url: request.url }).then((res) => {
				const detail = JSON.stringify({ id: request.id, url: res.url ?? null })
				document.dispatchEvent(new CustomEvent(SHARE_RESPONSE_EVENT, { detail }))
			})
		},
		{ signal },
	)
	document.addEventListener(
		SHARE_COPIED_EVENT,
		(event) => {
			const url: unknown = (event as CustomEvent<unknown>).detail
			if (typeof url === "string" && url.startsWith("https://sharing.sh/")) onShared(url)
		},
		{ signal },
	)
}
