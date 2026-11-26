export { cn } from "cn"

/** macOS uses ⌘ where Windows and Linux use Ctrl. */
export const isMac = typeof window !== "undefined" && window.gargantua?.platform === "darwin"
export const MOD = isMac ? "⌘" : "Ctrl"
export const modKey = (e: KeyboardEvent) => (isMac ? e.metaKey : e.ctrlKey)
