# Release Automation Spec

**Status:** Proposed
**Goal:** Pushing a `v*` tag builds Cognivo on macOS (arm64 and x64), Windows and Linux, and attaches every installer to a GitHub Release, with no manual builds.

Replaces the manual flow in `Manual_Release_Guide.md`. That guide stays as the fallback.

## 1. Background

- `better-sqlite3` is a native module, so each platform must be built on its own OS. A single Mac only produces the macOS arm64 build.
- The `0.1.0` release shipped macOS arm64 only, and its import worker was broken because `drizzle-orm` was not unpacked from the asar. Nothing tested the packaged app.
- `electron-builder.yml` already defines targets for all three OSes. No CI exists.

## 2. Scope

**In scope**
- One GitHub Actions workflow, `.github/workflows/release.yml`, triggered by `v*` tags.
- Build matrix: macOS arm64, macOS x64, Windows x64, Linux x64.
- Quality gate (typecheck, lint, unit tests) before any build.
- Automated check that the packaged app contains what the import worker needs.
- Upload of installers to a GitHub Release.

**Out of scope (later)**
- Code signing and notarization (macOS), code signing certificate (Windows).
- Auto-update (`electron-updater`, `latest*.yml` consumption).
- Windows arm64 and Linux arm64.
- Running Playwright e2e against the packaged app on every platform.

## 3. Trigger and versioning

- Trigger: `on: push: tags: ['v*']`. Also `workflow_dispatch` for a dry run that builds and uploads workflow artifacts only, with no release.
- The tag must match `package.json` `version` (`v0.1.1` <-> `0.1.1`). A first job fails the run if they differ, since artifact names come from `package.json`.
- Tags containing a hyphen (`v0.2.0-beta.1`) are published as pre-releases. All others are published as pre-releases while the version is below `1.0.0`.

## 4. Workflow design

### 4.1 Jobs

| Job       | Runs on                                   | Purpose                                              |
| --------- | ----------------------------------------- | ---------------------------------------------------- |
| `verify`  | `ubuntu-latest`                           | Tag/version check, `npm ci`, typecheck, lint, test   |
| `build`   | matrix (below), `needs: verify`           | Package, verify contents, upload to the release      |
| `publish` | `ubuntu-latest`, `needs: build`           | Flip the draft release to published                  |

### 4.2 Build matrix

| Name        | Runner             | electron-builder args    | Artifacts                         |
| ----------- | ------------------ | ------------------------ | --------------------------------- |
| mac-arm64   | `macos-latest`     | `--mac --arm64`          | `.dmg`, `.zip`                    |
| mac-x64     | `macos-15-intel`   | `--mac --x64`            | `.dmg`, `.zip`                    |
| windows-x64 | `windows-latest`   | `--win --x64`            | NSIS `.exe`                       |
| linux-x64   | `ubuntu-latest`    | `--linux --x64`          | `.AppImage`, `.deb`               |

Build the Intel Mac on a native Intel runner, not by cross-compiling, so the native module is rebuilt for x64. Confirm the runner label is still current when implementing.

`fail-fast: false` so one platform failing does not cancel the others.

### 4.3 Build steps (per matrix entry)

1. `actions/checkout`
2. `actions/setup-node` with the project's Node version (add an `.nvmrc` or `engines` entry and read it) and `cache: npm`.
3. `npm ci` (runs `postinstall` -> `electron-rebuild` for `better-sqlite3`).
4. `npm run build`
5. `npx electron-builder <args> --publish never`
6. **Verify packaged contents** (section 5).
7. Upload installers to the draft release (section 4.4).

### 4.4 Uploading

Use electron-builder's GitHub publisher, which creates or reuses a **draft** release for the tag and attaches assets:

```
npx electron-builder <args> --publish always
```

with `GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}` and `electron-builder.yml`:

```yaml
publish:
  provider: github
  owner: jun-heng-tan
  repo: Cognivo
  releaseType: draft
```

The `publish` job then runs `gh release edit "$TAG" --draft=false` (adding `--prerelease` per section 3), so users never see a half-populated release. If any build fails, the release stays a draft.

Because verification (step 6) must happen before upload, run `--publish never` first, verify, then upload the built files with `gh release upload "$TAG" <files> --clobber`. Pick one of the two approaches at implementation time; the second is simpler to reason about and is the default for this spec.

