<p align="center">
  <img src="assets/icon.svg" width="128" alt="Desk Buddy icon" />
</p>

<h1 align="center">Desk Buddy</h1>

<p align="center">
  Turn any photo into a little buddy that lives on your desktop.<br />
  Your cat, your dog, a plant, a coffee mug: it walks, naps, climbs your windows, and you can throw it around.
</p>

<p align="center">
  <a href="https://github.com/WaleedBinTariq-DevPumas/desk-buddy/releases/latest"><b>Download for Mac</b></a>
  ·
  <a href="#how-it-works">How it works</a>
  ·
  <a href="CONTRIBUTING.md">Contribute</a>
  ·
  <a href="https://buymeacoffee.com/w_b_t">Buy me a coffee ☕</a>
</p>

<p align="center">
  <img src="assets/demo.gif" width="800" alt="Two buddies on a desktop: a kitten walking and sitting, and a person napping, being picked up and cheering" />
</p>

## Features

- **Any photo becomes a buddy.** The background is removed automatically, on your computer.
- **Or go full animation.** Add your own OpenAI key and Desk Buddy draws a sprite sheet from your photo in one click. Or copy the Studio's prompt into ChatGPT or Gemini for free and drop in what it draws. Either way your buddy really walks, sleeps curled up and cheers when you pet it.
- **It feels alive.** Buddies walk, sit, nap (with little Zzz), hop around and squash when they land.
- **It lives on your windows.** Buddies jump onto the tops of open windows, ride along when you move them, and fall when you close them.
- **Pick it up and throw it.** Click to pet it, drag to carry it, let go mid-swing to throw it.
- **Stays out of your way.** Clicks pass straight through to your apps everywhere except the buddy itself.
- **Private.** No account, no servers. Your photos never leave your Mac, unless you choose one-click sprite sheets, which send that one photo to OpenAI.

## Install

1. Download the latest **`.dmg`** from [Releases](https://github.com/WaleedBinTariq-DevPumas/desk-buddy/releases/latest).
   Currently for Macs with Apple Silicon (M1 or newer), macOS 13 or later.
2. Open it and drag **Desk Buddy** into **Applications**.
3. **First launch:** Desk Buddy isn't signed by Apple, so macOS will block it the first time.
   Open **System Settings → Privacy & Security**, scroll down, and click **Open Anyway** next to Desk Buddy.
   You only need to do this once.

## Use it

Desk Buddy lives in the menu bar (the paw icon).

- **Open Studio…** (⌘N) is where you make buddies and bring them out. Buddies stay home until you click **Release** on their card,
  so you choose who's on your desk. To make one, drop in a photo (PNG, JPEG or HEIC), choose a name, a personality and a size, then click **Release buddy**.
  The first time, the background-removal model (about 224 MB) downloads once. After that everything works offline.
- **From an AI sprite sheet** (second tab in the Studio): click **Copy prompt**, paste it into ChatGPT, Gemini or any image AI
  together with a photo, then drop the picture it makes into the Studio. Desk Buddy cuts out every frame, lines them up,
  and guesses which row is which action (you can change it). Then release it as usual.
  **One click instead:** paste your [OpenAI API key](https://platform.openai.com/api-keys) into the same tab once
  (it's kept in your Mac's Keychain), click **Choose a photo…**, and wait a minute or two. Each sheet costs about
  $0.04 (or $0.17 at Best) on your own OpenAI account. New OpenAI accounts may need to verify their organization
  before image models work.
- **Share a buddy:** click it in the Studio, then **Share…**. A `.buddy` file lands in your Downloads; send it to a
  friend and they drop it into their Studio.
- **Wake Everyone Up**, **Hide Buddies** and **Send Buddies Home** do what they say.
- **More than one display?** Buddies walk and get thrown from screen to screen wherever your displays touch.
  **Move to Next Display** picks the screen where new buddies appear (and moves the ones there along).
- **Start at Login** brings your buddies back every time you turn on your Mac.

Your buddies are saved as plain files in `~/Library/Application Support/app.deskbuddy/pets/`,
one folder each with `pet.png`, `pet.json` and, for animated buddies, `sprites.png`, so they're easy to back up or share.

## How it works

Desk Buddy is a [Tauri](https://tauri.app) app: a small Rust core with a web front end.

- **The stage** is a transparent, always-on-top window covering the screen. It ignores the mouse,
  except while the cursor is over a buddy (`src-tauri/src/cursor.rs`).
- **Window tops become floors.** The app reads where other windows are (`src-tauri/src/windows.rs`)
  and turns their visible top edges into platforms (`src/stage/world.ts`).
- **Buddies** (`src/stage/pet.ts`) are a single image animated in code: a mood machine
  (idle, walk, sit, sleep, jump), gravity, aimed jumps, and squash-and-stretch. That's why any picture works.
- **AI sprite sheets** (`src/studio/slicer.ts`) are cut up locally: the flat background is keyed out, each drawing
  is found as a blob, rows become actions, and frames are scaled and aligned on one ground line.
  Hand-drawn sheets work too, see [docs/sprite-format.md](docs/sprite-format.md).
- **Background removal** (`src-tauri/src/cutout.rs`) runs [BiRefNet-lite](https://github.com/ZhengPeng7/BiRefNet)
  with [ONNX Runtime](https://onnxruntime.ai) on your CPU.

## Build from source

You need [Node.js](https://nodejs.org) 20+, [Rust](https://rustup.rs), and on macOS the Xcode command line tools
(`xcode-select --install`).

```sh
git clone https://github.com/WaleedBinTariq-DevPumas/desk-buddy.git
cd desk-buddy
npm install
npm run tauri dev     # run in development
npm run tauri build   # build the .app and .dmg
```

## Roadmap

- [ ] Windows support
- [x] Buddies on every monitor
- [x] Share buddies with friends (import / export)
- [x] One-click AI sprite sheets with your own API key

Ideas and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Support

Desk Buddy is free and always will be: no ads, no accounts, no tracking. If it made you smile, you can
[buy me a coffee ☕](https://buymeacoffee.com/w_b_t). It helps me keep building it.

## Credits

- [BiRefNet](https://github.com/ZhengPeng7/BiRefNet) by Peng Zheng et al. (MIT), via the
  [ONNX export](https://huggingface.co/onnx-community/BiRefNet_lite-ONNX) by onnx-community
- [ONNX Runtime](https://github.com/microsoft/onnxruntime) (MIT) and the [`ort`](https://github.com/pykeio/ort) Rust bindings (MIT / Apache-2.0)
- [Tauri](https://tauri.app) (MIT / Apache-2.0)

## License

[MIT](LICENSE). Free to use, change and share.
