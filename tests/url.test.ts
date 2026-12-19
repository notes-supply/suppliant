import { describe, expect, test } from "bun:test"
import { cleanHrefForYank, englishEmbedUrl, resolveOmniInput } from "../src/shared/url"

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

	test("cleans mailto/tel prefixes on link yank", () => {
		expect(cleanHrefForYank("mailto:test@notes.supply")).toBe("test@notes.supply")
	})

	test("falls back to fixupx for X posts sharing.sh can't preview", () => {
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
