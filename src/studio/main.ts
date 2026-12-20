// Desk Buddy Studio: a photo or an AI-made sprite sheet in, a buddy out.

import { invoke } from "@tauri-apps/api/core";
import { emit, emitTo, listen } from "@tauri-apps/api/event";
import {
  EV_DELETED,
  EV_OUT,
  EV_RELEASE,
  EV_SEND_HOME,
  EV_UPDATED,
  EV_WHO_IS_OUT,
  PRESETS,
  type PetMeta,
  type PresetName,
  type StoredPet,
} from "../shared/pets";
import { hasTransparency, outline, removeBackground, toCanvas, trim } from "./cutout";
import { ANIMS, drawPick, frameAt, type AnimName, type SpriteInfo } from "../shared/sprites";
import { buildSheet, fromSaved, sliceSheet, thumbnail, type Sliced } from "./slicer";
import { AI_PROMPT } from "./prompt";
import { log, logErrors } from "../shared/log";

logErrors("studio");

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const drop = $<HTMLDivElement>("drop");
const fileInput = $<HTMLInputElement>("file");
const preview = $<HTMLCanvasElement>("preview");
const empty = $<HTMLDivElement>("empty");
const status = $<HTMLDivElement>("status");
const statusText = $<HTMLSpanElement>("status-text");
const statusBar = $<HTMLDivElement>("status-bar");
const form = $<HTMLFormElement>("form");
const nameInput = $<HTMLInputElement>("name");
const sizeInput = $<HTMLInputElement>("size");
const sizeValue = $<HTMLElement>("size-value");
const removeBg = $<HTMLInputElement>("remove-bg");
const sticker = $<HTMLInputElement>("sticker");
const releaseBtn = $<HTMLButtonElement>("release");
const errorText = $<HTMLParagraphElement>("error");
const grid = $<HTMLDivElement>("grid");
const gridEmpty = $<HTMLParagraphElement>("grid-empty");

// ── State ────────────────────────────────────────────────────────────────────

type Mode = "photo" | "ai";
let mode: Mode = "photo";

let source: HTMLCanvasElement | null = null; // the photo, resized
let cutout: HTMLCanvasElement | null = null; // cached background removal
let result: HTMLCanvasElement | null = null; // the still image that will be saved
let sliced: Sliced | null = null; // an AI sheet, cut into frames
let sprite: { sheet: CanvasImageSource; info: SpriteInfo } | null = null; // frames built from it
let editing: StoredPet | null = null; // a saved buddy whose settings are open
let playing: AnimName = "walk";
let facing: 1 | -1 = 1;
let preset: PresetName = "chill";
let busy = false;
let out = new Set<string>();

// ── Status / errors ──────────────────────────────────────────────────────────

function showStatus(message: string | null, fraction?: number) {
  status.hidden = message === null;
  statusText.textContent = message ?? "";
  statusBar.parentElement!.hidden = fraction === undefined;
  statusBar.style.width = `${Math.round((fraction ?? 0) * 100)}%`;
}

function showError(message: string | null) {
  errorText.hidden = message === null;
  errorText.textContent = message ?? "";
}

function refreshButton() {
  const choosing = !document.getElementById("rows-panel")!.hidden;
  releaseBtn.disabled = busy || (!result && !editing) || choosing;
  releaseBtn.textContent = editing ? "Save changes" : "Release buddy";
}

// ── Loading a photo ──────────────────────────────────────────────────────────

/** A name from a file name, unless it's a camera's "IMG_1234". */
function guessName(file: File) {
  if (nameInput.value) return;
  const base = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
  nameInput.value = /^(img|image|photo|screenshot|dsc|pxl)\b/i.test(base) ? "" : base.slice(0, 24);
}

async function loadFile(file: File) {
  if (busy) return;
  if (/\.buddy$/i.test(file.name)) return importBuddy(file);
  if (editing) stopEdit(); // a new picture means a new buddy
  const isImage = file.type.startsWith("image/") || /\.(heic|heif|png|jpe?g|gif|webp|bmp|tiff?)$/i.test(file.name);
  if (!isImage) {
    showError("That doesn't look like an image.");
    return;
  }
  showError(null);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch (e) {
    log("[studio] couldn't decode", file.name, file.type, e);
    showError("Couldn't open that image. Try a PNG, JPEG or HEIC.");
    return;
  }
  if (mode === "ai") {
    loadSheet(bitmap);
    bitmap.close();
    return;
  }
  source = toCanvas(bitmap);
  bitmap.close();
  cutout = null;
  facing = 1;
  preview.classList.remove("flipped");
  // Already transparent (a sticker or PNG cut-out)? No need to remove anything.
  removeBg.checked = !hasTransparency(source);
  guessName(file);
  await render();
}

