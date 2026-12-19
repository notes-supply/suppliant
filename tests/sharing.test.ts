import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { sharingLink } from "../src/background/sharing"

const realFetch = globalThis.fetch
const wasm = join(import.meta.dir, "..", "vendor", "sharing-links", "links_bg.wasm")
const requests: Array<{ url: string; body: string }> = []
let linkResponse = new Response(null, { status: 400 })

beforeAll(() => {
	Object.assign(globalThis, { chrome: { runtime: { getURL: () => pathToFileURL(wasm).href } } })
	globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
		const url = String(input instanceof Request ? input.url : input)
		if (url.startsWith("file:")) return new Response(Bun.file(wasm), { headers: { "content-type": "application/wasm" } })
		requests.push({ url, body: String(init?.body ?? "") })
		return url.endsWith("/link") ? linkResponse : new Response(null, { status: 204 })
	}) as typeof fetch
})

afterAll(() => {
	globalThis.fetch = realFetch
	Reflect.deleteProperty(globalThis, "chrome")
})

afterEach(() => {
	requests.length = 0
	linkResponse = new Response(null, { status: 400 })
})

describe("sharing.sh links", () => {
	test("shortens every platform sharing.sh previews, with English translation where it applies", async () => {
		const cases: Array<[string, string]> = [
			["https://x.com/jack/status/20?s=19", "/en/x/jack/20"],
			["https://mobile.twitter.com/i/web/status/20", "/en/x/20"],
			["https://fixvx.com/jack/status/20/photo/2", "/en/x/jack/20/p2"],
			["https://youtu.be/jNQXAC9IVRw?si=abc&t=5s", "/en/jNQXAC9IVRw?t=5"],
			["https://www.youtube.com/shorts/jNQXAC9IVRw#t=1h2m3s", "/en/jNQXAC9IVRw?t=3723"],
			["https://www.instagram.com/p/CmUv48DLvxd/?igsh=abc&img_index=2", "/en/p/CmUv48DLvxd?i=2"],
			["https://bsky.app/profile/bsky.app/post/3n4dna47nzk2g", "/en/b/bsky.app/3n4dna47nzk2g"],
			["https://www.reddit.com/r/rust/comments/abc123/title/?share_id=x", "/en/rd/abc123"],
			["https://soundcloud.com/forss/flickermood?utm_source=clipboard", "/en/sc/forss/flickermood"],
			["https://github.com/notes-supply/sharing-is-caring/blob/main/README.md#L2-L4", "/gh/notes-supply/sharing-is-caring/b/main/README.md?L2-L4"],
			["https://huggingface.co/Qwen/Qwen4-35B-A3B", "/hf/Qwen/Qwen4-35B-A3B"],
			["https://arxiv.org/abs/2601.22040", "/en/arxiv/2601.22040"],
			["https://sharing.sh/x.com/jack/status/20?s=19", "/x/jack/20"],
			["https://sharing.sh/sv/x/jack/20", "/sv/x/jack/20"],
		]
		for (const [input, path] of cases) {
			expect(await sharingLink(input)).toBe(`https://sharing.sh${path}`)
		}
	})

	test("prepares the preview for each copied link", async () => {
		await sharingLink("https://x.com/jack/status/20")
		expect(requests).toEqual([{ url: "https://sharing.sh/preview", body: "/en/x/jack/20" }])
	})

	test("asks sharing.sh to resolve app short links", async () => {
		linkResponse = new Response("/en/rd/abc123")
		expect(await sharingLink("https://www.reddit.com/r/rust/s/AbCdEf")).toBe("https://sharing.sh/en/rd/abc123")
		expect(requests[0]).toEqual({ url: "https://sharing.sh/link", body: "/en/https://www.reddit.com/r/rust/s/AbCdEf" })
	})

	test("leaves links sharing.sh can't preview alone without any request", async () => {
		for (const input of [
			"https://x.com/home",
			"https://x.com/jack/status/20/analytics",
			"https://www.youtube.com/@channel",
			"https://github.com/settings/profile",
			"https://example.com/",
			"https://sharing.sh/",
			"chrome://extensions/",
			"mailto:test@notes.supply",
		]) {
			expect(await sharingLink(input)).toBeNull()
		}
		expect(requests).toEqual([])
	})
})
