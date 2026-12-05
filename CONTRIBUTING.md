# Contributing

Thanks for helping! Bug reports, selector fixes, and translations are especially welcome.

## Run it locally

1. Clone the repo.
2. **Chrome / Chromium:** Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select the repo folder.
3. **Firefox:** Run `make firefox`, then load `dist/firefox/manifest.json` via `about:debugging#/runtime/this-firefox`.
4. **Safari:** Run `make safari`, then open `safari/Better Meet/Better Meet.xcodeproj` in Xcode and run it.
5. After editing, reload the extension and reload your Meet tab.

There are no runtime or npm dependencies (`make all` uses `jq` and `zip` to package per-browser manifests/zips into `dist/`, and `make test` runs Node's built-in `node:test`). Please keep it that way unless there's a strong reason not to.

## Where things live

| File | What it does |
|---|---|
| `content.js` | Runs on meet.google.com: join muted, the timer, "someone is waiting" detection, and Safari Web Notification fallback |
| `background.js` | Tracks mic badge state and shows extension notifications (Chrome/Firefox); clicking focuses Meet |
| `options.html` / `options.js` | The settings page |
| `safari/` | Generated macOS Xcode wrapper app for Safari / Mac App Store distribution |
| `tests/` | Cross-browser unit and packaging tests (`make test`) |

Google Meet has no API for this, so `content.js` relies on Meet's page structure and its English text. **When Google changes Meet, that file is what breaks.** If a feature stops working, a PR updating the selectors is the most useful fix.

## Pull requests

- Keep changes small and focused, one fix or feature per PR.
- Describe how you tested it in a real Meet call.
- CI checks syntax, runs `make test`, builds all 3 browser zips, and compiles the Safari Xcode wrapper. It must pass.

## Releasing (maintainers)

1. Bump `version` in `manifest.json`, run `make safari` (keeps `safari/` resources and `MARKETING_VERSION` in sync), and commit.
2. `git tag -s vX.Y.Z -m "Better Meet vX.Y.Z" && git push --tags`
3. CI creates a GitHub Release with three ready-to-submit packages:
   - `better-meet-chrome.zip` → upload to Chrome Web Store (and optionally Microsoft Edge Add-ons).
   - `better-meet-firefox.zip` → upload to Firefox Add-ons (AMO).
   - `better-meet-safari.zip` → upload via App Store Connect → Xcode Cloud → Safari Web Extension Packager, **or** open `safari/Better Meet/Better Meet.xcodeproj` in Xcode and Product → Archive → Distribute App to the Mac App Store.

To build all three zips locally, run `make all` (`dist/` is gitignored).