// ── Animated preview ─────────────────────────────────────────────────────────

const animBar = $<HTMLDivElement>("anims");
let playStart = performance.now();

function play(name: AnimName) {
  playing = name;
  playStart = performance.now();
  for (const b of animBar.querySelectorAll<HTMLButtonElement>("button")) b.classList.toggle("on", b.dataset.anim === name);
}

/** One button per action the sheet has. */
function showAnimButtons(info: SpriteInfo) {
  const have = ANIMS.filter((a) => info.animations[a.name]);
  const edit = document.createElement("button");
  edit.type = "button";
  edit.className = "edit";
  edit.textContent = "✎ Actions";
  edit.addEventListener("click", showRows);
  animBar.replaceChildren(
    ...have.map((a) => {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.anim = a.name;
      b.textContent = a.label;
      return b;
    }),
    ...(sliced ? [edit] : []),
  );
  animBar.hidden = have.length === 0;
  if (!info.animations[playing]) playing = have.find((a) => a.name === "walk")?.name ?? have[0]?.name ?? "idle";
  play(playing);
}
animBar.addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-anim]");
  if (btn) play(btn.dataset.anim as AnimName);
});

/** Show the buddy at the size it will be on the desk, so the Size slider visibly works. */
function sizePreview() {
  const size = Number(sizeInput.value);
  // With frames, `size` is the body's height; a photo buddy is the whole image.
  const h = sprite ? (sprite.info.frameHeight * size) / sprite.info.bodyHeight : size;
  const css = `${Math.round(h)}px`;
  if (preview.style.height !== css) preview.style.height = css;
}

function animate(now: number) {
  requestAnimationFrame(animate);
  sizePreview();
  if (!sprite) return;
  const { sheet, info } = sprite;
  const time = (now - playStart) / 1000;
  // Jump doesn't loop on its own; replay it every couple of seconds here.
  const pick = frameAt(info, playing, playing === "jump" ? time % 2 : time);
  if (!pick) return;
  if (preview.width !== info.frameWidth || preview.height !== info.frameHeight) {
    preview.width = info.frameWidth;
    preview.height = info.frameHeight;
  }
  const ctx = preview.getContext("2d")!;
  ctx.clearRect(0, 0, preview.width, preview.height);
  drawPick(ctx, sheet, info, pick, 0, 0);
}
requestAnimationFrame(animate);

function show(img: HTMLCanvasElement) {
  sprite = null;
  animBar.hidden = true;
  preview.width = img.width;
  preview.height = img.height;
  const ctx = preview.getContext("2d")!;
  ctx.clearRect(0, 0, img.width, img.height);
  ctx.drawImage(img, 0, 0);
  preview.hidden = false;
  empty.hidden = true;
}

async function render() {
  if (!source) return;
  busy = true;
  refreshButton();
  show(source); // the photo right away, while the cut-out runs
  try {
    let img = source;
    if (removeBg.checked) {
      cutout ??= await removeBackground(source, showStatus);
      img = cutout;
    }
    img = trim(img);
    if (sticker.checked) img = outline(img);
    result = img;
    show(img);
    showStatus(null);
  } catch (e) {
    log("[studio] render failed:", e);
    showStatus(null);
    showError(`Background removal failed: ${e instanceof Error ? e.message : e}. Untick “Remove background” to use the photo as is.`);
  } finally {
    busy = false;
    refreshButton();
  }
}

for (const b of document.querySelectorAll<HTMLButtonElement>(".browse")) b.addEventListener("click", () => fileInput.click());
drop.addEventListener("click", (e) => {
  if (!result && !editing && e.target === drop) fileInput.click();
});
fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  if (file) loadFile(file);
  fileInput.value = "";
});
drop.addEventListener("dragover", (e) => {
  e.preventDefault();
  drop.classList.add("over");
});
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => {
  e.preventDefault();
  drop.classList.remove("over");
  const file = e.dataTransfer?.files?.[0];
  if (file) loadFile(file);
});
// Paste an image from the clipboard.
addEventListener("paste", (e) => {
  const file = [...(e.clipboardData?.files ?? [])][0];
  if (file) loadFile(file);
});

// ── AI sprite sheets ─────────────────────────────────────────────────────────

