import init, { resolve_input, shorten } from "../../vendor/sharing-links/links.js"

export const SHARING_ORIGIN = "https://sharing.sh"

let ready: Promise<unknown> | undefined

function loadParser(): Promise<unknown> {
	ready ??= init({ module_or_path: chrome.runtime.getURL("links_bg.wasm") }).catch((err) => {
		ready = undefined
		throw err
	})
	return ready
}

async function resolveShortLink(input: string): Promise<string | undefined> {
	const body = resolve_input(input)
	if (!body) return undefined
	const res = await fetch(`${SHARING_ORIGIN}/link`, {
		method: "POST",
		body,
		credentials: "omit",
		redirect: "error",
		signal: AbortSignal.timeout(5000),
	})
	return res.ok ? shorten(await res.text()) : undefined
}

export async function sharingLink(href: string): Promise<string | null> {
	await loadParser()
	const input = href.startsWith(`${SHARING_ORIGIN}/`) ? href.slice(SHARING_ORIGIN.length) : `/en/${href}`
	const path = shorten(input) ?? (await resolveShortLink(input))
	if (!path) return null
	const preview = fetch(`${SHARING_ORIGIN}/preview`, { method: "POST", body: path, credentials: "omit", redirect: "error" })
	preview.catch((err) => console.warn("[suppliant] sharing.sh preview failed", err))
	return SHARING_ORIGIN + path
}
