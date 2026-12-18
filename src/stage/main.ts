// The stage: a transparent canvas covering one display, where buddies live.
// Every display has its own stage window; "stage" is the home one, where new
// buddies appear. Buddies walking off an edge that touches another display
// are handed over to that display's stage.

import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Pet, type Carry, type Personality } from "./pet";
import { platformsFrom, type WindowRect, type World } from "./world";
import placeholderUrl from "../assets/placeholder-cat.svg";
import type { Sprite } from "../shared/sprites";
import { EV_DELETED, EV_UPDATED, EV_OUT, EV_RELEASE, EV_SEND_HOME, EV_WHO_IS_OUT, type StoredPet } from "../shared/pets";

const canvas = document.getElementById("stage") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;

const world: World = { width: 0, groundY: 0, platforms: [], doors: { left: [], right: [] } };
const pets: Pet[] = [];
/** Saved buddy for each one on this display, to hand it to another stage. */
const storedById = new Map<string, StoredPet>();

const label = getCurrentWindow().label;
const isHome = label === "stage";

function resize() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(innerWidth * dpr);
  canvas.height = Math.round(innerHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  world.width = innerWidth;
  world.groundY = innerHeight - 2;
  updatePlatforms();
}

// ── Other apps' windows (their tops are floors) ──────────────────────────────

let windows: WindowRect[] = [];
function updatePlatforms() {
  world.platforms = platformsFrom(windows, world.width, world.groundY);
}
listen<WindowRect[]>("windows", (e) => {
  windows = e.payload;
  updatePlatforms();
});
invoke<WindowRect[]>("get_windows").then((w) => {
  windows = w;
  updatePlatforms();
});
addEventListener("resize", resize);
resize();

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

const rand = (min: number, max: number) => min + Math.random() * (max - min);

/** Tell the Studio who's on screen, so it can show Release / Call home. */
function announce() {
  emitTo("studio", EV_OUT, { stage: label, ids: [...new Set(pets.map((p) => p.petId))] }).catch(() => {});
}

function dropIn(pet: Pet) {
  pets.push(pet);
  announce();
}

/** Bring a buddy out, dropping in from the top, or at `at` (its feet). */
async function release(stored: StoredPet, at?: { x: number; y: number }): Promise<Pet | undefined> {
  if (pets.some((p) => p.petId === stored.id)) return; // already out
  const img = await loadImage(stored.image);
  const { meta } = stored;
  // Buddies made from an AI sprite sheet play its frames; photo buddies are animated in code.
  let sprite: Sprite | undefined;
  if (stored.sprites && meta.sprite) sprite = { image: await loadImage(stored.sprites), info: meta.sprite };
  const aspect = sprite ? sprite.info.bodyWidth / sprite.info.bodyHeight : img.naturalWidth / img.naturalHeight;
  const personality: Personality = { energy: meta.energy, sleepiness: meta.sleepiness, speed: meta.speed };
  const x = at?.x ?? rand(meta.size, world.width - meta.size);
  const pet = new Pet(stored.id, img, aspect, meta.size, personality, x, at?.y ?? meta.size, meta.facing, sprite);
  storedById.set(stored.id, stored);
  dropIn(pet);
  return pet;
}

/** New settings for a buddy: if it's out, swap it for the new one right where it stands. */
async function update(stored: StoredPet) {
  const old = pets.find((p) => p.petId === stored.id);
  if (!old) return;
  const at = { x: old.x, y: old.y };
  sendHome(stored.id);
  await release(stored, at);
}

function sendHome(id: string) {
  for (let i = pets.length - 1; i >= 0; i--) if (pets[i].petId === id) pets.splice(i, 1);
  storedById.delete(id);
  announce();
}

async function spawnPlaceholder(at?: { x: number; y: number }): Promise<Pet> {
  const img = await loadImage(placeholderUrl);
  const size = 85;
  const personality: Personality = { energy: 0.6, sleepiness: 0.5, speed: 80 };
  const pet = new Pet("placeholder", img, img.naturalWidth / img.naturalHeight, size, personality, at?.x ?? world.width / 2, at?.y ?? size);
  dropIn(pet);
  return pet;
}

