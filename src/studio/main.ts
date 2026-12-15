// Desk Buddy Studio: photo in, buddy out.

import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import {
  EV_DELETED,
  EV_OUT,
  EV_RELEASE,
  EV_SEND_HOME,
  EV_WHO_IS_OUT,
  PRESETS,
  type PetMeta,
  type PresetName,
  type StoredPet,
} from "../shared/pets";
import { hasTransparency, outline, removeBackground, toCanvas, trim } from "./cutout";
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

let source: HTMLCanvasElement | null = null; // the photo, resized
let cutout: HTMLCanvasElement | null = null; // cached background removal
let result: HTMLCanvasElement | null = null; // what will be saved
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
  releaseBtn.disabled = busy || !result;
}

// ── Loading a photo ──────────────────────────────────────────────────────────

async function loadFile(file: File) {
  const isImage = file.type.startsWith("image/") || /\.(heic|heif|png|jpe?g|gif|webp|bmp|tiff?)$/i.test(file.name);
  if (!isImage) {
    showError("That doesn't look like an image.");
    return;
  }
  showError(null);
  try {
    const bitmap = await createImageBitmap(file);
    source = toCanvas(bitmap);
    bitmap.close();
  } catch (e) {
    log("[studio] couldn't decode", file.name, file.type, e);
    showError("Couldn't open that image. Try a PNG, JPEG or HEIC.");
    return;
  }
  cutout = null;
  facing = 1;
  preview.classList.remove("flipped");
  // Already transparent (a sticker or PNG cut-out)? No need to remove anything.
  removeBg.checked = !hasTransparency(source);
  if (!nameInput.value) {
    const base = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
    nameInput.value = /^(img|image|photo|screenshot|dsc|pxl)\b/i.test(base) ? "" : base.slice(0, 24);
  }
  await render();
}

function show(img: HTMLCanvasElement) {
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

$<HTMLButtonElement>("browse").addEventListener("click", () => fileInput.click());
drop.addEventListener("click", (e) => {
  if (!source && e.target === drop) fileInput.click();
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
  if (!result || busy) return;
  const meta: PetMeta = {
    name: nameInput.value.trim() || "Buddy",
    size: Number(sizeInput.value),
    facing,
    ...PRESETS[preset],
  };
  const pngBase64 = result.toDataURL("image/png").split(",")[1];
  busy = true;
  refreshButton();
  try {
    const pet = await invoke<StoredPet>("save_pet", { meta, pngBase64 });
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
  preview.hidden = true;
  empty.hidden = false;
  nameInput.value = "";
  removeBg.checked = true;
  facing = 1;
  preview.classList.remove("flipped");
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
  const img = document.createElement("img");
  img.src = pet.image;
  img.alt = pet.meta.name;
  if (pet.meta.facing === -1) img.style.transform = "scaleX(-1)";
  const name = document.createElement("div");
  name.className = "name";
  name.textContent = pet.meta.name;

  const actions = document.createElement("div");
  actions.className = "actions";
  const toggle = document.createElement("button");
  const isOut = out.has(pet.id);
  toggle.textContent = isOut ? "Call home" : "Release";
  toggle.classList.toggle("out", isOut);
  toggle.addEventListener("click", () =>
    out.has(pet.id) ? emitTo("stage", EV_SEND_HOME, pet.id) : emitTo("stage", EV_RELEASE, pet),
  );
  const del = document.createElement("button");
  del.className = "delete";
  del.textContent = "Delete";
  del.addEventListener("click", async () => {
    if (del.dataset.confirm !== "1") {
      del.dataset.confirm = "1";
      del.textContent = "Sure?";
      setTimeout(() => {
        del.dataset.confirm = "";
        del.textContent = "Delete";
      }, 2500);
      return;
    }
    await invoke("delete_pet", { id: pet.id });
    await emitTo("stage", EV_DELETED, pet.id);
    await refreshGallery();
  });
  actions.append(toggle, del);
  el.append(img, name, actions);
  return el;
}

listen<string[]>(EV_OUT, (e) => {
  out = new Set(e.payload);
  refreshGallery();
});

refreshGallery();
emitTo("stage", EV_WHO_IS_OUT);
