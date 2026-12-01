import { describe, expect, test } from "bun:test"
import { fuzzyScore } from "../src/shared/fuzzy"

describe("fuzzyScore", () => {
	test("rejects non-subsequences", () => {
		expect(fuzzyScore("xyz", "Gmail - Inbox")).toBeNull()
	})

	test("prefers exact prefix and word-boundary matches", () => {
		const exact = fuzzyScore("gmail", "Gmail - user@example.com")!
		const scattered = fuzzyScore("gmail", "Google Maps And Inline Links")!
		expect(exact).toBeGreaterThan(scattered)
	})

	test("matches empty query with score 0", () => {
		expect(fuzzyScore("", "anything")).toBe(0)
	})
})
