import { describe, expect, test } from "bun:test"
import { type OmniOptions, type OmniPage, pageKey, rankOmni, scoreWord, scoreWords } from "../src/shared/omnibox"

const now = Date.UTC(2026, 11, 20)
const day = 86_400_000
const options: OmniOptions = {
	now,
	searchUrl: (q) => `https://search.example/?q=${encodeURIComponent(q)}`,
	searchLabel: "Example",
}

function page(url: string, title: string, visits: number, daysAgo = 1, extra: Partial<OmniPage> = {}): OmniPage {
	return { url, title, visits, lastVisit: visits > 0 ? now - daysAgo * day : 0, bookmarked: false, ...extra }
}

describe("omnibox ranking", () => {
	test("scores URL and title matches the way Ardia does", () => {
		expect(scoreWord("git", "github.com/notes", "github")).toBe(140)
		expect(scoreWord("notes", "github.com/notes", "repos")).toBe(60)
		expect(scoreWord("ub", "github.com", "code")).toBe(30)
		expect(scoreWord("r", "github.com", "the rust book")).toBe(20)
		expect(scoreWord("x", "github.com", "code")).toBe(0)
		expect(scoreWords("rust book", "doc.rust-lang.org/book", "the rust programming language book")).toBe(30)
		expect(scoreWords("rust python", "doc.rust-lang.org", "rust")).toBe(0)
	})

	test("keys pages case-insensitively only in the scheme and host", () => {
		expect(pageKey("HTTPS://Example.COM/a/")).toBe(pageKey("https://example.com/a#top"))
		expect(pageKey("https://example.com/Foo")).not.toBe(pageKey("https://example.com/foo"))
		expect(pageKey("https://example.com/?q=A")).not.toBe(pageKey("https://example.com/?q=a"))
	})

	test("completes inline to the most visited matching site and puts it first", () => {
		const pages = [
			page("https://github.com/notes-supply/suppliant", "suppliant", 40),
			page("https://github.com/", "GitHub", 25),
			page("https://gitlab.com/", "GitLab", 3),
		]
		const result = rankOmni("git", pages, options)
		expect(result.complete).toBe("github.com")
		expect(result.items[0]?.url).toBe("https://github.com/")
		expect(result.items[1]?.kind).toBe("search")
		expect(result.items.length).toBeLessThanOrEqual(8)
	})

	test("offers the open tab instead of a new page when the completed site is open", () => {
		const pages = [page("https://github.com/", "GitHub", 25, 1, { tabId: "tab-1" })]
		const result = rankOmni("gith", pages, options)
		expect(result.items[0]).toMatchObject({ kind: "tab", tabId: "tab-1" })
	})

	test("prefers bookmarks, demotes the current page, and keeps the search row", () => {
		const pages = [
			page("https://docs.example.com/guide", "Guide", 2, 2, { bookmarked: true }),
			page("https://docs.example.com/api", "API", 2, 2),
			page("https://docs.example.com/now", "Now", 30, 0, { current: true }),
		]
		const urls = rankOmni("docs guide", pages, options).items.map((item) => item.url)
		expect(urls.slice(0, 2)).toEqual(["https://search.example/?q=docs%20guide", "https://docs.example.com/guide"])
		const order = rankOmni("docs", pages, { ...options }).items.filter((item) => item.kind !== "search").map((item) => item.url)
		expect(order.indexOf("https://docs.example.com/now")).toBeGreaterThan(order.indexOf("https://docs.example.com/guide"))
	})

	test("shows an address row for typed URLs and search suggestions after pages", () => {
		const direct = rankOmni("localhost:3000", [], { ...options, directUrl: "http://localhost:3000" })
		expect(direct.items[0]).toMatchObject({ title: "localhost:3000", url: "http://localhost:3000" })
		const suggested = rankOmni("weather", [page("https://weather.example/", "Weather", 1)], {
			...options,
			suggestions: ["weather tomorrow", "weather radar"],
		})
		expect(suggested.items.map((item) => item.title)).toEqual(["weather.example", "weather", "weather tomorrow", "weather radar"])
	})
})
