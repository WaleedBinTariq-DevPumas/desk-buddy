// A buddy: one image brought to life with a mood machine, simple physics and
// squash-and-stretch. Nothing here depends on what the image is, so the same
// code animates a cat, a dog or a coffee mug.

export type Mood = "idle" | "walk" | "sit" | "sleep" | "jump" | "fall" | "dragged";

export interface Personality {
  /** 0..1 — how often it walks and jumps instead of resting. */
  energy: number;
  /** 0..1 — how readily it sits down and falls asleep. */
  sleepiness: number;
  /** Walking speed in px/s. */
  speed: number;
}

import { GROUND_ID, door, ground, surfaces, type Platform, type World } from "./world";
import { drawPick, frameAt, type AnimName, type FramePick, type Sprite } from "../shared/sprites";

/** A buddy's motion, handed from one display's stage to the next. */
export interface Carry {
  x: number;
  y: number;
  vx: number;
  vy: number;
  dir: 1 | -1;
  walking: boolean;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  text: string;
  size: number;
  color: string;
}

const GRAVITY = 2400; // px/s²
const MAX_THROW = 2600; // px/s
const BOUNCE_MIN_SPEED = 700; // landings faster than this bounce
const SPRING_K = 420;
const SPRING_DAMP = 16;

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Pick a key from weighted options. */
function pick<T extends string>(weights: Partial<Record<T, number>>): T {
  const entries = Object.entries(weights) as [T, number][];
  const total = entries.reduce((sum, [, w]) => sum + Math.max(0, w), 0);
  let r = Math.random() * total;
  for (const [key, w] of entries) {
    r -= Math.max(0, w);
    if (r <= 0) return key;
  }
  return entries[0][0];
}

export class Pet {
  // Position is the point between the feet (bottom-centre of the image).
  x: number;
  y: number;
  vx = 0;
  vy = 0;
  dir: 1 | -1 = 1;
  onGround = false;

  /** What we're standing on: a window id, or GROUND_ID. */
  private supportId = GROUND_ID;
  /** Left edge of that window last frame, to ride along when it moves. */
  private lastWx = 0;
  /** This walk ends by stepping off the edge instead of turning around. */
  private walkOff = false;

  mood: Mood = "fall";
  /** Seconds left of looking happy after being petted. */
  private happyTime = 0;
  private moodTime = 0;
  private moodLength = 0;
  private jumped = false;

  readonly width: number;
  readonly height: number;

  private squash = 0; // >0 stretched tall, <0 squashed flat
  private squashVel = 0;
  private squashTarget = 0;
  private tilt = 0;
  private clock = Math.random() * 10;
  /** How far we've walked, in px: walk frames step with it, so feet don't slide. */
  private walked = 0;
  private zzzTimer = 0;
  private particles: Particle[] = [];

  constructor(
    /** Saved buddy id (or "placeholder"). */
    readonly petId: string,
    private readonly image: CanvasImageSource,
    imageAspect: number, // width / height
    size: number, // on-screen height in px
    readonly personality: Personality,
    x: number,
    y: number,
    /** 1 if the image faces right, -1 if it faces left. */
    private readonly facing: 1 | -1 = 1,
    /** Frame-by-frame animation; without one, the image is animated in code. */
    private readonly sprite?: Sprite,
  ) {
    this.height = size;
    this.width = size * imageAspect;
    this.x = x;
    this.y = y;
    this.dir = Math.random() < 0.5 ? 1 : -1;
  }

  // ── Interaction ──────────────────────────────────────────────────────────

  bounds(pad = 0): Rect {
    return {
      x: this.x - this.width / 2 - pad,
      y: this.y - this.height - pad,
      w: this.width + pad * 2,
      h: this.height + pad * 2,
    };
  }

  contains(px: number, py: number): boolean {
    const b = this.bounds(4);
    return px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h;
  }

  grab() {
    this.setMood("dragged");
    this.onGround = false;
    this.vx = this.vy = 0;
    this.kick(0.18); // a little "whoa!" stretch
  }

