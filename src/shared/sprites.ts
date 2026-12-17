// Sprite sheets: the format buddies are animated from (see docs/sprite-format.md).
//
// Stored in pet.json as `sprite`, image in sprites.png. Frames are laid out
// left-to-right, top-to-bottom in a grid of `columns`; each animation lists
// the frame indices it plays.

export type AnimName = "idle" | "walk" | "sit" | "sleep" | "jump" | "fall" | "drag" | "happy";

/**
 * Every action, in the order the AI prompt asks for them. AI frames are whole
 * poses with nothing in between, so they play slowly and blend into each other.
 * (The stage holds idle and sit on their first frame, and steps walk by distance.)
 */
export const ANIMS: { name: AnimName; label: string; fps: number; loop: boolean }[] = [
  { name: "idle", label: "Idle", fps: 1.5, loop: true },
  { name: "walk", label: "Walk", fps: 5, loop: true },
  { name: "sit", label: "Sit", fps: 1, loop: true },
  { name: "sleep", label: "Sleep", fps: 0.8, loop: true },
  { name: "jump", label: "Jump", fps: 5, loop: false },
  { name: "fall", label: "Fall", fps: 3, loop: true },
  { name: "drag", label: "Carried", fps: 2.5, loop: true },
  { name: "happy", label: "Happy", fps: 3, loop: true },
];

/** Settings for an action: the sheet's own, or the defaults above. */
export const animDefaults = (name: AnimName) => ANIMS.find((a) => a.name === name)!;

export interface Animation {
  frames: number[];
  fps: number;
  loop: boolean;
}

export interface SpriteInfo {
  version: 1;
  frameWidth: number;
  frameHeight: number;
  columns: number;
  /** Where the buddy's feet are inside a frame, in px. */
  anchorX: number;
  anchorY: number;
  /** Size of the buddy itself inside a frame, in px (used for scaling). */
  bodyWidth: number;
  bodyHeight: number;
  animations: Partial<Record<AnimName, Animation>>;
}

export interface Sprite {
  image: CanvasImageSource;
  info: SpriteInfo;
}

/** Source rectangle of frame `index` in the sheet. */
export function frameRect(info: SpriteInfo, index: number) {
  return {
    sx: (index % info.columns) * info.frameWidth,
    sy: Math.floor(index / info.columns) * info.frameHeight,
  };
}

// ── Playback ─────────────────────────────────────────────────────────────────

/** Show frame `a`, blended `t` (0..1) of the way into frame `b`. */
export interface FramePick {
  a: number;
  b: number;
  t: number;
}

const smooth = (x: number) => x * x * (3 - 2 * x);

/** Position `u` counts frames; each frame blends into the next over its last `fade`. */
function blendAt(frames: number[], u: number, loop: boolean, fade = 0.35): FramePick {
  const n = frames.length;
  const i = Math.floor(u);
  if (!loop && i >= n - 1) return { a: frames[n - 1], b: frames[n - 1], t: 0 };
  const f = u - i;
  const t = f < 1 - fade ? 0 : smooth((f - (1 - fade)) / fade);
  return { a: frames[i % n], b: frames[(i + 1) % n], t };
}

/**
 * Which frames show `time` seconds into an action. Idle and sit hold their
 * first pose and only now and then show another (a blink, a look around).
 * Pass `step` to drive the position yourself (walking by distance).
 */
export function frameAt(info: SpriteInfo, name: AnimName, time: number, step?: number): FramePick | null {
  const key: AnimName = info.animations[name] ? name : "idle";
  const anim = info.animations[key];
  if (!anim || anim.frames.length === 0) return null;
  const { frames } = anim;
  if (step !== undefined) return blendAt(frames, step, true);
  if ((key === "idle" || key === "sit") && frames.length > 1) {
    const HOLD = key === "idle" ? 2.6 : 3.5;
    const SHOW = 0.9;
    const FADE = 0.25;
    const period = HOLD + SHOW;
    const k = Math.floor(time / period);
    const p = time - k * period;
    const rest = frames[0];
    const other = frames[1 + (k % (frames.length - 1))];
    if (p < HOLD - FADE) return { a: rest, b: rest, t: 0 };
    if (p < HOLD) return { a: rest, b: other, t: smooth((p - (HOLD - FADE)) / FADE) };
    if (p < period - FADE) return { a: other, b: other, t: 0 };
    return { a: other, b: rest, t: smooth((p - (period - FADE)) / FADE) };
  }
  // AI frames are whole poses: never flip through them faster than the defaults.
  const fps = Math.min(anim.fps, animDefaults(key).fps);
  return blendAt(frames, time * fps, anim.loop);
}

/** Draw a pick at (x, y), the frame's top-left, scaled by k. */
export function drawPick(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  info: SpriteInfo,
  pick: FramePick,
  x: number,
  y: number,
  k = 1,
) {
  const base = ctx.globalAlpha;
  const one = (index: number, alpha: number) => {
    if (alpha <= 0.001) return;
    const { sx, sy } = frameRect(info, index);
    ctx.globalAlpha = base * alpha;
    ctx.drawImage(image, sx, sy, info.frameWidth, info.frameHeight, x, y, info.frameWidth * k, info.frameHeight * k);
  };
  if (pick.t === 0 || pick.a === pick.b) one(pick.a, 1);
  else {
    // The old frame fades late, so the buddy never looks see-through mid-blend.
    one(pick.a, 1 - pick.t ** 3);
    one(pick.b, pick.t);
  }
  ctx.globalAlpha = base;
}
