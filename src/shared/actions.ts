import type { SuppliantConfig } from "../config.defaults"
import type { ActionId } from "./types"

export interface CommandMeta {
	id: string
	title: string
	description: string
	/** Optional action id whose bound keys should be displayed in the palette. */
	action?: ActionId
	/** Explicit shortcut hint when not derived from normalKeymaps. */
	shortcutHint?: string
}

/**
 * Single declarative registry of built-in commands shown in the `:` Command Palette.
 * Adding a new command here automatically exposes it in the palette with its live keymap hint.
 */
export const BUILTIN_COMMANDS: CommandMeta[] = [
	{
		id: "mode.toggleIgnore",
		title: "Toggle Ignore Mode",
		description: "Pass all keys (incl. Esc & WASD) straight to the page",
		shortcutHint: "Alt+i / Ctrl+Esc / <leader>i",
	},
	{
		id: "site.reset",
		title: "Reset Site Storage & Cookies",
		description: "Clear active origin SW, storage, IndexedDB, and cookies",
		action: "site.reset",
	},
	{
		id: "google.switchAccount",
		title: "Switch Google Account on Current Tab",
		description: "Cycle the active Gmail, Calendar, or Drive tab to the next account",
		action: "google.switchAccount",
	},
	{
		id: "tab.close",
		title: "Close Current Tab",
		description: "Close the active tab",
		action: "tab.close",
	},
	{
		id: "tab.restore",
		title: "Reopen Last Closed Tab",
		description: "Restore the most recently closed tab",
		action: "tab.restore",
	},
	{
		id: "tab.duplicate",
		title: "Duplicate Current Tab",
		description: "Open a duplicate of the active tab",
		action: "tab.duplicate",
	},
	{
		id: "tab.pin",
		title: "Toggle Pin Tab",
		description: "Pin or unpin the active tab",
		action: "tab.pin",
	},
	{
		id: "tab.mute",
		title: "Toggle Mute Tab",
		description: "Mute or unmute audio on the active tab",
		action: "tab.mute",
	},
	{
		id: "tab.alternate",
		title: "Switch to Previous Tab (MRU)",
		description: "Jump back to the most recently visited tab",
		action: "tab.alternate",
	},
	{
		id: "nav.reloadHard",
		title: "Hard Reload (Bypass Cache)",
		description: "Reload the active tab bypassing HTTP cache",
		action: "nav.reloadHard",
	},
	{
		id: "extension.reload",
		title: "Reload Suppliant Extension",
		description: "Reload the extension and re-inject into open tabs",
	},
]

export function keysForAction(cfg: SuppliantConfig, action: ActionId): string[] {
	const keys: string[] = []
	for (const [seq, mapped] of Object.entries(cfg.normalKeymaps)) {
		if (mapped === action) keys.push(seq)
	}
	return keys
}