  dragTo(x: number, y: number, vx: number) {
    this.x = x;
    this.y = y;
    // Dangle: lean against the direction of motion.
    this.tilt += (clamp(-vx * 0.00035, -0.45, 0.45) - this.tilt) * 0.25;
  }

  release(vx: number, vy: number) {
    this.vx = clamp(vx, -MAX_THROW, MAX_THROW);
    this.vy = clamp(vy, -MAX_THROW, MAX_THROW);
    if (Math.abs(this.vx) > 40) this.dir = this.vx > 0 ? 1 : -1;
    this.setMood("fall");
  }

  /** Clicked without dragging: hearts and a happy hop. */
  pet() {
    this.happyTime = 2.5;
    for (let i = 0; i < 5; i++) {
      this.emit("♥", rand(16, 26), "#ff6b8b", rand(-60, 60), rand(-160, -90), 1.1);
    }
    if (this.mood === "sleep") this.setMood("idle");
    if (this.onGround) {
      this.vy = -420;
      this.onGround = false;
      this.setMood("fall");
    }
  }

  /** Startled awake: a little jump, then carry on. */
  wake() {
    if (this.mood !== "sleep" && this.mood !== "sit") return;
    this.emit("!", 24, "#f08a4b", 0, -120, 0.9);
    this.vy = -520;
    this.onGround = false;
    this.setMood("fall");
  }

  // ── Moving to another display ────────────────────────────────────────────

  /** What another stage needs to carry on where this one left off. */
  carry(): Carry {
    return { x: this.x, y: this.y, vx: this.vx, vy: this.vy, dir: this.dir, walking: this.onGround && this.mood === "walk" };
  }

  /** Arrive from another display (x, y already in this stage's pixels). */
  resume(c: Carry, world: World) {
    this.x = c.x;
    this.y = c.y;
    this.dir = c.dir;
    this.vx = c.vx;
    this.vy = c.vy;
    if (c.walking && Math.abs(c.y - world.groundY) < 2) {
      // Same floor height: keep walking in.
      this.y = world.groundY;
      this.onGround = true;
      this.supportId = GROUND_ID;
      this.walkOff = false;
      this.setMood("walk");
      this.moodLength = Math.max(this.moodLength, 2.5); // get clear of the edge
    } else {
      // A different floor height (or thrown across): fall or land here.
      if (c.walking) this.vx = c.dir * this.personality.speed;
      this.y = Math.min(c.y, world.groundY);
      this.onGround = false;
      this.setMood("fall");
    }
  }

  // ── Simulation ───────────────────────────────────────────────────────────

  update(dt: number, world: World) {
    this.clock += dt;
    this.happyTime = Math.max(0, this.happyTime - dt);
    this.moodTime += dt;
    this.squashTarget = 0;

    if (this.mood === "dragged") {
      this.squashTarget = 0.12;
    } else if (!this.onGround) {
      this.fly(dt, world);
    } else {
      this.tilt *= 0.8;
      this.behave(dt, world);
    }

    // Squash-and-stretch spring.
    this.squashVel += (this.squashTarget - this.squash) * SPRING_K * dt;
    this.squashVel *= Math.exp(-SPRING_DAMP * dt);
    this.squash = clamp(this.squash + this.squashVel * dt, -0.45, 0.45);

    this.updateParticles(dt);
  }

