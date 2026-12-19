export const SHARE_SITES: readonly (readonly string[])[] = [
	["x.com", "twitter.com"],
	["youtube.com", "youtu.be", "youtube-nocookie.com"],
	["instagram.com"],
	["bsky.app"],
	["reddit.com", "redd.it"],
	["soundcloud.com"],
	["claude.ai"],
	["chatgpt.com", "chatgpt.site"],
	["github.com"],
]

export const SHARE_REQUEST_EVENT = "suppliant:share-request"
export const SHARE_RESPONSE_EVENT = "suppliant:share-response"
export const SHARE_COPIED_EVENT = "suppliant:share-copied"

export function shareSite(hostname: string): readonly string[] | undefined {
	const host = hostname.toLowerCase()
	return SHARE_SITES.find((site) => site.some((domain) => host === domain || host.endsWith(`.${domain}`)))
}

export function shareSiteMatches(): string[] {
	return SHARE_SITES.flat().map((domain) => `https://*.${domain}/*`)
}
