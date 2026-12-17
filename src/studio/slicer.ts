// Turning an AI-made sprite sheet (any layout, any flat background) into
// buddy frames: key out the background, find each drawing, group them into
// actions, and lay them out on a clean grid in our format.

import { ANIMS, type AnimName, type Animation, type SpriteInfo } from "../shared/sprites";

const MAX_SHEET = 2048; // longest side we work at
const FRAME_BODY = 220; // tallest drawing is scaled to about this many px
const PAD = 6; // px around each frame

export interface Box {
  x1: number;
  y1: number;
  x2: number; // exclusive
  y2: number;
  area: number; // solid pixels
  /** Left out of its action (clicked off in the Studio). */
  off?: boolean;
}

/** A run of frames that belong to one action, in reading order. */
export interface Group {
  frames: Box[];
  /** The action it plays, or null if none is chosen (it's left out). */
  anim: AnimName | null;
  /** Chosen not to be used. */
  skip?: boolean;
}

export interface Sliced {
  /** The sheet with its background removed. */
  keyed: HTMLCanvasElement;
  groups: Group[];
}

const canvas = (w: number, h: number) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
};

// ── Background ───────────────────────────────────────────────────────────────

/** The background colour: the median of the pixels along the border. */
function borderColor(d: Uint8ClampedArray, w: number, h: number): [number, number, number] {
  const r: number[] = [], g: number[] = [], b: number[] = [];
  const take = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    r.push(d[i]);
    g.push(d[i + 1]);
    b.push(d[i + 2]);
  };
  for (let x = 0; x < w; x += 2) {
    take(x, 0);
    take(x, h - 1);
  }
  for (let y = 0; y < h; y += 2) {
    take(0, y);
    take(w - 1, y);
  }
  const med = (a: number[]) => a.sort((p, q) => p - q)[a.length >> 1];
  return [med(r), med(g), med(b)];
}

/**
 * Make the background transparent. Pixels close to the background colour
 * that are connected to the edge go; so do pockets of nearly exactly that
 * colour (between legs, inside a curled tail). Edges fade softly.
 */
