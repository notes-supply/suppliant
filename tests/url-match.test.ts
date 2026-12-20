import { describe, expect, test } from "bun:test"
import { compileUrlPattern, regexToPattern, UrlMatcher } from "../src/shared/url-match"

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

	test("reads regexes written as strings, as JSON configs store them", () => {
		const source = /^https:\/\/.*\.monkeytype\.com\//i
		const pattern = regexToPattern(source)
		expect(pattern).toBe("/^https:\\/\\/.*\\.monkeytype\\.com\\//i")
		const compiled = compileUrlPattern(pattern)
		expect(compiled.source).toBe(source.source)
		expect(compiled.flags).toBe("i")
		expect(new UrlMatcher([pattern]).matches("https://PLAY.monkeytype.com/")).toBe(true)
		expect(new UrlMatcher(["https://www.figma.com/*"]).matches("https://www.figma.com/x")).toBe(true)
	})
})
