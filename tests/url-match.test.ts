import { describe, expect, test } from "bun:test"
import { UrlMatcher } from "../src/shared/url-match"

describe("UrlMatcher", () => {
	test("matches glob patterns and regexes cleanly", () => {
		const matcher = new UrlMatcher([
			"https://www.figma.com/*",
			"*://excalidraw.com/*",
			/^https:\/\/.*\.monkeytype\.com\//,
		])

		expect(matcher.matches("https://www.figma.com/file/abc123")).toBe(true)
		expect(matcher.matches("http://excalidraw.com/#room=1")).toBe(true)
		expect(matcher.matches("https://play.monkeytype.com/")).toBe(true)
		expect(matcher.matches("https://github.com/notes-supply")).toBe(false)
	})
})