function keyBackground(src: HTMLCanvasElement, shadows = true): HTMLCanvasElement {
  const { width: w, height: h } = src;
  const out = canvas(w, h);
  const ctx = out.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const [br, bg, bb] = borderColor(d, w, h);

  // Distance of each pixel from the background colour.
  const dist = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const dr = d[i * 4] - br, dg = d[i * 4 + 1] - bg, db = d[i * 4 + 2] - bb;
    dist[i] = Math.sqrt(dr * dr + dg * dg + db * db);
  }
  const NEAR = 34; // surely background
  const FAR = 95; // surely the buddy

  // Shadows and floor marks are the background colour, only darker: the same
  // tint (colour minus its grey level), at least half as strong. Grey or white
  // fur has no tint, so it never matches.
  const bm = (br + bg + bb) / 3;
  const tr = br - bm, tg = bg - bm, tb = bb - bm;
  const tintLen = Math.hypot(tr, tg, tb);
  const tinted = new Uint8Array(w * h);
  if (shadows && tintLen > 25) {
    for (let i = 0; i < w * h; i++) {
      const m = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
      const pr = d[i * 4] - m, pg = d[i * 4 + 1] - m, pb = d[i * 4 + 2] - m;
      const len = Math.hypot(pr, pg, pb);
      if (len > tintLen * 0.5 && (pr * tr + pg * tg + pb * tb) / (len * tintLen) > 0.93) tinted[i] = 1;
    }
  }

  // Flood from the edges through anything that could be background.
  const bgMask = new Uint8Array(w * h);
  const stack: number[] = [];
  const seed = (i: number) => {
    if (!bgMask[i] && (dist[i] < FAR || tinted[i])) {
      bgMask[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < w; x++) {
    seed(x);
    seed((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    seed(y * w);
    seed(y * w + w - 1);
  }
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    if (x > 0) seed(i - 1);
    if (x < w - 1) seed(i + 1);
    if (i >= w) seed(i - w);
    if (i < w * (h - 1)) seed(i + w);
  }

  for (let i = 0; i < w * h; i++) {
    const t = dist[i];
    let a = 255;
    if (bgMask[i]) a = t <= NEAR || tinted[i] ? 0 : Math.round(((t - NEAR) / (FAR - NEAR)) * 255);
    else if (t < NEAR * 0.6 || (tinted[i] && t < FAR)) a = 0; // an enclosed pocket of background
    if (a < 255 && a > 0) {
      // Take the background tint back out of soft edge pixels.
      const k = a / 255;
      d[i * 4] = clampByte((d[i * 4] - br * (1 - k)) / k);
      d[i * 4 + 1] = clampByte((d[i * 4 + 1] - bg * (1 - k)) / k);
      d[i * 4 + 2] = clampByte((d[i * 4 + 2] - bb * (1 - k)) / k);
    }
    d[i * 4 + 3] = Math.min(d[i * 4 + 3], a);
  }

  // Spill: a coloured background tints the drawing's outer few pixels. Near
  // the edge only (green eyes stay green), cap the background's strongest
  // channel at the level of the other two.
  if (tintLen > 25) {
    const c = tr >= tg && tr >= tb ? 0 : tg >= tb ? 1 : 2;
    const band = edgeBand(d, w, h, 3);
    for (let i = 0; i < w * h; i++) {
      if (!band[i]) continue;
      // Darker bits of background colour stuck to the edge (between paws) go too.
      const m = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
      const pr = d[i * 4] - m, pg = d[i * 4 + 1] - m, pb = d[i * 4 + 2] - m;
      const len = Math.hypot(pr, pg, pb);
      if (len > tintLen * 0.15 && (pr * tr + pg * tg + pb * tb) / (len * tintLen) > 0.93) {
        d[i * 4 + 3] = 0;
        continue;
      }
      const cap = Math.max(d[i * 4 + ((c + 1) % 3)], d[i * 4 + ((c + 2) % 3)]);
      if (d[i * 4 + c] > cap) d[i * 4 + c] = cap;
    }
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

/** Visible pixels within `r` px of a see-through one. */
function edgeBand(d: Uint8ClampedArray, w: number, h: number, r: number): Uint8Array {
  let near = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) near[i] = d[i * 4 + 3] < 128 ? 1 : 0;
  for (let pass = 0; pass < r; pass++) {
    const next = near.slice();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (near[i]) continue;
        if ((x > 0 && near[i - 1]) || (x < w - 1 && near[i + 1]) || (y > 0 && near[i - w]) || (y < h - 1 && near[i + w])) next[i] = 1;
      }
    }
    near = next;
  }
  for (let i = 0; i < w * h; i++) if (d[i * 4 + 3] === 0) near[i] = 0;
  return near;
}

const clampByte = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

// ── Finding the drawings ─────────────────────────────────────────────────────

/** Connected blobs of solid pixels; pieces a few px apart count as one. */
function findBlobs(keyed: HTMLCanvasElement): { blobs: Box[]; fill: Map<Box, number> } {
  const { width: w, height: h } = keyed;
  const d = keyed.getContext("2d")!.getImageData(0, 0, w, h).data;
  // Work on a grid of 3x3 cells: faster, and it bridges hairline gaps.
  const C = 3;
  const gw = Math.ceil(w / C), gh = Math.ceil(h / C);
  const solid = new Uint32Array(gw * gh); // solid pixels per cell
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > 128) solid[Math.floor(y / C) * gw + Math.floor(x / C)]++;
    }
  }
  const label = new Int32Array(gw * gh).fill(-1);
  const blobs: Box[] = [];
  const cells: number[] = [];
  const R = 2; // join cells this many apart
  for (let start = 0; start < gw * gh; start++) {
    if (!solid[start] || label[start] >= 0) continue;
    const id = blobs.length;
    const box: Box = { x1: gw, y1: gh, x2: 0, y2: 0, area: 0 };
    label[start] = id;
    const stack = [start];
    while (stack.length) {
      const i = stack.pop()!;
      cells.push(i);
      const cx = i % gw, cy = (i / gw) | 0;
      box.area += solid[i];
      if (cx < box.x1) box.x1 = cx;
      if (cy < box.y1) box.y1 = cy;
      if (cx + 1 > box.x2) box.x2 = cx + 1;
      if (cy + 1 > box.y2) box.y2 = cy + 1;
      for (let yy = Math.max(0, cy - R); yy <= Math.min(gh - 1, cy + R); yy++) {
        for (let xx = Math.max(0, cx - R); xx <= Math.min(gw - 1, cx + R); xx++) {
          const j = yy * gw + xx;
          if (solid[j] && label[j] < 0) {
            label[j] = id;
            stack.push(j);
          }
        }
      }
    }
    blobs.push(box);
  }
  // Back to pixels.
  const fill = new Map<Box, number>();
  for (const b of blobs) {
    b.x1 *= C;
    b.y1 *= C;
    b.x2 = Math.min(w, b.x2 * C);
    b.y2 = Math.min(h, b.y2 * C);
    fill.set(b, b.area / ((b.x2 - b.x1) * (b.y2 - b.y1)));
  }
  return { blobs, fill };
}