const aiEmpty = $<HTMLDivElement>("ai-empty");
const rowsPanel = $<HTMLDivElement>("rows-panel");
const rowsList = $<HTMLDivElement>("rows");
const rowsDone = $<HTMLButtonElement>("rows-done");
const copyBtn = $<HTMLButtonElement>("copy-prompt");
$<HTMLTextAreaElement>("prompt-text").value = AI_PROMPT;

function setMode(next: Mode) {
  if (busy) return;
  mode = next;
  for (const b of $<HTMLDivElement>("tabs").querySelectorAll<HTMLButtonElement>("button")) {
    b.classList.toggle("on", b.dataset.mode === next);
  }
  for (const el of document.querySelectorAll<HTMLElement>(".photo-only")) el.hidden = next !== "photo";
  showError(null);
  reset();
  refreshButton();
}
$<HTMLDivElement>("tabs").addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-mode]");
  if (btn) setMode(btn.dataset.mode as Mode);
});

copyBtn.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(AI_PROMPT);
    copyBtn.textContent = "Copied ✓";
    copyBtn.classList.add("done");
    setTimeout(() => {
      copyBtn.textContent = "Copy prompt";
      copyBtn.classList.remove("done");
    }, 2500);
  } catch (e) {
    log("[studio] clipboard failed:", e);
    showError("Couldn't copy. Open “Show prompt” and copy it from there.");
  }
});

// ── One click: OpenAI draws the sheet, with the user's own key ───────────────

const keyForm = $<HTMLDivElement>("key-form");
const drawForm = $<HTMLDivElement>("draw-form");
const apiKey = $<HTMLInputElement>("api-key");
const saveKeyBtn = $<HTMLButtonElement>("save-key");
const qualitySel = $<HTMLSelectElement>("quality");
const aiPhoto = $<HTMLInputElement>("ai-photo");

async function refreshKey() {
  const has = await invoke<boolean>("has_api_key").catch(() => false);
  keyForm.hidden = has;
  drawForm.hidden = !has;
}
refreshKey();

async function saveKey() {
  if (!apiKey.value.trim() || saveKeyBtn.disabled) return;
  saveKeyBtn.disabled = true;
  saveKeyBtn.textContent = "Checking…";
  showError(null);
  try {
    await invoke("set_api_key", { key: apiKey.value });
    apiKey.value = "";
    await refreshKey();
  } catch (e) {
    showError(String(e));
  } finally {
    saveKeyBtn.disabled = false;
    saveKeyBtn.textContent = "Save key";
  }
}
saveKeyBtn.addEventListener("click", saveKey);
apiKey.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    saveKey();
  }
});
$<HTMLButtonElement>("coffee").addEventListener("click", () => invoke("open_link", { name: "coffee" }));
$<HTMLButtonElement>("get-key").addEventListener("click", () => invoke("open_link", { name: "openai-keys" }));
$<HTMLButtonElement>("forget-key").addEventListener("click", async () => {
  await invoke("forget_api_key").catch((e) => showError(String(e)));
  await refreshKey();
});
$<HTMLButtonElement>("draw-photo").addEventListener("click", () => aiPhoto.click());
aiPhoto.addEventListener("change", () => {
  const file = aiPhoto.files?.[0];
  aiPhoto.value = "";
  if (file) drawFromPhoto(file);
});

async function drawFromPhoto(file: File) {
  if (busy) return;
  if (editing) stopEdit();
  showError(null);
  let photo: string;
  try {
    const bitmap = await createImageBitmap(file);
    const k = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bitmap.width * k);
    c.height = Math.round(bitmap.height * k);
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#fff"; // transparent PNGs become JPEG-safe
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bitmap, 0, 0, c.width, c.height);
    bitmap.close();
    photo = c.toDataURL("image/jpeg", 0.92).split(",")[1];
  } catch (e) {
    log("[studio] couldn't decode", file.name, e);
    showError("Couldn't open that image. Try a PNG, JPEG or HEIC.");
    return;
  }
  guessName(file);
  busy = true;
  refreshButton();
  aiEmpty.hidden = true;
  const started = performance.now();
  const tick = () => {
    const s = Math.round((performance.now() - started) / 1000);
    showStatus(`Drawing your sprite sheet… ${s}s (usually 1–2 minutes)`, Math.min(0.95, s / 100));
  };
  tick();
  const timer = setInterval(tick, 500);
  let sheet: ImageBitmap | null = null;
  try {
    const png = await invoke<string>("draw_sheet", {
      photoBase64: photo,
      mime: "image/jpeg",
      prompt: AI_PROMPT,
      quality: qualitySel.value,
    });
    sheet = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
  } catch (e) {
    showError(String(e));
  } finally {
    clearInterval(timer);
    showStatus(null);
    busy = false;
  }
  if (sheet) {
    loadSheet(sheet);
    sheet.close();
  }
  if (!sliced) aiEmpty.hidden = false;
  refreshButton();
}

