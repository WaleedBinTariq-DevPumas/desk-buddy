// Mirror messages to the terminal running Desk Buddy (dev builds and bug reports).
import { invoke } from "@tauri-apps/api/core";

export function log(...parts: unknown[]) {
  const message = parts
    .map((p) => (p instanceof Error ? `${p.name}: ${p.message}` : typeof p === "string" ? p : JSON.stringify(p)))
    .join(" ");
  console.log(message);
  invoke("log", { message }).catch(() => {});
}

export function logErrors(scope: string) {
  addEventListener("error", (e) => log(`[${scope}] error:`, e.message, `${e.filename}:${e.lineno}`));
  addEventListener("unhandledrejection", (e) => log(`[${scope}] unhandled rejection:`, e.reason));
}
