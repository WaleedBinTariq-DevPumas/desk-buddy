# Contributing to Desk Buddy

Thanks for wanting to help! Bug reports, ideas and pull requests are all welcome.

## Reporting a bug or idea

Open an [issue](https://github.com/WaleedBinTariq-DevPumas/desk-buddy/issues/new/choose).
For bugs, include your macOS version and what you did right before it went wrong.

## Making a change

1. Fork the repo and create a branch: `git checkout -b my-change`
2. Set up and run the app (see [Build from source](README.md#build-from-source)):
   ```sh
   npm install
   npm run tauri dev
   ```
3. Before opening a pull request, make sure these pass:
   ```sh
   npm run build                    # type-check + web build
   cd src-tauri && cargo test       # native checks
   ```
4. Open a pull request describing **what** changed and **why**. Screenshots or a short clip help a lot for anything visual.

## Where things live

| Path | What it is |
|------|------------|
| `src/stage/` | The transparent overlay: buddy behaviour, physics, drawing |
| `src/studio/` | The Studio window: upload, cut-out, buddy settings |
| `src/shared/` | Types and events shared by both windows |
| `src-tauri/src/` | Native side: windows, cursor, tray menu, storage, background removal |
| `assets/icon.svg` | Source of the app icon (`npx tauri icon` regenerates the sizes) |

## Guidelines

- Keep pull requests focused: one change per PR.
- Commit messages: a short, clear subject line (e.g. `Add jump-down animation`).
- Any new dependency must have a license compatible with MIT (MIT, Apache-2.0, BSD, ...).
- Photos must never leave the user's computer.

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