// ── Other displays ───────────────────────────────────────────────────────────

/** A display's work area in global logical pixels, and its stage's label. */
interface Screen {
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
let screens: Screen[] = [];
/** This display, as last seen (kept after it's unplugged, to evacuate from). */
let mine: Screen | undefined;
const me = () => (mine = screens.find((s) => s.label === label) ?? mine);

/** Where other displays touch our left and right edges. */
function updateDoors() {
  const self = me();
  world.doors = { left: [], right: [] };
  if (!self) return;
  for (const s of screens) {
    if (s.label === self.label) continue;
    const y1 = Math.max(self.y, s.y) - self.y;
    const y2 = Math.min(self.y + self.h, s.y + s.h) - self.y;
    if (y2 - y1 < 40) continue;
    if (Math.abs(s.x + s.w - self.x) <= 2) world.doors.left.push([y1, y2]);
    if (Math.abs(self.x + self.w - s.x) <= 2) world.doors.right.push([y1, y2]);
  }
}
listen<Screen[]>("screens", (e) => {
  screens = e.payload;
  updateDoors();
});
invoke<Screen[]>("get_screens").then((s) => {
  if (!screens.length) screens = s;
  updateDoors();
});

interface Arrival {
  stored: StoredPet | null; // null: the placeholder cat
  /** Feet position in global logical pixels. */
  gx: number;
  gy: number;
  carry: Carry;
}
const EV_ARRIVE = "pet-arrive";

/** Hand a buddy to the stage of the display under (gx, gy), or `to`. */
function handOver(pet: Pet, to?: string): boolean {
  const self = me();
  if (!self) return false;
  const gx = self.x + pet.x;
  const gy = self.y + pet.y;
  const target =
    screens.find((s) => s.label === to) ??
    screens.find((s) => s.label !== self.label && gx >= s.x && gx < s.x + s.w && gy >= s.y && gy <= s.y + s.h + 4);
  if (!target || target.label === self.label) return false;
  const stored = pet.petId === "placeholder" ? null : storedById.get(pet.petId);
  if (stored === undefined) return false;
  const arrival: Arrival = { stored, gx, gy, carry: pet.carry() };
  pets.splice(pets.indexOf(pet), 1);
  storedById.delete(pet.petId);
  emitTo(target.label, EV_ARRIVE, arrival).catch(() => {});
  announce();
  return true;
}

listen<Arrival>(EV_ARRIVE, async (e) => {
  const { stored, gx, gy, carry } = e.payload;
  const self = me();
  let x = gx - (self?.x ?? 0);
  let y = gy - (self?.y ?? 0);
  // Not actually on this display (it was unplugged): drop in from the top.
  const lost = x < -50 || x > world.width + 50 || y < -50 || y > world.groundY + 50;
  if (lost) {
    x = rand(100, Math.max(101, world.width - 100));
    y = 100;
  }
  const pet = stored ? await release(stored, { x, y }) : await spawnPlaceholder({ x, y });
  if (pet && !lost) pet.resume({ ...carry, x, y }, world);
});

// This display went away: everyone moves to the home display.
listen("evacuate", () => {
  for (const pet of [...pets]) handOver(pet, "stage");
  pets.length = 0;
  announce();
});

/**
 * On launch saved buddies stay home: the person releases whoever they like
 * from the Studio. The very first time, a placeholder cat shows what it does.
 */
async function start() {
  const saved = await invoke<StoredPet[]>("list_pets").catch(() => [] as StoredPet[]);
  if (saved.length === 0) {
    await spawnPlaceholder();
    invoke("open_studio"); // first run: invite them to make a buddy
  }
}

// ── Dragging ─────────────────────────────────────────────────────────────────

const DRAG_THRESHOLD = 5;

interface Press {
  pet: Pet;
  startX: number;
  startY: number;
  offX: number; // pointer offset from the buddy's feet
  offY: number;
  dragging: boolean;
  samples: { x: number; y: number; t: number }[];
}
let press: Press | null = null;

canvas.addEventListener("pointerdown", (e) => {
  // Topmost (last drawn) buddy wins.
  const pet = [...pets].reverse().find((p) => p.contains(e.clientX, e.clientY));
  if (!pet) return;
  canvas.setPointerCapture(e.pointerId);
  press = {
    pet,
    startX: e.clientX,
    startY: e.clientY,
    offX: e.clientX - pet.x,
    offY: e.clientY - pet.y,
    dragging: false,
    samples: [{ x: e.clientX, y: e.clientY, t: performance.now() }],
  };
  // Keep clicks enabled even if the pointer outruns the buddy.
  invoke("set_dragging", { dragging: true });
});

canvas.addEventListener("pointermove", (e) => {
  if (!press) return;
  const now = performance.now();
  press.samples.push({ x: e.clientX, y: e.clientY, t: now });
  press.samples = press.samples.filter((s) => now - s.t < 100);

  if (!press.dragging) {
    if (Math.hypot(e.clientX - press.startX, e.clientY - press.startY) < DRAG_THRESHOLD) return;
    press.dragging = true;
    press.pet.grab();
    canvas.classList.add("grabbing");
    // Bring to front.
    pets.splice(pets.indexOf(press.pet), 1);
    pets.push(press.pet);
  }
  press.pet.dragTo(e.clientX - press.offX, e.clientY - press.offY, velocity(press).vx);
});

function velocity(p: Press) {
  const s = p.samples;
  if (s.length < 2) return { vx: 0, vy: 0 };
  const a = s[0];
  const b = s[s.length - 1];
  const dt = Math.max((b.t - a.t) / 1000, 0.008);
  return { vx: (b.x - a.x) / dt, vy: (b.y - a.y) / dt };
}

function endPress() {
  if (!press) return;
  if (press.dragging) {
    const v = velocity(press);
    press.pet.release(v.vx, v.vy);
  } else {
    press.pet.pet();
  }
  press = null;
  canvas.classList.remove("grabbing");
  invoke("set_dragging", { dragging: false });
}
canvas.addEventListener("pointerup", endPress);
canvas.addEventListener("pointercancel", endPress);

// ── Tell the native side where buddies are, so it can enable clicks there ───

let lastRects = "";
function syncHitRects() {
  const rects = pets.map((p) => p.bounds(6));
  const key = JSON.stringify(rects.map((r) => [r.x, r.y, r.w, r.h].map(Math.round)));
  if (key === lastRects) return;
  lastRects = key;
  invoke("set_hit_rects", { rects });
}
setInterval(syncHitRects, 40);

// ── Tray menu events ─────────────────────────────────────────────────────────

listen<StoredPet>(EV_RELEASE, (e) => {
  if (isHome) release(e.payload);
});
listen<string>(EV_SEND_HOME, (e) => sendHome(e.payload));
listen<string>(EV_DELETED, (e) => sendHome(e.payload));
listen<StoredPet>(EV_UPDATED, (e) => update(e.payload));
listen(EV_WHO_IS_OUT, () => announce());
listen("wake-all", () => pets.forEach((p) => p.wake()));
listen("clear-buddies", () => {
  pets.length = 0;
  storedById.clear();
  announce();
});

// ── Main loop ────────────────────────────────────────────────────────────────

let last = performance.now();
function frame(now: number) {
  const dt = Math.min((now - last) / 1000, 1 / 20); // avoid huge steps after sleep
  last = now;

  ctx.clearRect(0, 0, world.width, innerHeight);
  for (const pet of [...pets]) {
    pet.update(dt, world);
    // Walked or thrown off the edge into another display?
    const outside = pet.x < 0 || pet.x > world.width;
    if (outside && press?.pet !== pet && handOver(pet)) continue;
    if (outside && press?.pet !== pet) pet.x = Math.max(0, Math.min(world.width, pet.x)); // nowhere to go
    pet.draw(ctx, world);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

if (isHome) start();
else announce();
