import { config } from "../config"

const X_HOSTS = new Set([
	"x.com",
	"twitter.com",
	"fixupx.com",
	"fxtwitter.com",
	"fixvx.com",
	"vxtwitter.com",
])

/**
 * Port of Glide's yank.ts: rewrite X/Twitter post URLs to English fixupx embeds.
 */
export function englishEmbedUrl(href: string): string {
	let url: URL
	try {
		url = new URL(href)
	} catch {
		return href
	}
	const host = url.hostname.replace(/^(www|mobile)\./, "")
	if ((url.protocol !== "http:" && url.protocol !== "https:") || !X_HOSTS.has(host)) {
		return href
	}
	const post = url.pathname.match(/^\/(?:\w+\/status|i\/web\/status)\/\d+(?:\/(?:photo|video)\/\d+)?(?=\/|$)/)
	return post ? `https://fixupx.com${post[0]}/en` : href
}

export function cleanHrefForYank(href: string): string {
	return englishEmbedUrl(href.replace(/^(mailto:|tel:|sms:)/, ""))
}

/**
 * Resolve free-form omni input into a navigable URL:
 * - explicit scheme (`https://...`, `chrome://...`, `file://...`)
 * - configured search engine prefix (`gh foo`, `cr serde`)
 * - domain/localhost/IP heuristic (`example.com`, `localhost:3000`, `127.0.0.1:8080`)
 * - fallback to default search engine
 */
export function resolveOmniInput(raw: string): string {
	const input = raw.trim()
	if (!input) return "about:blank"

	// Search engine shortcut: "<prefix> <query>"
	const spaceIdx = input.indexOf(" ")
	if (spaceIdx > 0) {
		const prefix = input.slice(0, spaceIdx)
		const engine = config.searchEngines[prefix]
		if (engine) {
			const query = input.slice(spaceIdx + 1).trim()
			return engine.url.replace("%s", encodeURIComponent(query))
		}
	}

	// Explicit scheme
	if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(input) || input.startsWith("about:")) {
		return input
	}

	// Bare domain / localhost / IPv4 without whitespace
	if (!/\s/.test(input)) {
		if (/^localhost(?::\d+)?(?:\/.*)?$/i.test(input) || /^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?:\/.*)?$/.test(input)) {
			return `http://${input}`
		}
		if (/^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?::\d+)?(?:\/.*)?$/.test(input)) {
			return `https://${input}`
		}
	}

	const fallback = config.searchEngines[config.defaultSearchEngine]
	const template = fallback?.url ?? "https://www.google.com/search?q=%s"
	return template.replace("%s", encodeURIComponent(input))
}
