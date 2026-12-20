import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { spawn } from "bun"

const FRAMES = 16
const BLANK_FRAMES = 8
const RUNS = 5
const TAB_SWITCHES = 10

const builds = Bun.argv.slice(2).map((arg) => {
	if (arg === "none") return { name: "none", dir: null as string | null }
	const [name, dir] = arg.includes("=") ? (arg.split("=", 2) as [string, string]) : [arg, arg]
	return { name, dir: resolve(dir) }
})
if (builds.length === 0) builds.push({ name: "none", dir: null }, { name: "dist", dir: resolve(import.meta.dir, "..", "dist") })

function chromium(): string {
	if (process.env.SUPPLIANT_BROWSER) return process.env.SUPPLIANT_BROWSER
	for (const bin of ["/usr/lib/chromium/chromium", "/usr/lib64/chromium-browser/chromium-browser"]) {
		if (existsSync(bin)) return bin
	}
	for (const name of ["chromium", "chromium-browser", "chrome"]) {
		const found = Bun.which(name)
		if (found) return found
	}
	throw new Error("No Chromium binary found. Set SUPPLIANT_BROWSER=/path/to/chromium.")
}

const links = Array.from({ length: 6 }, (_, i) => `<a href="#l${i}">link ${i}</a>`).join(" ")
const server = Bun.serve({
	port: 0,
	fetch(req) {
		const url = new URL(req.url)
		if (url.pathname === "/frame") {
			return new Response(`<!doctype html><body>${links}</body>`, { headers: { "content-type": "text/html" } })
		}
		const frames = Array.from({ length: FRAMES }, (_, i) => `<iframe src="/frame?i=${i}" width="160" height="60"></iframe>`)
		const blanks = Array.from({ length: BLANK_FRAMES }, () => `<iframe srcdoc="<p>${links}</p>" width="160" height="60"></iframe>`)
		return new Response(`<!doctype html><body>${links}${frames.join("")}${blanks.join("")}</body>`, {
			headers: { "content-type": "text/html" },
		})
	},
})

type Cdp = { call: (method: string, params?: Record<string, unknown>) => Promise<any>; on: (method: string) => Promise<any>; close: () => void }

async function connect(url: string): Promise<Cdp> {
	const ws = new WebSocket(url)
	await new Promise((r) => (ws.onopen = r))
	let id = 1
	const pending = new Map<number, (v: any) => void>()
	const waiting = new Map<string, Array<(v: any) => void>>()
	ws.onmessage = (e) => {
		const d = JSON.parse(String(e.data))
		if (d.id && pending.has(d.id)) {
			pending.get(d.id)!(d.result)
			pending.delete(d.id)
		} else if (d.method && waiting.has(d.method)) {
			for (const r of waiting.get(d.method)!) r(d.params)
			waiting.delete(d.method)
		}
	}
	return {
		call: (method, params = {}) =>
			new Promise((r) => {
				const cid = id++
				pending.set(cid, r)
				ws.send(JSON.stringify({ id: cid, method, params }))
			}),
		on: (method) => new Promise((r) => waiting.set(method, [...(waiting.get(method) ?? []), r])),
		close: () => ws.close(),
	}
}

