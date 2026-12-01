import { describe, expect, test } from "bun:test"
import { ModeManager } from "../src/content/modes"

describe("ModeManager", () => {
	test("tracks focus-driven insert mode without ever overriding ignore mode", () => {
		const badges: Array<string | null> = []
		let ignoreEntered = 0
		const modes = new ModeManager(
			{
				normal: { badge: null, switchOnFocus: true },
				insert: { badge: "INSERT", badgeTone: "accent", switchOnFocus: true },
				ignore: { badge: "IGNORE", badgeTone: "warn", switchOnFocus: false, onEnter: () => ignoreEntered++ },
				hint: { badge: null, switchOnFocus: false },
				palette: { badge: null, switchOnFocus: false },
			},
			(label) => badges.push(label),
		)

		modes.syncWithEditableFocus(true)
		expect(modes.mode).toBe("insert")
		expect(badges.at(-1)).toBe("INSERT")

		modes.syncWithEditableFocus(false)
		expect(modes.mode).toBe("normal")
		expect(badges.at(-1)).toBeNull()

		// Manual insert lock stays in insert even when focus leaves editable element.
		modes.enter("insert", { lock: true })
		modes.syncWithEditableFocus(false)
		expect(modes.mode).toBe("insert")

		// Ignore mode is immune to focus changes.
		modes.enter("ignore")
		expect(ignoreEntered).toBe(1)
		modes.syncWithEditableFocus(true)
		modes.syncWithEditableFocus(false)
		expect(modes.mode).toBe("ignore")
		expect(badges.at(-1)).toBe("IGNORE")
	})
})