const width = (b: Box) => b.x2 - b.x1;
const height = (b: Box) => b.y2 - b.y1;
const cx = (b: Box) => (b.x1 + b.x2) / 2;
const cy = (b: Box) => (b.y1 + b.y2) / 2;
const median = (a: number[]) => [...a].sort((p, q) => p - q)[a.length >> 1] ?? 0;

/** A name tag: a wide, nearly solid rounded rectangle. */
const isLabel = (b: Box, fill: number) => fill > 0.8 && width(b) > height(b) * 1.8;

/** Slice a sheet into groups of frames, guessing which action each group is. */
export function sliceSheet(source: CanvasImageSource & { width: number; height: number }): Sliced {
  const scale = Math.min(1, MAX_SHEET / Math.max(source.width, source.height));
  const src = canvas(Math.round(source.width * scale), Math.round(source.height * scale));
  src.getContext("2d")!.drawImage(source, 0, 0, src.width, src.height);
  const keyed = keyBackground(src);

  // Name tags are often tinted like the background, so the shadow rule removes
  // them; look for them on a plain keying pass.
  const plain = findBlobs(keyBackground(src, false));
  const labels = plain.blobs.filter((b) => isLabel(b, plain.fill.get(b)!));
  const overlapsLabel = (b: Box) =>
    labels.some((l) => Math.min(b.x2, l.x2) - Math.max(b.x1, l.x1) > width(b) * 0.5 && Math.min(b.y2, l.y2) - Math.max(b.y1, l.y1) > height(b) * 0.5);
  // Drawings are the big blobs; small ones are effects (Zzz, hearts, "!").
  const { blobs } = findBlobs(keyed);
  const candidates = blobs.filter((b) => !overlapsLabel(b));
  const big = median(
    candidates
      .map((b) => b.area)
      .sort((p, q) => q - p)
      .slice(0, Math.max(1, candidates.length >> 1)),
  );
  const frames = candidates.filter((b) => b.area > big * 0.18);
  if (frames.length === 0) return { keyed, groups: [] };

  // Rows: frames whose vertical spans mostly overlap.
  frames.sort((a, b) => cy(a) - cy(b));
  const rows: Box[][] = [];
  for (const f of frames) {
    const row = rows.find((r) => {
      const top = Math.min(...r.map((b) => b.y1));
      const bottom = Math.max(...r.map((b) => b.y2));
      const overlap = Math.min(bottom, f.y2) - Math.max(top, f.y1);
      return overlap > Math.min(height(f), bottom - top) * 0.45;
    });
    if (row) row.push(f);
    else rows.push([f]);
  }
  rows.sort((a, b) => median(a.map(cy)) - median(b.map(cy)));

  // Within a row, split where a name tag starts a new section, or at a gap much
  // wider than the others.
  const groups: Group[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x1 - b.x1);
    const top = Math.min(...row.map((b) => b.y1));
    const rowH = Math.max(...row.map((b) => b.y2)) - top;
    const tags = labels
      .filter((l) => cy(l) < top + rowH * 0.3 && cy(l) > top - rowH * 0.8)
      .map((l) => l.x1)
      .sort((a, b) => a - b);
    const gaps = row.slice(1).map((b, i) => b.x1 - row[i].x2);
    const usual = median(gaps);
    let current: Box[] = [row[0]];
    for (let i = 1; i < row.length; i++) {
      const prev = row[i - 1], f = row[i];
      const tagBetween = tags.some((t) => t > cx(prev) && t <= cx(f) + width(f) * 0.25);
      const wideGap = gaps.length > 2 && gaps[i - 1] > Math.max(usual * 2.5, keyed.width * 0.025);
      if (tagBetween || (tags.length === 0 && wideGap)) {
        groups.push({ frames: current, anim: null });
        current = [];
      }
      current.push(f);
    }
    groups.push({ frames: current, anim: null });
  }

  // Our prompt asks for the actions in ANIMS order, one per row; only trust
  // that order when the sheet has exactly that many rows. Otherwise the person
  // chooses, with lying-down rows (all frames much wider than tall) set to sleep.
  if (groups.length === ANIMS.length) groups.forEach((g, i) => (g.anim = ANIMS[i].name));
  else {
    const lying = groups.find((g) => g.frames.every((b) => width(b) > height(b) * 1.4));
    if (lying) lying.anim = "sleep";
  }
  return { keyed, groups };
}

