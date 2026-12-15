# Desk Buddy

Upload anything — your cat, your dog, a plant, a coffee mug — and it comes alive on your desktop.

It walks along your screen, naps, hops around, and you can pick it up and throw it.
Everything runs on your own computer: no accounts, no servers, your photos never leave your machine.

> **Status:** early development (macOS first). Make a buddy from any photo in the Studio;
> it walks, naps, climbs onto your windows and can be thrown around. See [PLAN.md](PLAN.md).

## Run it from source

You need [Node.js](https://nodejs.org) 20+ and [Rust](https://rustup.rs).
On macOS you also need the Xcode command line tools (`xcode-select --install`).

```sh
git clone <this repo>
cd desk-buddy
npm install
npm run tauri dev
```

A Desk Buddy icon appears in the menu bar (or system tray). Choose **New buddy…** to open the
Studio, drop in a photo, and release it. The first time, the background-removal model
(BiRefNet-lite, ~115 MB) downloads once from Hugging Face; after that everything works offline.

- **Click** a buddy to pet it.
- **Drag** it to pick it up; let go mid-swing to throw it.
- Everywhere else, your desktop works as normal: clicks pass straight through.

## How it works

- A transparent, always-on-top window covers the screen and ignores the mouse.
- The native side (Rust, `src-tauri/src/cursor.rs`) watches the cursor and only turns
  clicks on while it's over a buddy.
- Each buddy (`src/stage/pet.ts`) is a single image animated in code: a mood machine
  (idle, walk, sit, sleep, jump), gravity, and squash-and-stretch. That's why any image works.

Saved buddies are plain files in the app data folder
(`~/Library/Application Support/app.deskbuddy/pets/` on macOS): one folder per buddy with
`pet.png` and `pet.json`.

## License

[MIT](LICENSE)
