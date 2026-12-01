import { describe, expect, test } from "bun:test"
import { generateHintLabels } from "../src/shared/hints"

describe("generateHintLabels", () => {
	test("handles 0 and small counts", () => {
		expect(generateHintLabels(0, "asdf")).toEqual([])
		expect(generateHintLabels(3, "asdf")).toEqual(["a", "s", "d"])
	})

	test("maintains strict prefix-free invariant across sizes 1..300", () => {
		const chars = "sadfjklewcmpgh"
		for (const n of [1, 5, 14, 15, 28, 100, 250]) {
			const labels = generateHintLabels(n, chars)
			expect(labels.length).toBe(n)
			const unique = new Set(labels)
			expect(unique.size).toBe(n)

			// Verify no label is a prefix of any other label.
			for (let i = 0; i < labels.length; i++) {
				for (let j = 0; j < labels.length; j++) {
					if (i === j) continue
					expect(labels[j]!.startsWith(labels[i]!)).toBe(false)
				}
			}
		}
	})
})