/**
 * Rows from a buddy's saved sheet (one action per row, see buildSheet), so its
 * actions can be changed later. Each frame becomes a box around its drawing.
 */
export function fromSaved(sheet: CanvasImageSource & { width: number; height: number }, info: SpriteInfo): Sliced {
  const keyed = canvas(sheet.width, sheet.height);
  const ctx = keyed.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(sheet, 0, 0);
  const d = ctx.getImageData(0, 0, keyed.width, keyed.height).data;
  const boxAround = (index: number): Box | null => {
    const fx = (index % info.columns) * info.frameWidth;
    const fy = Math.floor(index / info.columns) * info.frameHeight;
    const box: Box = { x1: Infinity, y1: Infinity, x2: -1, y2: -1, area: 0 };
    for (let y = fy; y < fy + info.frameHeight && y < keyed.height; y++) {
      for (let x = fx; x < fx + info.frameWidth && x < keyed.width; x++) {
        if (d[(y * keyed.width + x) * 4 + 3] > 24) {
          box.area++;
          if (x < box.x1) box.x1 = x;
          if (y < box.y1) box.y1 = y;
          if (x + 1 > box.x2) box.x2 = x + 1;
          if (y + 1 > box.y2) box.y2 = y + 1;
        }
      }
    }
    return box.area ? box : null;
  };
  const groups: Group[] = [];
  for (const a of ANIMS) {
    const anim = info.animations[a.name];
    if (!anim) continue;
    const frames = anim.frames.map(boxAround).filter((b): b is Box => b !== null);
    if (frames.length) groups.push({ frames, anim: a.name });
  }
  return { keyed, groups };
}

// ── Lining frames up ─────────────────────────────────────────────────────────

interface Mask {
  cols: number;
  rows: number;
  on: Uint8Array; // row 0 is the bottom (frames stand on one ground line)
}

/** A coarse silhouette of a frame, one cell per `cell` px. */
function maskOf(keyed: HTMLCanvasElement, b: Box, cell: number): Mask {
  const d = keyed.getContext("2d")!.getImageData(b.x1, b.y1, width(b), height(b)).data;
  const cols = Math.ceil(width(b) / cell);
  const rows = Math.ceil(height(b) / cell);
  const on = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    const y = Math.min(height(b) - 1, height(b) - 1 - Math.floor((r + 0.5) * cell));
    if (y < 0) continue;
    for (let c = 0; c < cols; c++) {
      const x = Math.min(width(b) - 1, Math.floor((c + 0.5) * cell));
      on[r * cols + c] = d[(y * width(b) + x) * 4 + 3] > 128 ? 1 : 0;
    }
  }
  return { cols, rows, on };
}

/** How many cells to slide `m` right so it overlaps `ref` most (ties: the smaller slide). */
function bestShift(ref: Mask, m: Mask): number {
  const reach = Math.ceil(Math.max(ref.cols, m.cols) / 2);
  const rows = Math.min(ref.rows, m.rows);
  let best = 0;
  let bestScore = -1;
  for (let dx = -reach; dx <= reach; dx++) {
    let score = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < m.cols; c++) {
        const rc = c + dx;
        if (rc >= 0 && rc < ref.cols && m.on[r * m.cols + c] && ref.on[r * ref.cols + rc]) score++;
      }
    }
    if (score > bestScore || (score === bestScore && Math.abs(dx) < Math.abs(best))) {
      best = dx;
      bestScore = score;
    }
  }
  return best;
}

