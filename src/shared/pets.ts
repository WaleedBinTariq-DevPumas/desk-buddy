// Shared between the Studio and the stage. Mirrors `src-tauri/src/store.rs`.

import type { SpriteInfo } from "./sprites";

export interface PetMeta {
  name: string;
  /** On-screen height in px. */
  size: number;
  energy: number;
  sleepiness: number;
  speed: number;
  /** 1 if the image faces right, -1 if it faces left. */
  facing: 1 | -1;
  /** Layout of sprites.png; missing for buddies made before sprite sheets. */
  sprite?: SpriteInfo;
}

export interface StoredPet {
  id: string;
  meta: PetMeta;
  /** data:image/png;base64,... */
  image: string;
  /** The sprite sheet (data URL), if any. */
  sprites?: string;
}

export type PresetName = "sleepy" | "chill" | "playful" | "hyper";

export const PRESETS: Record<PresetName, Pick<PetMeta, "energy" | "sleepiness" | "speed">> = {
  sleepy: { energy: 0.2, sleepiness: 0.95, speed: 45 },
  chill: { energy: 0.45, sleepiness: 0.55, speed: 65 },
  playful: { energy: 0.75, sleepiness: 0.35, speed: 90 },
  hyper: { energy: 1, sleepiness: 0.1, speed: 130 },
};

// Events between the windows.
export const EV_RELEASE = "release-pet"; // studio -> stage: StoredPet
export const EV_SEND_HOME = "send-home"; // studio -> stage: pet id
export const EV_DELETED = "pet-deleted"; // studio -> stage: pet id
export const EV_UPDATED = "pet-updated"; // studio -> stage: StoredPet with new settings
export const EV_WHO_IS_OUT = "who-is-out"; // studio -> stage
export const EV_OUT = "pets-out"; // stage -> studio: { stage: window label, ids on that display }
