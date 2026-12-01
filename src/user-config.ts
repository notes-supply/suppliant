import type { SuppliantConfigOverride } from "./config.defaults"

// Default empty stub used by tests/typecheck and fresh clones.
// At build time, `build.ts` swaps this import for `$XDG_CONFIG_HOME/suppliant/config.ts` when present.
const userConfig: SuppliantConfigOverride = {}
export default userConfig
