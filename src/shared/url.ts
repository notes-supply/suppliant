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

/**
 * Short sharing.sh link for a public X, Instagram, YouTube or Bluesky post, or `null`
 * when sharing.sh can't preview the URL. Mirrors `Link::parse` in
 * notes-supply/sharing-is-caring (links/src/lib.rs) for full URLs, so it needs no request.
 * The `/en` prefix makes chat previews show the caption or title in English via Google Translate.
 */
export function sharingUrl(href: string): string | null {
	let url: URL
	try {
		url = new URL(href)
	} catch {
		return null
	}
	if ((url.protocol !== "http:" && url.protocol !== "https:") || url.port || url.username || url.password) {
		return null
	}
	const segments = url.pathname.replace(/\/+$/, "").slice(1).split("/")
	const host = url.hostname.replace(/^www\./, "")
	const path = sharingPath(host, segments, url.searchParams, url.hash.slice(1))
	return path ? `https://sharing.sh/en${path}` : null
}

function sharingPath(host: string, path: string[], params: URLSearchParams, fragment: string): string | null {
	switch (host) {
		case "x.com":
		case "twitter.com":
		case "mobile.twitter.com":
		case "mobile.x.com":
		case "fixupx.com":
		case "fixvx.com":
		case "vxtwitter.com":
		case "fxtwitter.com":
			return xPath(path)
		case "instagram.com":
		case "ddinstagram.com":
		case "uuinstagram.com":
			return instagramPath(path, params)
		case "youtube.com":
		case "youtu.be":
		case "m.youtube.com":
		case "music.youtube.com":
		case "youtube-nocookie.com":
			return youtubePath(host, path, params, fragment)
		case "bsky.app":
		case "fxbsky.app":
			return blueskyPath(path)
		default:
			return null
	}
}

function xPath(path: string[]): string | null {
	let user: string
	let rest: string[]
	if (path[0] === "i" && path[1] === "web" && path[2] === "status") {
		user = "i"
		rest = path.slice(3)
	} else if (path[0] === "status") {
		user = "i"
		rest = path.slice(1)
	} else if ((path[1] === "status" || path[1] === "statuses") && isHandle(path[0], 15, "_")) {
		user = path[0]
		rest = path.slice(2)
	} else {
		return null
	}
	const [id, ...tail] = rest
	if (!id || !/^[1-9]\d{0,19}$/.test(id) || BigInt(id) > 0xffff_ffff_ffff_ffffn) return null
	if (tail.length === 0) return `/x/${id}`
	const [kind, number] = tail
	const n = mediaIndex(number, 4)
	if (tail.length !== 2 || (kind !== "photo" && kind !== "video") || n === null) return null
	return `/x/${user}/${id}/${kind === "photo" ? "p" : "v"}${n}`
}

function instagramPath(path: string[], params: URLSearchParams): string | null {
	let kind: string
	let code: string
	if (path.length === 2) {
		;[kind, code] = path
	} else if (path.length === 3 && isHandle(path[0], 30, "._")) {
		;[, kind, code] = path
	} else {
		return null
	}
	if (kind === "reels" || kind === "reel") kind = "r"
	else if (kind !== "p" && kind !== "tv") return null
	if (!isHandle(code, 32, "_-")) return null
	const number = params.get("img_index") ?? params.get("i")
	if (number === null) return `/${kind}/${code}`
	const n = mediaIndex(number, 20)
	return n === null ? null : `/${kind}/${code}?i=${n}`
}

function youtubePath(host: string, path: string[], params: URLSearchParams, fragment: string): string | null {
	let id: string | null
	if (host === "youtu.be") id = path.length === 1 ? path[0] : null
	else if (path.length === 1 && path[0] === "watch") id = params.get("v")
	else if (path.length === 2 && ["shorts", "live", "embed"].includes(path[0])) id = path[1]
	else id = null
	if (id === null || id.length !== 11 || !isHandle(id, 11, "-_")) return null
	const raw = params.get("t") ?? params.get("start") ?? (fragment.startsWith("t=") ? fragment.slice(2) : null)
	const seconds = raw === null ? null : timestamp(raw)
	return seconds ? `/${id}?t=${seconds}` : `/${id}`
}

function blueskyPath(path: string[]): string | null {
	if (path.length !== 4 || path[0] !== "profile" || path[2] !== "post") return null
	const actor = path[1].toLowerCase()
	const key = path[3]
	const did = actor.startsWith("did:plc:") ? actor.slice("did:plc:".length) : null
	const valid = did === null ? actor.includes(".") && isHandle(actor, 253, ".-") : isHandle(did, 24, "")
	return valid && isHandle(key, 32, "_-") ? `/b/${actor}/${key}` : null
}

function isHandle(value: string | undefined, max: number, extra: string): value is string {
	if (!value || value.length > max) return false
	for (const c of value) {
		if (!/[A-Za-z0-9]/.test(c) && !extra.includes(c)) return false
	}
	return true
}

function mediaIndex(value: string | undefined, max: number): number | null {
	if (!value || !/^\+?\d+$/.test(value)) return null
	const n = Number(value)
	return n >= 1 && n <= max ? n : null
}

/** `90`, `1m30`, `1m30s` and `1h2m3s` are seconds; anything else is ignored. */
function timestamp(value: string): number | null {
	const match = value.match(/^(?:(\+?\d+)h)?(?:(\+?\d+)m)?(?:(\+?\d+)s|(\+?\d+))?$/)
	if (!match) return null
	const [, h = "0", m = "0", s, bare] = match
	const total = Number(h) * 3600 + Number(m) * 60 + Number(s ?? bare ?? "0")
	return total > 0 && total <= 0xffff_ffff ? total : null
}

/** What `yy` and `yf` copy: a sharing.sh link when possible, otherwise the cleaned URL. */
export function cleanHrefForYank(href: string): string {
	const clean = href.replace(/^(mailto:|tel:|sms:)/, "")
	return sharingUrl(clean) ?? englishEmbedUrl(clean)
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
