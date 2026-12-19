export function shorten(input: string): string | undefined
export function resolve_input(input: string): string | undefined
export function destination(path: string, userAgent: string): string | undefined
export function initSync(module: { module: BufferSource | WebAssembly.Module }): unknown
export default function init(module_or_path?: {
	module_or_path: string | URL | Request | Response | BufferSource | WebAssembly.Module
}): Promise<unknown>