### 4.5 Permissions and secrets

- Workflow-level `permissions: contents: write` (needed to create releases). Nothing else.
- Uses the built-in `GITHUB_TOKEN`. No personal access token is stored in the repo or in secrets.
- Third-party actions pinned to a major version at minimum; prefer SHA pins.

## 5. Packaged-app verification

The `0.1.0` failure (`Cannot find module 'drizzle-orm/better-sqlite3'` in the import worker) only appears in packaged builds. Each matrix job must run a script (`scripts/verify-package.mjs`) against the unpacked app directory (`release/mac-arm64/Cognivo.app/...`, `release/win-unpacked`, `release/linux-unpacked`, found via `--dir` output or by locating `app.asar.unpacked`) that:

1. Locates `resources/app.asar.unpacked/out/main/chunks/import-worker-*.js`.
2. Extracts every `require("<bare module>")` from it.
3. Checks each non-builtin module resolves from that directory (`require.resolve` with `paths`), and that `better-sqlite3`'s `.node` binary exists and matches the platform.
4. Fails the job with the list of unresolved modules.

This turns the earlier bug into a build failure. Optionally add a headless launch smoke test later (section 8).

## 6. Artifact naming

Mac arm64 and x64 would produce colliding names. Set a name template in `electron-builder.yml`:

```yaml
artifactName: ${productName}-${version}-${os}-${arch}.${ext}
```

Expected assets for `0.1.1`:

- `Cognivo-0.1.1-mac-arm64.dmg`, `Cognivo-0.1.1-mac-arm64.zip`
- `Cognivo-0.1.1-mac-x64.dmg`, `Cognivo-0.1.1-mac-x64.zip`
- `Cognivo-0.1.1-win-x64.exe`
- `Cognivo-0.1.1-linux-x64.AppImage`, `Cognivo-0.1.1-linux-x64.deb`

Upload only installers and zips. Skip `*.blockmap`, `builder-*.yml` and unpacked folders until auto-update exists.

## 7. Repo changes required

| File                              | Change                                                                                   |
| --------------------------------- | ---------------------------------------------------------------------------------------- |
| `.github/workflows/release.yml`   | New workflow per section 4                                                               |
| `scripts/verify-package.mjs`      | New packaged-contents check per section 5                                                |
| `electron-builder.yml`            | Add `artifactName`; add `publish` block if using the electron-builder uploader           |
| `package.json`                    | Add `author` (name and email) and `homepage`, which the Linux `.deb` target requires; add `engines.node` |
| `resources/`                      | Add `icon.icns`, `icon.ico`, `icon.png` (currently the default Electron icon ships)       |
| `docs/process/Manual_Release_Guide.md` | Point to this flow as the primary path                                              |

## 8. Known limitations and later work

- **Unsigned builds.** macOS shows Gatekeeper warnings and Windows shows SmartScreen. Release notes must keep the "right-click -> Open" / `xattr` instructions. Signing needs an Apple Developer ID, notarization credentials and a Windows certificate, all stored as repository secrets.
- **No auto-update.** Users download new versions manually.
- **Smoke test.** A later step can launch the packaged app headlessly (`xvfb-run` on Linux) with a fixture Claude history folder and assert a sync completes.
- **Release notes.** First version uses `gh release create --generate-notes` or a hand-written body; a changelog convention is not defined.
- **Cost.** macOS runners are the slowest and most expensive. Private repos consume paid minutes; public repos are free.

## 9. Acceptance criteria

1. Pushing `v0.1.1` (matching `package.json`) triggers the workflow and produces a draft release with all eight assets from section 6.
2. The release becomes public only after all four build jobs and verification pass.
3. Pushing a tag that does not match `package.json` fails in `verify` before any build starts.
4. Removing `node_modules/drizzle-orm/**` from `asarUnpack` makes the `verify-package` step fail on every platform.
5. A fresh install of each artifact on its platform launches, and Sync now completes without a module-not-found error (manual check for the first release).
6. No personal access token exists in the repo, remote URL or secrets.

## 10. Open questions

1. Is Intel Mac support required, given the added runner cost and time?
2. Should releases publish automatically, or stay as drafts for a manual review click?
3. Is the repo public or private (affects CI minutes)?
4. Who supplies the app icon files?
5. When do we invest in signing and notarization?
