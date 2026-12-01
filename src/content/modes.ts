import type { Mode } from "../shared/types"

export interface ModeDefinition {
	/** Default badge shown while in this mode (null = no badge). */
	badge: string | null
	badgeTone?: "accent" | "warn"
	/** Whether focusin/focusout may automatically switch between normal and insert. */
	switchOnFocus: boolean
	onEnter?: () => void
	onExit?: () => void
}

export class ModeManager {
	private current: Mode = "normal"
	private locked = false

	constructor(
		private readonly defs: Record<Mode, ModeDefinition>,
		private readonly onBadge: (label: string | null, tone?: "accent" | "warn") => void,
	) {}

	get mode(): Mode {
		return this.current
	}

	get isLocked(): boolean {
		return this.locked
	}

	canSwitchOnFocus(): boolean {
		return this.defs[this.current].switchOnFocus
	}

	enter(next: Mode, opts?: { lock?: boolean }): void {
		const lock = opts?.lock ?? false
		if (this.current === next && this.locked === lock) {
			this.syncBadge()
			return
		}
		if (this.current !== next) {
			this.defs[this.current].onExit?.()
			this.current = next
			this.locked = lock
			this.defs[next].onEnter?.()
		} else {
			this.locked = lock
		}
		this.syncBadge()
	}

	/**
	 * Sync mode with editable element focus, respecting `switchOnFocus` and manual insert lock.
	 */
	syncWithEditableFocus(isEditable: boolean): void {
		if (!this.canSwitchOnFocus()) return
		if (isEditable) {
			if (this.current !== "insert") this.enter("insert", { lock: false })
		} else if (this.current === "insert" && !this.locked) {
			this.enter("normal")
		}
	}

	syncBadge(): void {
		const def = this.defs[this.current]
		this.onBadge(def.badge, def.badgeTone)
	}
}