function loadSheet(bitmap: ImageBitmap) {
  sliced = sliceSheet(bitmap);
  log(`[studio] sheet ${bitmap.width}x${bitmap.height}: ${sliced.groups.length} rows, ${sliced.groups.map((g) => g.frames.length).join("/")} frames`);
  if (sliced.groups.length === 0) {
    sliced = null;
    showError("Couldn't find any drawings in that image. Is the background one flat colour?");
    return;
  }
  facing = 1;
  preview.classList.remove("flipped");
  aiEmpty.hidden = true;
  rebuild();
  // A sheet in our prompt's layout is already sorted; anything else, ask.
  if (sliced.groups.some((g) => !g.anim)) showRows();
}

/** The "which action is each row?" panel: every row's frames, and a choice. */
function showRows() {
  if (!sliced) return;
  const s = sliced;
  const selects: HTMLSelectElement[] = [];
  const sync = () => {
    s.groups.forEach((g, i) => {
      selects[i].value = g.skip ? "skip" : (g.anim ?? "");
      selects[i].classList.toggle("unset", !g.anim && !g.skip);
    });
    rowsDone.disabled = !s.groups.some((g) => g.anim);
  };
  rowsList.replaceChildren(
    ...s.groups.map((g) => {
      const row = document.createElement("div");
      row.className = "row";
      const select = document.createElement("select");
      select.add(new Option("Choose…", ""));
      for (const a of ANIMS) select.add(new Option(a.label, a.name));
      select.add(new Option("Don't use", "skip"));
      select.addEventListener("change", () => {
        const pick = select.value === "skip" || !select.value ? null : (select.value as AnimName);
        // One row per action: taking an action away from another row frees it.
        if (pick) for (const other of s.groups) if (other !== g && other.anim === pick) other.anim = null;
        g.anim = pick;
        g.skip = select.value === "skip";
        sync();
      });
      selects.push(select);
      const strip = document.createElement("div");
      strip.className = "strip";
      // Click a frame to leave it out (a walk row's standing pose, say).
      strip.append(
        ...g.frames.map((b) => {
          const t = thumbnail(s, b);
          t.title = "Click to leave this frame out";
          t.classList.toggle("off", !!b.off);
          t.addEventListener("click", () => {
            if (!b.off && g.frames.filter((f) => !f.off).length === 1) return; // keep at least one
            b.off = !b.off;
            t.classList.toggle("off", b.off);
          });
          return t;
        }),
      );
      row.append(select, strip);
      return row;
    }),
  );
  sync();
  rowsPanel.hidden = false;
  preview.hidden = true;
  animBar.hidden = true;
  refreshButton();
}

rowsDone.addEventListener("click", () => {
  rowsPanel.hidden = true;
  rebuild();
});

function rebuild() {
  const built = sliced && buildSheet(sliced);
  if (!built) {
    sprite = result = null;
    animBar.hidden = true;
    preview.hidden = true;
    refreshButton();
    return;
  }
  sprite = { sheet: built.sheet, info: built.info };
  result = built.cover;
  if (!rowsPanel.hidden) return refreshButton();
  preview.hidden = false;
  showAnimButtons(built.info);
  const missing = ANIMS.filter((a) => a.name !== "happy" && !built.info.animations[a.name]).map((a) => a.label);
  showError(missing.length ? `No ${missing.join(", ")} yet: your buddy will use Idle for those.` : null);
  refreshButton();
}

// ── Options ──────────────────────────────────────────────────────────────────

removeBg.addEventListener("change", render);
sticker.addEventListener("change", render);
$<HTMLButtonElement>("flip").addEventListener("click", () => {
  facing = facing === 1 ? -1 : 1;
  preview.classList.toggle("flipped", facing === -1);
});
sizeInput.addEventListener("input", () => (sizeValue.textContent = `${sizeInput.value} px`));
$<HTMLDivElement>("personality").addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-p]");
  if (!btn) return;
  preset = btn.dataset.p as PresetName;
  for (const b of btn.parentElement!.querySelectorAll("button")) b.classList.toggle("on", b === btn);
});

