# Manual Release Guide

How to package Cognivo and publish it as a GitHub Release by hand. This describes the app as it is today: version `0.1.0`, `electron-builder` 26, unsigned builds, no CI.

## 1. What the build produces

Config lives in `electron-builder.yml`. Output goes to `release/`.

| OS      | Targets            | Artifacts                              |
| ------- | ------------------ | -------------------------------------- |
| macOS   | `dmg`, `zip`       | `Cognivo-<version>-arm64.dmg`, `.zip`  |
| Windows | `nsis`             | `Cognivo Setup <version>.exe`          |
| Linux   | `AppImage`, `deb`  | `Cognivo-<version>.AppImage`, `.deb`   |

**Build each platform on its own OS.** `better-sqlite3` is a native module, so a Mac cannot produce a working Windows or Linux build. If you only have a Mac, ship the macOS build and say so in the release notes. An Apple Silicon Mac builds `arm64` only. Intel Mac users need a build from an Intel machine, or an `--x64` build with a matching native rebuild.

## 2. Prerequisites

- Node and npm matching the project (`npm ci` must succeed).
- `gh` CLI, logged in: `gh auth status`. Without it, use the GitHub web UI (section 6).
- Push access to the repo.

## 3. Pre-release checks

```bash
git checkout main
git pull
git status                 # must be clean, or commit/stash first
npm ci
npm run typecheck
npm run lint
npm test
npm run test:e2e           # builds, then runs Playwright
```

Do not release with failures. Fix first.

## 4. Pick the version and tag

1. Edit `"version"` in `package.json` (e.g. `0.1.0` -> `0.1.1`). The artifact file names come from this value.
2. Commit and tag:

```bash
git add package.json package-lock.json
git commit -m "chore: release v0.1.1"
git tag v0.1.1
git push origin main --tags
```

Use semver. While below `1.0.0`, mark releases as pre-release (section 6).

## 5. Build the installers

```bash
rm -rf out release         # start clean so stale artifacts are not uploaded
npm ci
npm run package            # = electron-vite build && electron-builder
```

Optional smoke test of the unpacked app first: `npm run package:dir`, then run `release/mac-arm64/Cognivo.app`.

Verify the output:

```bash
ls -lh release
```

You should see the `.dmg` and `.zip` (macOS). Also check `release/mac-arm64/Cognivo.app` launches and that the Sessions page loads data, because the native `better-sqlite3` module is the most likely thing to break in a packaged build.

### Unsigned build warning

There is no code signing or notarization configured. Consequences:

- **macOS**: Gatekeeper says the app is "damaged" or from an unidentified developer. Users must right-click -> Open, or run `xattr -dr com.apple.quarantine /Applications/Cognivo.app`. Put this in the release notes.
- **Windows**: SmartScreen shows "Windows protected your PC". Users click More info -> Run anyway.
- **Auto-update is not set up.** Users download new versions manually.

Proper signing needs an Apple Developer ID certificate plus notarization (macOS) and a code signing certificate (Windows). It is out of scope for a first manual release.

The app has no custom icon in `resources/` (only `pricing.json`), so it will ship with the default Electron icon. Add `resources/icon.icns` (mac), `icon.ico` (win) and `icon.png` (linux) to fix that.

## 6. Publish the GitHub Release

### Option A: `gh` CLI

```bash
gh release create v0.1.1 \
  --repo jun-heng-tan/Cognivo \
  --title "Cognivo v0.1.1" \
  --notes-file release-notes.md \
  --prerelease \
  release/Cognivo-0.1.1-arm64.dmg \
  release/Cognivo-0.1.1-arm64-mac.zip
```

Use the exact file names from `ls release`. Drop `--prerelease` when ready. Add `--draft` to review before publishing. Use `--generate-notes` instead of `--notes-file` for auto-generated notes.

### Option B: web UI

1. Open `https://github.com/jun-heng-tan/Cognivo/releases/new`.
2. Choose the existing tag `v0.1.1`.
3. Set the title and write the notes.
4. Drag the files from `release/` into the assets box. Wait for uploads to finish.
5. Tick "Set as a pre-release" if appropriate, then Publish.

### Release notes template

```markdown
## Cognivo v0.1.1

### Highlights
- ...

### Install
- **macOS (Apple Silicon)**: download the `.dmg`, drag Cognivo to Applications.
  The app is not notarized. On first launch, right-click -> Open, or run:
  `xattr -dr com.apple.quarantine /Applications/Cognivo.app`

### Known limitations
- Unsigned builds; no auto-update.
- macOS arm64 only (Windows/Linux builds not yet published).
```

## 7. After publishing

1. Download the asset from the release page on a clean machine or user account, install, and launch it.
2. Confirm the app version shown matches the tag.
3. Check the first-run path: the app should create its local database and import Claude Code history without errors. See `docs/architecture/Database.md` ("After release: adding a migration"). Once a release is out, schema changes must be new migrations, not a regenerated single file. README currently says the single migration is regenerated until the first release, so **this release ends that policy**.

## 8. Fixing a bad release

- Mistake in notes: edit the release on GitHub.
- Bad binary: delete the release and the tag (`gh release delete v0.1.1 --cleanup-tag`), fix, bump to a new patch version, and redo from section 4. Do not re-upload different binaries under a version people may already have.

## 9. Security note: credentials in the git remote

`git remote -v` shows that `origin` embeds a GitHub personal access token in the URL. That token is stored in plaintext in `.git/config` and is shown whenever anyone runs `git remote -v`. Recommended:

1. Revoke the token in GitHub -> Settings -> Developer settings -> Personal access tokens.
2. Reset the remote: `git remote set-url origin https://github.com/jun-heng-tan/Cognivo.git`
3. Authenticate with `gh auth login` (which configures a credential helper) instead.

## 10. Future: automate it

Once the manual flow works, a GitHub Actions workflow on `v*` tags can build on `macos-latest`, `windows-latest` and `ubuntu-latest` in a matrix and upload with `electron-builder --publish always` (needs `GH_TOKEN`). Add signing secrets at that point.
