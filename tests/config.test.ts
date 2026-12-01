import { describe, expect, test } from "bun:test"
import { compileSiteRules, resolveConfig, resolveSiteBehavior } from "../src/config.defaults"

describe("resolveConfig & siteRules", () => {
	test("auto-generates Google chords from configured accounts and allows null unbinding", () => {
		const cfg = resolveConfig({
			googleAccounts: [{ key: "w", label: "work", email: "a@example.com", colorKey: "blue" }],
			normalKeymaps: {
				"<leader>d": null,
				x: "tab.close",
			},
		})

		expect(cfg.normalKeymaps["<leader>wg"]).toBe("google.open:w:g")
		expect(cfg.normalKeymaps["<leader>Wg"]).toBe("google.new:w:g")
		expect(cfg.normalKeymaps["<leader>d"]).toBeUndefined()
		expect(cfg.normalKeymaps.x).toBe("tab.close")
		expect(cfg.normalKeymaps.j).toBe("scroll.down")
	})

	test("resolves per-site mode and keymap overrides in order", () => {
		const cfg = resolveConfig({
			extraSiteRules: [
				{ match: "https://www.youtube.com/*", keymaps: { f: null, j: null } },
				{ match: "https://www.netflix.com/*", mode: "ignore" },
			],
		})
		const compiled = compileSiteRules(cfg.siteRules)

		const yt = resolveSiteBehavior(cfg.normalKeymaps, compiled, "https://www.youtube.com/watch?v=123")
		expect(yt.initialMode).toBe("normal")
		expect(yt.normalKeymaps.f).toBeUndefined()
		expect(yt.normalKeymaps.j).toBeUndefined()
		expect(yt.normalKeymaps["<leader>d"]).toBe("tab.close")

		const nf = resolveSiteBehavior(cfg.normalKeymaps, compiled, "https://www.netflix.com/watch/999")
		expect(nf.initialMode).toBe("ignore")

		const gh = resolveSiteBehavior(cfg.normalKeymaps, compiled, "https://github.com/notes-supply")
		expect(gh.initialMode).toBe("normal")
		expect(gh.normalKeymaps.f).toBe("hint.open")
	})
})