  private fly(dt: number, world: World) {
    const prevY = this.y;
    this.vy += GRAVITY * dt;
    this.x += this.vx * dt;
    this.y += this.vy * dt;

    // Stretch along the direction of travel, lean into horizontal motion.
    this.squashTarget = clamp(Math.abs(this.vy) / 4000, 0, 0.22);
    this.tilt += (clamp(this.vx * 0.0002, -0.35, 0.35) - this.tilt) * 0.15;

    // Walls bounce, except where another display touches this edge.
    const half = this.width / 2;
    if (this.x < half && !door(world, -1, this.y)) {
      this.x = half;
      this.vx = Math.abs(this.vx) * 0.5;
      this.kick(-0.15);
    } else if (this.x > world.width - half && !door(world, 1, this.y)) {
      this.x = world.width - half;
      this.vx = -Math.abs(this.vx) * 0.5;
      this.kick(-0.15);
    }
    // Ceiling.
    if (this.y - this.height < 0) {
      this.y = this.height;
      this.vy = Math.abs(this.vy) * 0.3;
    }

    // Landing: the first surface crossed on the way down (window tops or floor).
    if (this.vy <= 0) return;
    let land: Platform | null = null;
    for (const p of surfaces(world)) {
      if (this.x < p.x1 || this.x > p.x2) continue;
      if (prevY <= p.y + 1 && this.y >= p.y && (!land || p.y < land.y)) land = p;
    }
    if (!land && this.y >= world.groundY) land = ground(world); // never fall out of the screen
    if (land) {
      this.y = land.y;
      this.supportId = land.id;
      this.lastWx = land.wx;
      const impact = this.vy;
      this.kick(-clamp(impact / 2600, 0.05, 0.4));
      if (impact > BOUNCE_MIN_SPEED) {
        this.vy = -impact * 0.32;
        this.vx *= 0.6;
      } else {
        this.vy = 0;
        this.vx = 0;
        this.onGround = true;
        this.tilt = 0;
        this.setMood(impact > 400 ? "sit" : "idle"); // a hard landing needs a moment
      }
    }
  }

  private behave(dt: number, world: World) {
    const support = this.findSupport(world);
    if (!support) {
      // The window under us moved or closed (or we walked off the edge).
      this.onGround = false;
      this.vy = 0;
      this.vx = this.mood === "walk" ? this.dir * this.personality.speed : 0;
      this.setMood("fall");
      return;
    }
    // Ride along when the window is dragged sideways; stay on its top edge.
    if (support.id !== GROUND_ID) this.x += support.wx - this.lastWx;
    this.lastWx = support.wx;
    this.y = support.y;

    const half = this.width / 2;
    switch (this.mood) {
      case "walk": {
        this.x += this.dir * this.personality.speed * dt;
        this.walked += this.personality.speed * dt;
        const onWindow = support.id !== GROUND_ID;
        // On a window, walk until the centre reaches the edge; on the floor, the
        // screen edge, unless another display is there to walk onto.
        const lo = onWindow ? Math.max(support.x1, half) : door(world, -1, this.y) ? -Infinity : half;
        const hi = onWindow
          ? Math.min(support.x2, world.width - half)
          : door(world, 1, this.y) ? Infinity : world.width - half;
        const offScreen = this.x < half || this.x > world.width - half;
        if (this.x < lo || this.x > hi) {
          if (onWindow && this.walkOff && !offScreen) break; // step off: we'll fall next frame
          this.x = clamp(this.x, lo, hi);
          this.dir = this.x <= lo ? 1 : -1;
        }
        break;
      }
      case "jump": {
        // Crouch, then spring.
        if (!this.jumped) {
          this.squashTarget = -0.28;
          if (this.moodTime > 0.22) {
            this.jumped = true;
            this.launch(world);
            return;
          }
        }
        break;
      }
      case "sleep": {
        this.zzzTimer -= dt;
        if (this.zzzTimer <= 0) {
          this.zzzTimer = 1.1;
          const side = this.dir * this.width * 0.3;
          this.emit("z", rand(14, 22), "#7a8bb8", rand(10, 30) * this.dir, -40, 2.2, this.x + side, this.y - this.height * 0.85);
        }
        break;
      }
    }

    if (this.moodTime >= this.moodLength) this.nextMood(world);
  }

  /** The surface we're standing on, if it's still there under our feet. */
  private findSupport(world: World): Platform | null {
    if (this.supportId === GROUND_ID) return ground(world);
    for (const p of world.platforms) {
      if (p.id !== this.supportId) continue;
      const x = this.x + (p.wx - this.lastWx);
      if (x >= p.x1 - 1 && x <= p.x2 + 1) return p;
    }
    return null;
  }

