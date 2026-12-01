import { config } from "../config"
import "../content/index"
import { getCachedTheme, loadOmarchyTheme, themeToCssVars } from "../shared/theme"
import type { BgRequest } from "../shared/types"

function applyRootTheme(): void {
	document.documentElement.style.cssText = themeToCssVars(getCachedTheme())
}

async function syncTheme(): Promise<void> {
	await loadOmarchyTheme()
	applyRootTheme()
}

function renderAccounts(): void {
	const root = document.getElementById("accounts")
	if (!root) return
	const theme = getCachedTheme()
	root.textContent = ""

	for (const acct of config.googleAccounts) {
		const card = document.createElement("div")
		card.className = "card"

		const head = document.createElement("div")
		head.className = "card-head"
		const dot = document.createElement("span")
		dot.className = "dot"
		dot.style.background = String(theme[acct.colorKey] ?? theme.accent)
		const label = document.createElement("strong")
		label.textContent = acct.label
		const email = document.createElement("span")
		email.className = "card-email"
		email.textContent = acct.email
		head.append(dot, label, email)

		const apps = document.createElement("div")
		apps.className = "apps"
		for (const app of config.googleApps) {
			const btn = document.createElement("button")
			btn.type = "button"
			btn.className = "app-btn"
			const name = document.createElement("span")
			name.textContent = app.name
			const kbd = document.createElement("span")
			kbd.className = "kbd"
			kbd.textContent = `SPC ${acct.key}${app.key}`
			btn.append(name, kbd)
			btn.addEventListener("click", () => {
				const req: BgRequest = { type: "google.open", accountKey: acct.key, appKey: app.key }
				void chrome.runtime.sendMessage(req)
			})
			apps.appendChild(btn)
		}

		card.append(head, apps)
		root.appendChild(card)
	}
}

void syncTheme().then(renderAccounts)
window.addEventListener("focus", () => {
	void syncTheme().then(renderAccounts)
})
