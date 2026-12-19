import { SHARE_COPIED_EVENT, SHARE_REQUEST_EVENT, SHARE_RESPONSE_EVENT, shareSite } from "../shared/share-sites"

const INSTALLED = Symbol.for("suppliant.shareButtons")
const scope = window as unknown as Record<symbol, boolean | undefined>
const site = shareSite(location.hostname)

if (site && !scope[INSTALLED]) {
	scope[INSTALLED] = true
	install(site)
}

interface PageCopy {
	event?: ClipboardEvent
	selection: string
	data?: string
}

function install(site: readonly string[]): void {
	const { writeText, write } = Clipboard.prototype
	const { execCommand } = Document.prototype
	const { setData } = DataTransfer.prototype
	const pending = new Map<number, (url: string | null) => void>()
	let nextId = 0
	let copy: PageCopy | null = null
	let clipboardVersion = 0

	document.addEventListener(SHARE_RESPONSE_EVENT, (event) => {
		const detail: unknown = (event as CustomEvent<unknown>).detail
		if (typeof detail !== "string") return
		try {
			const { id, url } = JSON.parse(detail) as { id: unknown; url: unknown }
			if (typeof id === "number") pending.get(id)?.(typeof url === "string" ? url : null)
		} catch {}
	})

	function ownLink(text: unknown): string | null {
		if (typeof text !== "string") return null
		const link = text.trim()
		if (!/^https?:\/\/\S+$/i.test(link) || !URL.canParse(link)) return null
		const url = new URL(link)
		if (url.pathname.endsWith(".git")) return null
		return shareSite(url.hostname) === site ? link : null
	}

	function shareLink(text: unknown): Promise<string | null> | null {
		const link = ownLink(text)
		if (!link) return null
		return new Promise((resolve) => {
			const id = ++nextId
			const finish = (url: string | null) => {
				pending.delete(id)
				clearTimeout(timer)
				resolve(url)
			}
			const timer = setTimeout(() => finish(null), 3000)
			pending.set(id, finish)
			document.dispatchEvent(new CustomEvent(SHARE_REQUEST_EVENT, { detail: JSON.stringify({ id, url: link }) }))
		})
	}

	async function plainText(items: ClipboardItems): Promise<string | null> {
		const [item, ...rest] = items
		if (!item || rest.length > 0 || !item.types.includes("text/plain")) return null
		if (item.types.some((type) => type.startsWith("image/"))) return null
		return (await item.getType("text/plain")).text()
	}

	async function copyShared(clipboard: Clipboard, url: string): Promise<void> {
		await writeText.call(clipboard, url)
		document.dispatchEvent(new CustomEvent(SHARE_COPIED_EVENT, { detail: url }))
	}

	function selectedText(): string {
		let active = document.activeElement
		while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
		if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
			return active.value.slice(active.selectionStart ?? 0, active.selectionEnd ?? 0)
		}
		return document.getSelection()?.toString() ?? ""
	}

	Clipboard.prototype.writeText = function (this: Clipboard, text: string): Promise<void> {
		const version = ++clipboardVersion
		const shared = shareLink(text)
		if (!shared) return writeText.call(this, text)
		return shared.then((url) => {
			if (version !== clipboardVersion) return
			return url ? copyShared(this, url) : writeText.call(this, text)
		})
	}

	Clipboard.prototype.write = async function (this: Clipboard, items: ClipboardItems): Promise<void> {
		const version = ++clipboardVersion
		const url = await plainText(items)
			.then(shareLink)
			.catch(() => null)
		if (version !== clipboardVersion) return
		return url ? copyShared(this, url) : write.call(this, items)
	}

	DataTransfer.prototype.setData = function (this: DataTransfer, format: string, data: string): void {
		if (copy && /^text(\/plain)?$/i.test(format)) copy.data = data
		setData.call(this, format, data)
	}

	window.addEventListener(
		"copy",
		(event) => {
			clipboardVersion++
			if (copy && !copy.event) {
				copy.event = event
				copy.selection = selectedText()
			}
		},
		true,
	)

	Document.prototype.execCommand = function (this: Document, command: string, showUI?: boolean, value?: string) {
		if (copy || String(command).toLowerCase() !== "copy") return execCommand.call(this, command, showUI, value)
		const current: PageCopy = { selection: "" }
		copy = current
		let copied = false
		try {
			copied = execCommand.call(this, command, showUI, value)
		} finally {
			copy = null
		}
		const text = current.event?.defaultPrevented ? current.data : current.selection
		const version = clipboardVersion
		if (copied) {
			void shareLink(text)?.then((url) => {
				if (url && version === clipboardVersion) return copyShared(navigator.clipboard, url).catch(() => {})
			})
		}
		return copied
	}
}
