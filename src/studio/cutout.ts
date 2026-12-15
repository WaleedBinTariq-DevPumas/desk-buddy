// Turning a photo into a buddy image: background removal (natively, on this
// computer; see src-tauri/src/cutout.rs), trimming, and a sticker outline.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { log } from "../shared/log";

const MAX_INPUT = 1024;
const MAX_OUTPUT = 512;

type Progress = (message: string, fraction?: number) => void;

/** Draw any image onto a canvas, at most MAX_INPUT px on its longest side. */
export function toCanvas(img: CanvasImageSource & { width: number; height: number }): HTMLCanvasElement {
  const scale = Math.min(1, MAX_INPUT / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.width * scale));
  c.height = Math.max(1, Math.round(img.height * scale));
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

/** True if a real share of the image is already transparent (e.g. a PNG sticker). */
export function hasTransparency(canvas: HTMLCanvasElement): boolean {
  const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
  let clear = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 128) clear++;
  return clear / (data.length / 4) > 0.02;
}

/** Returns a new canvas with the background made transparent. */
export async function removeBackground(source: HTMLCanvasElement, onProgress: Progress): Promise<HTMLCanvasElement> {
  onProgress("Getting ready…");
  const unlisten = await listen<{ message: string; fraction: number | null }>("cutout-progress", (e) =>
    onProgress(e.payload.message, e.payload.fraction ?? undefined),
  );
  const t0 = performance.now();
  try {
    const pngBase64 = source.toDataURL("image/png").split(",")[1];
    const maskBase64 = await invoke<string>("remove_background", { pngBase64 });
    log(`[studio] cut-out done in ${((performance.now() - t0) / 1000).toFixed(1)}s`);

    const mask = Uint8Array.from(atob(maskBase64), (c) => c.charCodeAt(0));
    const out = document.createElement("canvas");
    out.width = source.width;
    out.height = source.height;
    const ctx = out.getContext("2d")!;
    ctx.drawImage(source, 0, 0);
    const pixels = ctx.getImageData(0, 0, out.width, out.height);
    for (let i = 0; i < mask.length && i * 4 + 3 < pixels.data.length; i++) {
      pixels.data[i * 4 + 3] = Math.min(pixels.data[i * 4 + 3], mask[i]);
    }
    ctx.putImageData(pixels, 0, 0);
    return out;
  } catch (e) {
    throw new Error(String(e));
  } finally {
    unlisten();
  }
}

/** Crop away transparent edges and shrink to a sensible size. */
export function trim(source: HTMLCanvasElement): HTMLCanvasElement {
  const { width, height } = source;
  const data = source.getContext("2d")!.getImageData(0, 0, width, height).data;
  let x1 = width, y1 = height, x2 = -1, y2 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 24) {
        if (x < x1) x1 = x;
        if (x > x2) x2 = x;
        if (y < y1) y1 = y;
        if (y > y2) y2 = y;
      }
    }
  }
  if (x2 < 0) return source; // nothing visible; leave it alone
  const w = x2 - x1 + 1;
  const h = y2 - y1 + 1;
  const scale = Math.min(1, MAX_OUTPUT / Math.max(w, h));
  const out = document.createElement("canvas");
  out.width = Math.round(w * scale);
  out.height = Math.round(h * scale);
  out.getContext("2d")!.drawImage(source, x1, y1, w, h, 0, 0, out.width, out.height);
  return out;
}

/** A white sticker-style border, so cut-outs read clearly on any wallpaper. */
export function outline(source: HTMLCanvasElement): HTMLCanvasElement {
  const r = Math.max(3, Math.round(Math.max(source.width, source.height) * 0.022));
  const out = document.createElement("canvas");
  out.width = source.width + r * 2;
  out.height = source.height + r * 2;
  const ctx = out.getContext("2d")!;

  const silhouette = document.createElement("canvas");
  silhouette.width = source.width;
  silhouette.height = source.height;
  const s = silhouette.getContext("2d")!;
  s.drawImage(source, 0, 0);
  s.globalCompositeOperation = "source-in";
  s.fillStyle = "#fff";
  s.fillRect(0, 0, source.width, source.height);

  for (let a = 0; a < Math.PI * 2; a += Math.PI / 12) {
    ctx.drawImage(silhouette, r + Math.cos(a) * r, r + Math.sin(a) * r);
  }
  ctx.drawImage(source, r, r);
  return out;
}