// ── Building the sheet ───────────────────────────────────────────────────────

/** Lay the chosen groups out on a clean grid: one row per action, feet aligned. */
export function buildSheet(sliced: Sliced): { sheet: HTMLCanvasElement; info: SpriteInfo; cover: HTMLCanvasElement } | null {
  const used = sliced.groups.filter((g) => g.anim && g.frames.length > 0);
  // A later group for the same action is left out.
  const byAnim = new Map<AnimName, Box[]>();
  for (const g of used) {
    const on = g.frames.filter((b) => !b.off);
    if (on.length && !byAnim.has(g.anim!)) byAnim.set(g.anim!, on);
  }
  if (byAnim.size === 0) return null;

  const all = [...byAnim.values()].flat();
  // One scale for the whole sheet: the AI drew everything at roughly the same size.
  const k = Math.min(1, FRAME_BODY / Math.max(...all.map(height)));

  // Where each frame's left edge goes, relative to the feet (source px). The
  // first frame of an action is centred; the others are slid sideways to
  // overlap it best, so the body stays put while legs and tail move.
  const cell = Math.max(2, Math.round(Math.max(...all.map(height)) / 48));
  const masks = new Map(all.map((b) => [b, maskOf(sliced.keyed, b, cell)]));
  const left = new Map<Box, number>();
  for (const frames of byAnim.values()) {
    const ref = frames[0];
    left.set(ref, -width(ref) / 2);
    for (const b of frames.slice(1)) left.set(b, -width(ref) / 2 + bestShift(masks.get(ref)!, masks.get(b)!) * cell);
  }
  const half = Math.max(...all.map((b) => Math.max(-left.get(b)!, left.get(b)! + width(b))));
  const fw = Math.ceil(half * 2 * k) + PAD * 2;
  const fh = Math.ceil(Math.max(...all.map(height)) * k) + PAD * 2;
  const columns = Math.max(...[...byAnim.values()].map((f) => f.length));
  const order = ANIMS.filter((a) => byAnim.has(a.name));

  const sheet = canvas(fw * columns, fh * order.length);
  const ctx = sheet.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  const animations: Partial<Record<AnimName, Animation>> = {};
  order.forEach((a, row) => {
    const frames = byAnim.get(a.name)!;
    animations[a.name] = { frames: frames.map((_, i) => row * columns + i), fps: a.fps, loop: a.loop };
    frames.forEach((b, i) => {
      const w = width(b) * k, h = height(b) * k;
      // Lined up with the action's first frame, standing on the frame's ground line.
      const x = i * fw + fw / 2 + left.get(b)! * k;
      const y = row * fh + fh - PAD - h;
      ctx.drawImage(sliced.keyed, b.x1, b.y1, width(b), height(b), x, y, w, h);
    });
  });

  // The buddy's "size" is its idle pose (or whatever comes first).
  const rest = byAnim.get("idle") ?? byAnim.get("sit") ?? byAnim.get("walk") ?? all;
  const bodyWidth = Math.round(median(rest.map(width)) * k);
  const bodyHeight = Math.round(median(rest.map(height)) * k);

  // A still image for the gallery and the tray: the first resting frame.
  const first = rest[0];
  const cover = canvas(Math.round(width(first) * k), Math.round(height(first) * k));
  cover.getContext("2d")!.drawImage(sliced.keyed, first.x1, first.y1, width(first), height(first), 0, 0, cover.width, cover.height);

  const info: SpriteInfo = {
    version: 1,
    frameWidth: fw,
    frameHeight: fh,
    columns,
    anchorX: fw / 2,
    anchorY: fh - PAD,
    bodyWidth,
    bodyHeight,
    animations,
  };
  return { sheet, info, cover };
}

/** A small picture of one frame, for choosing its row's action. */
export function thumbnail(sliced: Sliced, b: Box, size = 44): HTMLCanvasElement {
  const k = Math.min(size / width(b), size / height(b));
  const c = canvas(size, size);
  c.getContext("2d")!.drawImage(
    sliced.keyed,
    b.x1,
    b.y1,
    width(b),
    height(b),
    (size - width(b) * k) / 2,
    (size - height(b) * k) / 2,
    width(b) * k,
    height(b) * k,
  );
  return c;
}