async function targets(port: number): Promise<Array<{ type: string; url: string; webSocketDebuggerUrl: string }>> {
	for (let i = 0; i < 80; i++) {
		try {
			return (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{
				type: string
				url: string
				webSocketDebuggerUrl: string
			}>
		} catch {
			await Bun.sleep(100)
		}
	}
	throw new Error("DevTools did not start")
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!

async function measure(build: { name: string; dir: string | null }, port: number) {
	const profile = mkdtempSync(join(tmpdir(), "suppliant-bench-"))
	const args = [
		chromium(),
		"--headless=new",
		`--remote-debugging-port=${port}`,
		`--user-data-dir=${profile}`,
		"--no-first-run",
		"--disable-gpu",
		"--site-per-process",
		...(build.dir ? [`--load-extension=${build.dir}`] : []),
		"about:blank",
	]
	const proc = spawn(args, { stdout: "ignore", stderr: "ignore" })
	try {
		let list = await targets(port)
		let worker = null as Cdp | null
		if (build.dir) {
			for (let i = 0; i < 50 && !worker; i++) {
				for (const sw of list.filter((t) => t.type === "service_worker")) {
					const candidate = await connect(sw.webSocketDebuggerUrl)
					const name = await candidate.call("Runtime.evaluate", { expression: "chrome.runtime.getManifest().name", returnByValue: true })
					if (name.result?.value === "Suppliant") worker = candidate
					else candidate.close()
				}
				if (!worker) {
					await Bun.sleep(100)
					list = await targets(port)
				}
			}
			if (!worker) throw new Error(`${build.name}: no Suppliant service worker`)
			await worker.call("Runtime.evaluate", {
				expression: `globalThis.__bench = { messages: 0, writes: 0 }
					chrome.runtime.onMessage.addListener(() => { globalThis.__bench.messages++ })
					for (const area of [chrome.storage.session, chrome.storage.local]) {
						const set = area.set.bind(area)
						area.set = (...a) => { globalThis.__bench.writes++; return set(...a) }
					}`,
			})
		}
		const counters = async () =>
			worker
				? ((await worker.call("Runtime.evaluate", { expression: "globalThis.__bench", returnByValue: true })).result.value as {
						messages: number
						writes: number
					})
				: { messages: 0, writes: 0 }

		const page = await connect(list.find((t) => t.type === "page")!.webSocketDebuggerUrl)
		await page.call("Page.enable")
		await page.call("Performance.enable")
		const heap: number[] = []
		const script: number[] = []
		const messages: number[] = []
		for (let run = 0; run < RUNS; run++) {
			await page.call("Page.navigate", { url: "about:blank" })
			await Bun.sleep(300)
			await page.call("HeapProfiler.collectGarbage")
			const before = await counters()
			const metricsBefore = await page.call("Performance.getMetrics")
			const loaded = page.on("Page.loadEventFired")
			await page.call("Page.navigate", { url: server.url.href })
			await loaded
			await Bun.sleep(1500)
			await page.call("HeapProfiler.collectGarbage")
			const metrics = await page.call("Performance.getMetrics")
			const value = (m: any, name: string) => m.metrics.find((x: { name: string }) => x.name === name)?.value ?? 0
			heap.push(value(metrics, "JSHeapUsedSize") / 1024 / 1024)
			script.push((value(metrics, "ScriptDuration") - value(metricsBefore, "ScriptDuration")) * 1000)
			messages.push((await counters()).messages - before.messages)
		}

		const second = await page.call("Target.createTarget", { url: server.url.href })
		await Bun.sleep(1200)
		const firstId = list.find((t) => t.type === "page")!.webSocketDebuggerUrl.split("/").pop()!
		const writesBefore = (await counters()).writes
		for (let i = 0; i < TAB_SWITCHES; i++) {
			await page.call("Target.activateTarget", { targetId: i % 2 ? firstId : second.targetId })
			await Bun.sleep(400)
		}
		await Bun.sleep(600)
		const writes = (await counters()).writes - writesBefore

		page.close()
		worker?.close()
		return {
			build: build.name,
			"background messages per load": median(messages),
			"page JS heap MB": Number(median(heap).toFixed(2)),
			"script ms per load": Number(median(script).toFixed(1)),
			[`storage writes per ${TAB_SWITCHES} tab switches`]: worker ? writes : 0,
		}
	} finally {
		proc.kill()
		await proc.exited
		rmSync(profile, { recursive: true, force: true })
	}
}

const rows = []
let port = 19500
for (const build of builds) rows.push(await measure(build, port++))
server.stop()
console.log(`${FRAMES} iframes + ${BLANK_FRAMES} srcdoc frames, median of ${RUNS} loads`)
console.table(rows)
