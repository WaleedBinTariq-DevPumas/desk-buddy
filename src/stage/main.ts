// The stage: a transparent canvas covering the screen, where buddies live.

import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { Pet, type Personality } from "./pet";
import { platformsFrom, type WindowRect, type World } from "./world";
import placeholderUrl from "../assets/placeholder-cat.svg";
import type { Sprite } from "../shared/sprites";
import { EV_DELETED, EV_UPDATED, EV_OUT, EV_RELEASE, EV_SEND_HOME, EV_WHO_IS_OUT, type StoredPet } from "../shared/pets";

const canvas = document.getElementById("stage") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;

const world: World = { width: 0, groundY: 0, platforms: [] };
const pets: Pet[] = [];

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
  emitTo("studio", EV_OUT, [...new Set(pets.map((p) => p.petId))]).catch(() => {});
}

function dropIn(pet: Pet) {
  pets.push(pet);
  announce();
}

/** Bring a buddy out, dropping in from the top, or at `at` (its feet). */
async function release(stored: StoredPet, at?: { x: number; y: number }) {
  if (pets.some((p) => p.petId === stored.id)) return; // already out
  const img = await loadImage(stored.image);
  const { meta } = stored;
  // Buddies made from an AI sprite sheet play its frames; photo buddies are animated in code.
  let sprite: Sprite | undefined;
  if (stored.sprites && meta.sprite) sprite = { image: await loadImage(stored.sprites), info: meta.sprite };
  const aspect = sprite ? sprite.info.bodyWidth / sprite.info.bodyHeight : img.naturalWidth / img.naturalHeight;
  const personality: Personality = { energy: meta.energy, sleepiness: meta.sleepiness, speed: meta.speed };
  const x = at?.x ?? rand(meta.size, world.width - meta.size);
  dropIn(new Pet(stored.id, img, aspect, meta.size, personality, x, at?.y ?? meta.size, meta.facing, sprite));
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
  announce();
}

async function spawnPlaceholder() {
  const img = await loadImage(placeholderUrl);
  const size = 85;
  const personality: Personality = { energy: 0.6, sleepiness: 0.5, speed: 80 };
  dropIn(new Pet("placeholder", img, img.naturalWidth / img.naturalHeight, size, personality, world.width / 2, size));
}

/** On launch: bring out saved buddies, or the placeholder cat if there are none yet. */
async function start() {
  const saved = await invoke<StoredPet[]>("list_pets").catch(() => [] as StoredPet[]);
  if (saved.length === 0) {
    await spawnPlaceholder();
    invoke("open_studio"); // first run: invite them to make a buddy
    return;
  }
  for (const stored of saved.slice(-4)) await release(stored);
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

listen<StoredPet>(EV_RELEASE, (e) => release(e.payload));
listen<string>(EV_SEND_HOME, (e) => sendHome(e.payload));
listen<string>(EV_DELETED, (e) => sendHome(e.payload));
listen<StoredPet>(EV_UPDATED, (e) => update(e.payload));
listen(EV_WHO_IS_OUT, () => announce());
listen("wake-all", () => pets.forEach((p) => p.wake()));
listen("clear-buddies", () => {
  pets.length = 0;
  announce();
});

// ── Main loop ────────────────────────────────────────────────────────────────

let last = performance.now();
function frame(now: number) {
  const dt = Math.min((now - last) / 1000, 1 / 20); // avoid huge steps after sleep
  last = now;

  ctx.clearRect(0, 0, world.width, innerHeight);
  for (const pet of pets) {
    pet.update(dt, world);
    pet.draw(ctx, world);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

start();