// ── Release ──────────────────────────────────────────────────────────────────

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (busy) return;
  if (editing) return saveEdit();
  if (!result) return;
  const meta: PetMeta = {
    name: nameInput.value.trim() || "Buddy",
    size: Number(sizeInput.value),
    facing,
    ...PRESETS[preset],
  };
  const pngBase64 = result.toDataURL("image/png").split(",")[1];
  let spritesBase64: string | null = null;
  if (mode === "ai" && sprite) {
    spritesBase64 = (sprite.sheet as HTMLCanvasElement).toDataURL("image/png").split(",")[1];
    meta.sprite = sprite.info;
  }
  busy = true;
  refreshButton();
  try {
    const pet = await invoke<StoredPet>("save_pet", { meta, pngBase64, spritesBase64 });
    await emitTo("stage", EV_RELEASE, pet);
    reset();
    await refreshGallery();
  } catch (err) {
    showError(`Couldn't save: ${err}`);
  } finally {
    busy = false;
    refreshButton();
  }
});

function reset() {
  source = cutout = result = null;
  sliced = sprite = null;
  animBar.hidden = true;
  rowsPanel.hidden = true;
  preview.hidden = true;
  empty.hidden = mode !== "photo";
  aiEmpty.hidden = mode !== "ai";
  nameInput.value = "";
  removeBg.checked = true;
  facing = 1;
  preview.classList.remove("flipped");
}

// ── Editing a saved buddy ────────────────────────────────────────────────────

const editingBar = $<HTMLDivElement>("editing");
const tabs = $<HTMLDivElement>("tabs");

const loadImg = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });

function choosePreset(name: PresetName) {
  preset = name;
  for (const b of $<HTMLDivElement>("personality").querySelectorAll<HTMLButtonElement>("button")) {
    b.classList.toggle("on", b.dataset.p === name);
  }
}

/** Open a saved buddy's settings: same form, its values, its animations playing. */
async function startEdit(pet: StoredPet) {
  if (busy) return;
  reset();
  editing = pet;
  const { meta } = pet;
  nameInput.value = meta.name;
  sizeInput.value = String(meta.size);
  sizeValue.textContent = `${meta.size} px`;
  // The preset closest to its personality.
  const near = (Object.keys(PRESETS) as PresetName[]).reduce((best, p) => {
    const d = (q: PresetName) => Math.abs(PRESETS[q].energy - meta.energy) + Math.abs(PRESETS[q].speed - meta.speed) / 100;
    return d(p) < d(best) ? p : best;
  });
  choosePreset(near);
  facing = meta.facing;
  preview.classList.toggle("flipped", facing === -1);
  tabs.hidden = true;
  editingBar.hidden = false;
  $<HTMLElement>("editing-name").textContent = meta.name;
  for (const el of document.querySelectorAll<HTMLElement>(".photo-only")) el.hidden = true;
  empty.hidden = aiEmpty.hidden = true;
  for (const c of grid.querySelectorAll(".card")) c.classList.remove("editing-this");
  refreshButton();
  try {
    const img = await loadImg(pet.image);
    if (editing !== pet) return; // another card was clicked meanwhile
    if (pet.sprites && meta.sprite) {
      const sheet = await loadImg(pet.sprites);
      if (editing !== pet) return;
      // Its rows, so ✎ Actions can change which row plays what.
      sliced = fromSaved(sheet, meta.sprite);
      sprite = { sheet, info: meta.sprite };
      preview.hidden = false;
      showAnimButtons(meta.sprite);
    } else {
      show(toCanvas(img));
    }
  } catch (e) {
    log("[studio] couldn't load buddy:", e);
  }
  await refreshGallery();
}

function stopEdit() {
  editing = null;
  editingBar.hidden = true;
  tabs.hidden = false;
  for (const el of document.querySelectorAll<HTMLElement>(".photo-only")) el.hidden = mode !== "photo";
  reset();
  choosePreset("chill");
  showError(null);
  refreshButton();
  refreshGallery();
}