  /** Surfaces worth jumping to: up onto windows, or down from one. */
  private jumpTargets(world: World): Platform[] {
    return surfaces(world).filter((p) => {
      if (p.id === this.supportId) return false;
      const rise = this.y - p.y;
      if (rise < -600 || rise > 380 || Math.abs(rise) < 30) return false;
      const gap = this.x < p.x1 ? p.x1 - this.x : this.x > p.x2 ? this.x - p.x2 : 0;
      return gap <= 320 && p.x2 - p.x1 >= this.width * 0.6;
    });
  }

  private launch(world: World) {
    this.onGround = false;
    this.kick(0.3);
    const targets = this.jumpTargets(world);
    if (targets.length && Math.random() < 0.8) {
      // Aim: solve the throw so we come down on the target's top edge.
      const p = targets[Math.floor(Math.random() * targets.length)];
      const margin = Math.min(30, (p.x2 - p.x1) / 3);
      const tx = rand(p.x1 + margin, p.x2 - margin);
      const rise = this.y - p.y;
      const apex = Math.max(rise, 0) + rand(35, 70);
      this.vy = -Math.sqrt(2 * GRAVITY * apex);
      const time = -this.vy / GRAVITY + Math.sqrt((2 * (apex - rise)) / GRAVITY);
      this.vx = (tx - this.x) / time;
      if (Math.abs(this.vx) > 20) this.dir = this.vx > 0 ? 1 : -1;
    } else {
      this.vy = -rand(650, 950);
      this.vx = this.dir * rand(120, 260);
    }
    this.setMood("fall");
  }

  private nextMood(world: World) {
    const { energy: e, sleepiness: s } = this.personality;
    // Somewhere to climb nearby makes jumping more tempting.
    const climb = this.jumpTargets(world).length ? 0.35 : 0;
    let next: Mood;
    switch (this.mood) {
      case "sleep":
        next = pick<Mood>({ idle: 1, sit: 0.4 });
        break;
      case "sit":
        next = pick<Mood>({ sleep: s * 1.4, idle: 1, walk: e * 0.6 });
        break;
      default:
        next = pick<Mood>({ walk: 0.5 + e, idle: 0.8, sit: 0.2 + s * 0.6, jump: e * 0.35 + climb });
    }
    if (next === "walk") {
      if (Math.random() < 0.45) this.dir = this.dir === 1 ? -1 : 1;
      this.walkOff = Math.random() < 0.2 + e * 0.2;
    }
    this.setMood(next);
  }

  private setMood(mood: Mood) {
    this.mood = mood;
    this.moodTime = 0;
    this.jumped = false;
    this.zzzTimer = 0.6;
    const lengths: Record<Mood, [number, number]> = {
      idle: [1.5, 4],
      walk: [2, 6],
      sit: [3, 7],
      sleep: [7, 16],
      jump: [1, 1],
      fall: [0, 0],
      dragged: [0, 0],
    };
    const [min, max] = lengths[mood];
    this.moodLength = rand(min, max);
  }

  private kick(amount: number) {
    this.squashVel += amount * 14;
  }

  // ── Particles (hearts, Zzz) ──────────────────────────────────────────────

  private emit(
    text: string,
    size: number,
    color: string,
    vx: number,
    vy: number,
    life: number,
    x = this.x + rand(-10, 10),
    y = this.y - this.height,
  ) {
    this.particles.push({ x, y, vx, vy, life, maxLife: life, text, size, color });
  }

