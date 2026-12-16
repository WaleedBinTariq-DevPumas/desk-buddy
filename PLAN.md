# Desktop Pets — Build Plan

An open-source desktop app: upload any image, it becomes a pet that lives on your screen.
Runs fully on the user's computer. No servers, no accounts.

**Stack:** Tauri 2 (Rust) + TypeScript + Vite. MIT license.
**Name:** Desk Buddy

## Architecture

- **Rust side:** tray menu, overlay windows, open-window positions, cursor tracking, saving pets to disk.
- **JS side:** Pet Studio (upload UI), pet brain (state machine), physics, rendering.
- **Overlay:** transparent, borderless, always-on-top, click-through window per monitor.
- **Grabbing:** Rust polls the cursor (~30/s); when it's over a pet, the overlay accepts clicks, otherwise clicks pass through.
- **Floors:** Rust polls window rectangles (~5/s) — macOS `CGWindowListCopyWindowInfo`, Windows `EnumWindows`. Window tops become platforms. Linux/Wayland: bottom of screen only.
- **Brain:** `idle → walk → sit → sleep → jump → fall → dragged → thrown`, random timers weighted by personality.
- **Alive-ness (no AI):** squash/stretch, walk wobble, breathing, direction flip, Zzz, hearts.
- **Background removal:** BiRefNet-lite (MIT) on ONNX Runtime in Rust, CPU only (~224 MB model, one-time download). CoreML can't run this model, so `AutoDevicePolicy::PreferCPU` is required.
- **Pet format:** folder with `pet.png` + `pet.json` (name, size, personality, speed).

## Steps

| # | Step | Done when | Status |
|---|------|-----------|--------|
| 0 | Install Rust | `rustc --version` works | ✅ |
| 1 | Scaffold Tauri + TS project, git, MIT license, README | `npm run tauri dev` opens a window | ✅ |
| 2 | Overlay window (transparent, on top, click-through) | Desktop is fully clickable through it | ✅ |
| 3 | Placeholder pet: walk/idle/sit/sleep, gravity, squash & stretch | Pet looks alive along screen bottom | ✅ |
| 4 | Cursor tracking + drag & throw | Pet can be grabbed; desktop still works otherwise | ✅ |
| 5 | Walk on window tops (macOS) | Move a window away, pet falls | ✅ |
| 6 | Pet Studio: upload, background removal, name/size/personality, save | Any photo becomes a pet | ✅ |
| 7 | Tray menu, paw icon, start at login, Studio shortcuts | Several pets out at once, controllable from tray | ✅ |
| 8 | Open-source release: README + GIFs, CONTRIBUTING, example pets, GitHub Action (`tauri-action`) | Installers build on each release | 🚧 |
| 9 | Windows support (window rects via `EnumWindows`) | Works on a Windows machine |  |

Steps 2–5 are the risky part; build and verify them first.

## Notes

- Unsigned macOS builds show an "unidentified developer" warning (right-click → Open). Apple signing is $99/yr, can come later.
- Windows shows a SmartScreen warning for unsigned builds.
- Building from source needs Node + Rust.

## Later

- Buddies on every monitor (one stage window per screen)
- Intel Mac build (check ONNX Runtime x86_64 binaries)
- Apple code signing + notarization (removes the first-launch warning)
