// The world buddies live in: the screen floor plus the visible top edges of
// other apps' windows.

/** A window from the native side, in stage-local CSS pixels. */
export interface WindowRect {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A horizontal surface a buddy can stand on. */
export interface Platform {
  /** Window id, or 0 for the screen floor. */
  id: number;
  x1: number;
  x2: number;
  y: number;
  /** The window's left edge, so buddies can ride along when it moves. */
  wx: number;
}

export interface World {
  width: number;
  groundY: number;
  platforms: Platform[];
  /**
   * Stretches of the left and right screen edges (y ranges, stage-local)
   * where another display touches this one: buddies walk through there.
   */
  doors: { left: [number, number][]; right: [number, number][] };
}

/** Can a buddy whose feet are at `y` go through this side of the screen? */
export function door(world: World, side: -1 | 1, y: number): boolean {
  const spans = side < 0 ? world.doors.left : world.doors.right;
  return spans.some(([y1, y2]) => y > y1 + 20 && y <= y2 + 2);
}

export const GROUND_ID = 0;

export function ground(world: World): Platform {
  return { id: GROUND_ID, x1: 0, x2: world.width, y: world.groundY, wx: 0 };
}

/** Every surface, floor included. */
export function surfaces(world: World): Platform[] {
  return [ground(world), ...world.platforms];
}

const MIN_TOP = 50; // ignore windows whose top is hidden under the screen top
const MIN_WIDTH = 40;

/**
 * Turn windows (front to back) into platforms. A window's top edge is only
 * walkable where no window in front of it covers that edge.
 */
export function platformsFrom(windows: WindowRect[], width: number, groundY: number): Platform[] {
  const out: Platform[] = [];
  windows.forEach((win, i) => {
    const y = win.y;
    if (y < MIN_TOP || y > groundY - 30) return;

    let segments: [number, number][] = [[Math.max(0, win.x), Math.min(width, win.x + win.w)]];
    for (let j = 0; j < i; j++) {
      const front = windows[j];
      if (front.y <= y + 2 && front.y + front.h > y) {
        segments = subtract(segments, front.x, front.x + front.w);
      }
    }
    for (const [x1, x2] of segments) {
      if (x2 - x1 >= MIN_WIDTH) out.push({ id: win.id, x1, x2, y, wx: win.x });
    }
  });
  return out;
}

function subtract(segments: [number, number][], a: number, b: number): [number, number][] {
  const out: [number, number][] = [];
  for (const [x1, x2] of segments) {
    if (b <= x1 || a >= x2) {
      out.push([x1, x2]);
      continue;
    }
    if (a > x1) out.push([x1, a]);
    if (b < x2) out.push([b, x2]);
  }
  return out;
}