async function saveEdit() {
  if (!editing) return;
  const meta: PetMeta = {
    ...editing.meta,
    name: nameInput.value.trim() || "Buddy",
    size: Number(sizeInput.value),
    facing,
    ...PRESETS[preset],
  };
  // Actions were changed: save the rebuilt sheet too.
  let spritesBase64: string | null = null;
  if (sprite && sprite.sheet instanceof HTMLCanvasElement) {
    spritesBase64 = sprite.sheet.toDataURL("image/png").split(",")[1];
    meta.sprite = sprite.info;
  }
  busy = true;
  refreshButton();
  try {
    const pet = await invoke<StoredPet>("update_pet", { id: editing.id, meta, spritesBase64 });
    await emit(EV_UPDATED, pet);
    stopEdit();
  } catch (err) {
    showError(`Couldn't save: ${err}`);
  } finally {
    busy = false;
    refreshButton();
  }
}

$<HTMLButtonElement>("cancel-edit").addEventListener("click", stopEdit);

// ── Sharing: one .buddy file per buddy ───────────────────────────────────────

const shareBtn = $<HTMLButtonElement>("share-buddy");
shareBtn.addEventListener("click", async () => {
  if (!editing) return;
  showError(null);
  try {
    await invoke<string>("export_pet", { id: editing.id });
    shareBtn.textContent = "Saved to Downloads ✓";
    shareBtn.classList.add("done");
    setTimeout(() => {
      shareBtn.textContent = "Share…";
      shareBtn.classList.remove("done");
    }, 3000);
  } catch (e) {
    showError(`Couldn't save it: ${e}`);
  }
});

async function importBuddy(file: File) {
  showError(null);
  try {
    const pet = await invoke<StoredPet>("import_pet", { contents: await file.text() });
    await refreshGallery();
    await startEdit(pet); // show who just moved in
  } catch (e) {
    showError(String(e));
  }
}

// ── Gallery ──────────────────────────────────────────────────────────────────

async function refreshGallery() {
  const pets = await invoke<StoredPet[]>("list_pets");
  grid.replaceChildren(...pets.map(card));
  gridEmpty.hidden = pets.length > 0;
}

function card(pet: StoredPet): HTMLElement {
  const el = document.createElement("div");
  el.className = "card";
  el.classList.toggle("editing-this", editing?.id === pet.id);
  el.title = "Click to change its settings";
  el.addEventListener("click", (e) => {
    if (!(e.target as HTMLElement).closest("button")) startEdit(pet);
  });
  const img = document.createElement("img");
  img.src = pet.image;
  img.alt = pet.meta.name;
  if (pet.meta.facing === -1) img.style.transform = "scaleX(-1)";
  const name = document.createElement("div");
  name.className = "name";
  name.textContent = pet.meta.name;

  const isOut = out.has(pet.id);
  const where = document.createElement("div");
  where.className = "where";
  where.classList.toggle("out", isOut);
  where.textContent = isOut ? "On your desk" : "At home";

  const actions = document.createElement("div");
  actions.className = "actions";
  const toggle = document.createElement("button");
  toggle.className = "toggle";
  toggle.textContent = isOut ? "Call home" : "Release";
  toggle.classList.toggle("out", isOut);
  toggle.addEventListener("click", () =>
    out.has(pet.id) ? emit(EV_SEND_HOME, pet.id) : emitTo("stage", EV_RELEASE, pet),
  );
  const del = document.createElement("button");
  del.className = "delete";
  del.textContent = "🗑";
  del.title = "Delete";
  del.setAttribute("aria-label", `Delete ${pet.meta.name}`);
  del.addEventListener("click", async () => {
    // Two clicks: the first turns the main button into a confirmation.
    if (del.dataset.confirm !== "1") {
      del.dataset.confirm = "1";
      el.classList.add("confirming");
      toggle.textContent = "Delete?";
      del.textContent = "✓";
      del.title = "Yes, delete";
      setTimeout(() => {
        del.dataset.confirm = "";
        el.classList.remove("confirming");
        toggle.textContent = out.has(pet.id) ? "Call home" : "Release";
        del.textContent = "🗑";
        del.title = "Delete";
      }, 2500);
      return;
    }
    await invoke("delete_pet", { id: pet.id });
    if (editing?.id === pet.id) stopEdit();
    await emit(EV_DELETED, pet.id);
    await refreshGallery();
  });
  actions.append(toggle, del);
  el.append(img, name, where, actions);
  return el;
}

// Each display's stage reports who's on it; a buddy is out if any has it.
const outByStage = new Map<string, string[]>();
listen<{ stage: string; ids: string[] }>(EV_OUT, (e) => {
  outByStage.set(e.payload.stage, e.payload.ids);
  out = new Set([...outByStage.values()].flat());
  refreshGallery();
});

refreshGallery();
emit(EV_WHO_IS_OUT);