  private updateParticles(dt: number) {
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= Math.exp(-1.5 * dt);
    }
    this.particles = this.particles.filter((p) => p.life > 0);
  }

  /** Walk position in frames: one full cycle per stride of about a body length. */
  private walkStep(frames: number): number {
    return this.walked / ((this.width * 1.1) / frames);
  }

  /** Which frames (and how far blended) fit what we're doing now. */
  private currentFrame(): FramePick | null {
    const { info } = this.sprite!;
    const { animations } = info;
    let name: AnimName = "idle";
    let pinned: number | null = null; // hold one frame instead of playing
    switch (this.mood) {
      case "walk":
      case "sit":
      case "sleep":
      case "idle":
        name = this.mood;
        break;
      case "jump":
        name = "jump";
        pinned = 0; // crouching before take-off
        break;
      case "fall":
        if (this.vy < 0) {
          name = "jump";
          pinned = 1;
        } else name = "fall";
        break;
      case "dragged":
        name = "drag";
        break;
    }
    // Just petted and back on its feet: a happy wiggle, if the sheet has one.
    if (this.happyTime > 0 && this.onGround && this.mood !== "dragged" && animations.happy) name = "happy";
    const anim = animations[name];
    if (pinned !== null && anim?.frames.length) {
      const f = anim.frames[Math.min(pinned, anim.frames.length - 1)];
      return { a: f, b: f, t: 0 };
    }
    if (name === "walk" && anim?.frames.length) return frameAt(info, name, 0, this.walkStep(anim.frames.length));
    return frameAt(info, name, this.moodTime);
  }

  private drawFrame(ctx: CanvasRenderingContext2D) {
    const { image, info } = this.sprite!;
    const pick = this.currentFrame();
    if (!pick) return;
    const k = this.height / info.bodyHeight;
    drawPick(ctx, image, info, pick, -info.anchorX * k, -info.anchorY * k, k);
  }

  /** The highest surface at or below our feet. */
  private floorBelow(world: World): number {
    let y = world.groundY;
    for (const p of world.platforms) {
      if (this.x >= p.x1 && this.x <= p.x2 && p.y >= this.y - 1 && p.y < y) y = p.y;
    }
    return y;
  }

  // ── Drawing ──────────────────────────────────────────────────────────────

  draw(ctx: CanvasRenderingContext2D, world: World) {
    const t = this.clock;
    let breath = 0;
    let bob = 0;
    let wobble = 0;
    let baseX = 1;
    let baseY = 1;

    if (this.sprite) {
      // The frames do the moving; a little breathing and a step bob keep them alive.
      if (this.mood === "idle" || this.mood === "sit" || this.mood === "sleep") {
        breath = Math.sin(t * (this.mood === "sleep" ? 1.6 : 2.6)) * 0.012;
      } else if (this.mood === "walk") {
        const n = this.sprite.info.animations.walk?.frames.length ?? 4;
        bob = -Math.abs(Math.sin(this.walkStep(n) * Math.PI)) * this.height * 0.025;
      }
    } else switch (this.mood) {
      case "idle":
        breath = Math.sin(t * 3) * 0.02;
        break;
      case "walk":
        wobble = Math.sin(t * 13) * 0.07;
        bob = -Math.abs(Math.sin(t * 13)) * 5;
        break;
      case "sit":
        baseY = 0.9;
        baseX = 1.05;
        breath = Math.sin(t * 2.6) * 0.02;
        break;
      case "sleep":
        baseY = 0.8;
        baseX = 1.1;
        breath = Math.sin(t * 1.5) * 0.04;
        break;
    }

    const sy = baseY * (1 + this.squash + breath);
    const sx = baseX * (1 - this.squash * 0.6 - breath * 0.5);

    // Ground shadow, smaller the higher the buddy is.
    const floorY = this.floorBelow(world);
    const lift = Math.max(0, floorY - this.y);
    const shadowScale = 1 - Math.min(lift / 500, 0.75);
    ctx.save();
    ctx.globalAlpha = 0.18 * shadowScale;
    ctx.fillStyle = "#000";
    ctx.beginPath();
    ctx.ellipse(this.x, floorY - 2, this.width * 0.38 * shadowScale, 6 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // The buddy, anchored at its feet.
    ctx.save();
    ctx.translate(this.x, this.y + bob);
    ctx.rotate(this.tilt + wobble);
    ctx.scale(this.dir * this.facing * sx, sy);
    if (this.sprite) this.drawFrame(ctx);
    else ctx.drawImage(this.image, -this.width / 2, -this.height, this.width, this.height);
    ctx.restore();

    // Particles.
    for (const p of this.particles) {
      const a = clamp(p.life / p.maxLife, 0, 1);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      ctx.font = `bold ${p.size * (1.2 - a * 0.2)}px ui-rounded, system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText(p.text, p.x, p.y);
      ctx.restore();
    }
  }
}
