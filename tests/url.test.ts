import { describe, expect, test } from "bun:test"
import { cleanHrefForYank, englishEmbedUrl, resolveOmniInput, sharingUrl } from "../src/shared/url"

describe("url helpers", () => {
	test("rewrites X/Twitter post URLs to English fixupx embeds", () => {
		expect(englishEmbedUrl("https://x.com/rustlang/status/1234567890?s=20")).toBe(
			"https://fixupx.com/rustlang/status/1234567890/en",
		)
		expect(englishEmbedUrl("https://mobile.twitter.com/user/status/999/photo/1")).toBe(
			"https://fixupx.com/user/status/999/photo/1/en",
		)
		expect(englishEmbedUrl("https://x.com/home")).toBe("https://x.com/home")
		expect(englishEmbedUrl("https://github.com/notes-supply")).toBe("https://github.com/notes-supply")
	})

	test("shortens supported posts into sharing.sh links", () => {
		const cases: Array<[string, string]> = [
			["https://x.com/jack/status/20?s=19", "/x/20"],
			["https://mobile.twitter.com/jack/status/20?s=20", "/x/20"],
			["https://x.com/i/web/status/20", "/x/20"],
			["https://fixvx.com/jack/status/20/photo/2", "/x/jack/20/p2"],
			["https://x.com/name/status/123/video/1", "/x/name/123/v1"],
			["https://youtu.be/jNQXAC9IVRw?si=abc&t=5s", "/jNQXAC9IVRw?t=5"],
			["https://www.youtube.com/watch?v=jNQXAC9IVRw&list=x", "/jNQXAC9IVRw"],
			["https://m.youtube.com/watch?v=jNQXAC9IVRw&t=1m30", "/jNQXAC9IVRw?t=90"],
			["https://www.youtube.com/shorts/jNQXAC9IVRw#t=1h2m3s", "/jNQXAC9IVRw?t=3723"],
			["https://www.instagram.com/p/CmUv48DLvxd/?igsh=abc&img_index=2", "/p/CmUv48DLvxd?i=2"],
			["https://www.instagram.com/name/reels/abc-_/?igsh=x", "/r/abc-_"],
			["https://bsky.app/profile/bsky.app/post/3n4dna47nzk2g", "/b/bsky.app/3n4dna47nzk2g"],
			["https://bsky.app/profile/did:plc:z72i7hdynmk6r22z27h6tvur/post/abc", "/b/did:plc:z72i7hdynmk6r22z27h6tvur/abc"],
		]
		for (const [input, path] of cases) {
			expect(sharingUrl(input)).toBe(`https://sharing.sh/en${path}`)
		}
	})

	test("leaves pages sharing.sh can't preview alone", () => {
		for (const input of [
			"https://x.com/home",
			"https://x.com/jack/status/20/analytics",
			"https://x.com/jack/status/020",
			"https://x.com/jack/status/20/photo/5",
			"https://www.youtube.com/watch?v=short",
			"https://www.youtube.com/@channel",
			"https://www.instagram.com/p/abc/?img_index=21",
			"https://bsky.app/profile/nodot/post/abc",
			"https://x.com:8443/jack/status/20",
			"https://github.com/notes-supply",
			"chrome://extensions/",
		]) {
			expect(sharingUrl(input)).toBeNull()
		}
	})

	test("cleans mailto/tel prefixes on link yank", () => {
		expect(cleanHrefForYank("mailto:test@notes.supply")).toBe("test@notes.supply")
	})

	test("yanks posts as translated sharing.sh links and other X posts as fixupx", () => {
		expect(cleanHrefForYank("https://x.com/jack/status/20?s=19")).toBe("https://sharing.sh/en/x/20")
		expect(cleanHrefForYank("https://x.com/jack/status/20/analytics")).toBe("https://fixupx.com/jack/status/20/en")
		expect(cleanHrefForYank("https://github.com/notes-supply")).toBe("https://github.com/notes-supply")
	})

	test("resolves omni inputs into search engines or URLs", () => {
		expect(resolveOmniInput("cr serde")).toBe("https://crates.io/search?q=serde")
		expect(resolveOmniInput("localhost:3000/api")).toBe("http://localhost:3000/api")
		expect(resolveOmniInput("docs.rs/tokio")).toBe("https://docs.rs/tokio")
		expect(resolveOmniInput("rust allocators")).toBe("https://www.google.com/search?q=rust%20allocators")
	})
})
