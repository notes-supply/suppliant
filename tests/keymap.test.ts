import { describe, expect, test } from "bun:test"
import { eventToKeyToken, KeySequenceMatcher, parseKeySequence } from "../src/shared/keymap"

describe("keymap", () => {
	test("parses leader and bracket sequences", () => {
		expect(parseKeySequence("<leader>d", "<Space>")).toEqual(["<Space>", "d"])
		expect(parseKeySequence("<leader><Space>", "<Space>")).toEqual(["<Space>", "<Space>"])
		expect(parseKeySequence("<leader>sg", "<Space>")).toEqual(["<Space>", "s", "g"])
		expect(parseKeySequence("gg", "<Space>")).toEqual(["g", "g"])
		expect(parseKeySequence("<C-6>", "<Space>")).toEqual(["<C-6>"])
		expect(parseKeySequence("<S-Escape>", "<Space>")).toEqual(["<S-Escape>"])
	})

	test("normalizes KeyboardEvent tokens", () => {
		expect(eventToKeyToken({ key: " ", ctrlKey: false, altKey: false, metaKey: false, shiftKey: false })).toBe("<Space>")
		expect(eventToKeyToken({ key: "G", ctrlKey: false, altKey: false, metaKey: false, shiftKey: true })).toBe("G")
		expect(eventToKeyToken({ key: "j", ctrlKey: true, altKey: false, metaKey: false, shiftKey: false })).toBe("<C-j>")
		expect(eventToKeyToken({ key: "k", ctrlKey: true, altKey: false, metaKey: false, shiftKey: false })).toBe("<C-k>")
		expect(eventToKeyToken({ key: "i", ctrlKey: false, altKey: true, metaKey: false, shiftKey: false })).toBe("<A-i>")
		expect(eventToKeyToken({ key: "Escape", ctrlKey: true, altKey: false, metaKey: false, shiftKey: false })).toBe(
			"<C-Escape>",
		)
		expect(eventToKeyToken({ key: "Escape", ctrlKey: false, altKey: false, metaKey: false, shiftKey: true })).toBe(
			"<S-Escape>",
		)
		expect(eventToKeyToken({ key: "Shift", ctrlKey: false, altKey: false, metaKey: false, shiftKey: true })).toBeNull()
	})

	test("matches multi-key sequences and recovers from unknown suffix", () => {
		const matcher = new KeySequenceMatcher(
			{
				"<leader>d": "tab.close",
				"<leader>sg": "google.open:s:g",
				j: "scroll.down",
			},
			"<Space>",
		)

		expect(matcher.feed("<Space>")).toEqual({ status: "pending", buffer: ["<Space>"] })
		expect(matcher.feed("d")).toEqual({ status: "matched", action: "tab.close", count: 1 })

		expect(matcher.feed("<Space>")).toEqual({ status: "pending", buffer: ["<Space>"] })
		expect(matcher.feed("s")).toEqual({ status: "pending", buffer: ["<Space>", "s"] })
		expect(matcher.feed("g")).toEqual({ status: "matched", action: "google.open:s:g", count: 1 })

		expect(matcher.feed("<Space>")).toEqual({ status: "pending", buffer: ["<Space>"] })
		expect(matcher.feed("j")).toEqual({ status: "matched", action: "scroll.down", count: 1 })
	})

	test("supports Vim numeric count prefixes without interfering with chords like g0", () => {
		const matcher = new KeySequenceMatcher(
			{
				j: "scroll.down",
				gt: "tab.next",
				g0: "tab.first",
			},
			"<Space>",
			{ acceptCounts: true },
		)

		expect(matcher.feed("5")).toEqual({ status: "pending", buffer: ["5"] })
		expect(matcher.feed("j")).toEqual({ status: "matched", action: "scroll.down", count: 5 })

		expect(matcher.feed("1")).toEqual({ status: "pending", buffer: ["1"] })
		expect(matcher.feed("2")).toEqual({ status: "pending", buffer: ["12"] })
		expect(matcher.feed("g")).toEqual({ status: "pending", buffer: ["12", "g"] })
		expect(matcher.feed("t")).toEqual({ status: "matched", action: "tab.next", count: 12 })

		// Leading 0 is not a count; `g0` still matches normally.
		expect(matcher.feed("0")).toEqual({ status: "none" })
		expect(matcher.feed("g")).toEqual({ status: "pending", buffer: ["g"] })
		expect(matcher.feed("0")).toEqual({ status: "matched", action: "tab.first", count: 1 })
	})

	test("lists the actions still reachable from a pending prefix", () => {
		const matcher = new KeySequenceMatcher({ "<leader><Space>": "palette.tabs", "<leader>d": "tab.close", gg: "scroll.top" }, "<Space>")
		expect(matcher.feed("<Space>").status).toBe("pending")
		expect(matcher.reachableActions().sort()).toEqual(["palette.tabs", "tab.close"])
		matcher.reset()
		expect(matcher.feed("g").status).toBe("pending")
		expect(matcher.reachableActions()).toEqual(["scroll.top"])
	})
})
