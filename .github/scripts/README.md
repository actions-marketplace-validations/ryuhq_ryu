# Hub workflow scripts

The release, canary, nightly and images workflows in `.github/workflows/` call these
scripts instead of carrying long inline `run:` blocks. Each script's header
explains what it does, the environment it reads, and why. Steps call them as
`bash .github/scripts/<name>.sh` from the repository root after checkout, so
they do not depend on the executable bit.

| Script | Used by | Purpose |
| --- | --- | --- |
| `version-guard.sh` | release | Fail when the tag differs from the source version. |
| `stable-release-notes.sh` | release | Write notes and create the prerelease. |
| `rolling-prerelease.sh` | canary, nightly | Create this build's prerelease and prune old ones. |
| `nightly-gate.sh` | nightly | Skip a scheduled nightly when nothing changed. |
| `retry-unacquired-jobs.sh` | nightly-retry | Re-run a nightly once when no runner picked a job up. |
| `compile-tui.sh` | all three | Compile the `ryu-cli` terminal client natively. |
| `collect-desktop-installers.sh` | all three | Gather, arch-stamp and rename Tauri bundles. |
| `collect-island-installers.sh` | all three | Gather the Island installers. |
| `build-cargo-target.sh` | all three | `cargo build --release` with the row's features. |
| `assert-feature-set.sh` | all three | Prove the shipped feature set was built. |
| `package-binary.sh` | all three | Name the binary by asset contract and checksum it. |
| `upload-release-assets.sh` | all three | Upload a directory through the assets endpoint. |
| `stable-updater-feed.sh` | release | Publish `latest.json` and `latest-beta.json`. |
| `release-signing-key-gate.mjs` | release | Stop the Core and Desktop builds while no release signing public key is set. |
| `promote-release.sh` | release | Make a `vX.Y.Z` release stable. Any other tag stays a prerelease. |
| `assert-glibc-ceiling.mjs` | all three, images | Fail when a Linux binary needs a newer glibc than the systems or the image it runs on. |
| `smoke-start-image.sh` | images | Start each binary of a built image once before any tag is pushed or deploy hook is called. |

## Workflow notes

These notes describe the workflow files themselves.

### Two `release.yml` files

The hub's `release.yml` is published into the public repository and builds its
stable releases. A `v*` tag pushed in the release procedure reaches the public
repo in the same second as the private one and starts this workflow. A manual
dispatch starts it too. It built the stable releases v0.5.0 and v0.5.1, and its
last job, `promote`, made them stable. The private monorepo has its own
`release.yml`. That workflow builds everything here plus the hub headless
assets and the apps-store sidecar binaries into a draft release. When that
draft is published, `mirror-releases.yml` copies its assets into this
repository's release of the same tag and replaces files of the same name.

They are not copies and must not be kept in sync job for job. The difference is
forced by source availability: the public mirror carries `apps/desktop`,
`apps/island` and `crates/ghost`, which is why the desktop and Island jobs exist
here at all, but not `apps/ghost`, `apps/shadow` or the `apps-store/*` packages.
This workflow therefore cannot build those artifacts. Do not copy the private
`binaries` job here; the code it compiles is not in this repository.

As a result, a release built here has no app sidecar
binaries. Ghost and Shadow archives are owned by the `amajorai/ghost` and
`amajorai/shadow` satellite releases, so Core's downloaders resolve
independently of this hub release. Tag the private repository for the complete
train.

One run per tag: a tag push and a manual dispatch for the same tag used to
leave two full matrices competing for the small public macOS pool, so the
concurrency group cancels the older run. `version-guard` fails a tag that
differs from the mirrored source version, because Tauri names installers from
the source and the mirror lags the private repository.

The headless set is core and gateway (Rust) plus the TUI (Bun, shipped under the
`ryu-cli` asset name) for linux-x86_64, macos-aarch64, macos-x86_64 and
windows-x86_64. The feature-app backends build in their own satellite
repositories. Asset names match Core's updater and installer contract
(`apps/desktop/src-tauri/src/core/install.rs` `OPTIONAL_SIDECARS`,
`release-local.sh`): `<asset>-<os>-<arch>[.exe]`, each with a sibling
`<asset>.sha256` that the installers verify. The public mirror ships no root
`Cargo.toml`, so every manifest builds as its own workspace and its binary lands
in `<manifest-dir>/target/release/`.

### Rolling channels (canary, nightly)

Each canary and nightly build is a prerelease on its own versioned tag
(`v0.5.2-nightly.20261127.341`), and `rolling-prerelease.sh` prunes the channel
to `RETAIN` builds. Until 4 Aug 2026 each channel was one rolling tag that was
deleted and created again on every run, so only the newest build existed. The
versioned tags are safe for the updater: Core never resolves a channel by tag
name. It lists the releases, keeps those whose version is on the channel and
takes the semver maximum (`pick_version_for_channel` in
`apps/core/src/update/mod.rs`).

A rolling build publishes the same runtime set as a stable release: `ryu-core`,
`ryu-gateway` and `ryu-cli` for linux-x86_64, macos-aarch64, macos-x86_64 and
windows-x86_64. The desktop app installs all three for the tag of its own
version (`apps/desktop/src-tauri/src/core/install/stack.rs`) and refuses a set
in which one is missing or reports another version. Until 28 Nov 2026 these
workflows built no `ryu-cli` and nothing for Intel Macs, so no canary or
nightly desktop could finish its local install. The `tui` job stamps the
build's version before it compiles for that reason.

`channel-feed` publishes `latest-<channel>.json`. Without it the desktop finds
no feed for the channel and offers a nightly user the stable build. It runs
after the desktop legs with `if: always()`: one failed platform must not stop
the feed for those that built, and `assemble-channel-feed.sh` leaves out a
platform whose `.sig` is missing.

The nightly's concurrency group does not cancel a run in progress. The schedule
is every three hours and the macOS legs can wait longer than that for a runner.
A cancelled run leaves a release with some assets missing, and the next run's
gate finds the same tree and builds nothing. A waiting run starts when the
first ends and its gate decides.

Only standard hosted runners are used. They are free on a public repository. A
larger runner (a label that ends in `-large` or `-xlarge`) is billed even
there, and without a paid plan GitHub refuses its job at the start.

### Fixed Linux runner labels and the glibc ceiling

A binary linked on a runner starts only where glibc is at least as new as the
runner's. `ubuntu-latest` moves without a commit: in November 2026 it went from
Ubuntu 24.04 (glibc 2.39) to 26.04 (glibc 2.43). On 26 Nov `images.yml` then
pushed a `ryu-core` image that exited at start, because its runtime base
debian:trixie-slim has glibc 2.41, and the canary published a
`ryu-core-linux-x86_64` that needs glibc 2.43.

- The jobs that publish a Linux `ryu-core` or `ryu-gateway` run on the fixed
  label `ubuntu-24.04`. These are the `build` job of release, canary and
  nightly, and `images.yml`. 24.04 is the floor as well, because the prebuilt
  ONNX Runtime that `voice-parakeet` links needs glibc 2.38.
- `assert-glibc-ceiling.mjs` reads the requirement out of each built binary and
  fails above the stated ceiling: 2.39 for release assets (what v0.5.1 needs),
  called by `package-binary.sh` before it copies a Linux binary, and 2.41 for
  the images, called by `images.yml`.
- `images.yml` also builds both images locally, starts every binary in them once
  with `smoke-start-image.sh`, and only then pushes tags and calls the deploy
  hooks, on main only. A manual run on another branch is a dry run.
- The cargo cache key carries the runner label on Linux, because the cache
  action's own key does not tell Ubuntu releases apart.

Move the label only on purpose, together with the ceiling, and for the images
together with the runtime base of both Dockerfiles.

### Release signing key gate

`release-signing-key-gate.mjs` is the first step after checkout in the
`desktop` and `build` jobs, run as
`node .github/scripts/release-signing-key-gate.mjs`. Core's self-update and
Desktop's runtime install verify the publisher's signature over a release's
`SHA256SUMS` only when a public key is compiled in. That key is the repository
variable `RYU_RELEASE_SIGNING_PUBKEY`, or the key in
`apps/core/src/update/release_signing.pub` when the variable is blank.

- With no key, both jobs fail at that step on every platform. `promote` needs
  them, so it is skipped and the release stays a prerelease that holds only the
  CLI and Island assets.
- With a key, the build steps receive the variable and compile it in. Such a
  build refuses every update until the release also carries `SHA256SUMS` and
  `SHA256SUMS.sig` signed with the matching private key. This repository does
  not hold that key, and this workflow neither creates nor checks those two
  files.

The canary and nightly workflows do not pass the variable, so their builds
carry no key.

### Stable is an allowlist

`promote`, the last job, makes a release stable and `releases/latest` only
when its tag has the exact form `vX.Y.Z`. Every other tag, such as
`v1.0.0-rc.1` or `v1.0.0-beta.2`, stays the prerelease that `notes` created
and is never given `--latest`. `stable-updater-feed.sh` follows the same rule:
`latest.json` and `latest-beta.json` are uploaded for a `vX.Y.Z` tag only, and
any other tag gets no feed file at all. Without this rule a release
candidate would be offered to `install.sh`, `install.ps1` and every stable
desktop, because all three resolve `releases/latest`. Core applies the same
rule to itself: stable means no prerelease suffix (`apps/core/src/update/mod.rs`).
The generated release workflow of the apps-store satellites follows it too
(`tools/mirror-satellites-lib/workflows.sh` in the private repository).

`upload-release-assets.sh` replaces a file of the same name (`--clobber`). A
second run for a tag that is already stable therefore replaces published
assets. Once a release carries a signed `SHA256SUMS`, clients built with the
key refuse the replaced files until the manifest is signed again.

Every job checks out the requested tag as `refs/tags/<tag>`, so it builds the
tag and runs the scripts from that tag's tree, also on a manual dispatch from
another ref. A branch of the same name is never built as the tag. To dispatch
a tag whose tree predates these scripts, run the workflow from that tag so its
own inline steps are used: `gh workflow run release.yml --ref <tag> -f tag=<tag>`.

### Who may write

The workflow token of `release.yml` only reads. Four jobs raise it, and none
of them installs or compiles anything: `notes` creates the prerelease,
`publish` attests and uploads the assets, `updater-feed` uploads the feed and
`promote` flips the release.

The jobs that run code this repository does not hold are `tui`, `desktop`,
`island` and `build`. They run the install scripts of electron, esbuild,
koffi, llama.rn and uiohook-napi and every cargo build script, and they keep
the read-only token. Each
ends with "Hand over to publish", an `upload-artifact` step, and `publish`
downloads those artifacts in a fresh job. A dependency script can therefore
not leave a changed `PATH`, `GITHUB_ENV` or script behind for a step that
holds a write token. That token could replace the assets of any release.

- Every install is `bun install --frozen-lockfile`, and no checkout keeps its
  token in `.git/config` (`persist-credentials: false`).
- The provenance attestation is made in `publish`, under the published names,
  for `refs/tags/<tag>` on a tag push. A manual dispatch from a branch is
  attested for that branch, so a check with `--source-ref refs/tags/<tag>`
  refuses its files. A release that is to be signed comes from a tag push.
- The hand-over artifacts are kept for 3 days. `gh run rerun --failed` after
  that finds no files from the legs that passed earlier; start a new run.
- `tools/hub-release-least-privilege.test.mjs` in the private repository pins
  all of this.

Settings that only an owner of the public repository changes, never a
workflow and never an agent: immutable releases (turn them on once `promote`
exists there, so a published stable release can no longer have its assets
replaced), the tag ruleset for `v*`, and the environment that will hold the
OS signing certificates (tags `v*` only, a required reviewer, no bypass for
administrators). The environment must exist with those rules before any job
names it, because GitHub creates a missing environment without rules.

### Desktop signing is optional

The desktop source is source-available here (see `LICENSE-COMMERCIAL.md`), so
it builds on free public runners. Signing is secret-gated: with
`TAURI_SIGNING_PRIVATE_KEY` set on this repository the artifacts are signed and
the updater accepts them; without it the installers still build and download,
they just carry no update signature.

### Signing-key scope during `bun install`

`bun install` is a separate step with no signing key in its environment, so a
malicious dependency `postinstall` script cannot read
`TAURI_SIGNING_PRIVATE_KEY`. The key is introduced only on the tauri-action
step. Residual risk: tauri-action runs the app's `beforeBuildCommand` (the Vite
build), so build-time dependencies still execute with the key in their
environment. The action offers no hook to run that in a key-free step, so the
workflow layer cannot close this.

### Channel branding order

`scripts/release/channel-brand.mjs` stamps the release channel onto the bundle's
OS-registered identity: `productName` becomes "Ryu (Nightly)", "(Canary)",
"(Beta)" or "(Research Preview)", and the icon is re-tinted per channel. It is
derived from the version already stamped into the tree. It runs after
`bun install`, because the icon expansion shells out to the Tauri CLI from
`node_modules`, and before tauri-action, because bundle names are read at bundle
time. It never touches `version`, `mainBinaryName` or `identifier`; the script
header explains why each is off-limits.

### Island runners and Linux headers

The Island's Windows leg is pinned to `windows-2022`, not `windows-latest`.
`windows-latest` is now `windows-2025-vs2026`, which ships only Visual Studio
2026; node-gyp 11 (through electron-rebuild, for `uiohook-napi`) cannot find a
2022 toolchain there and fails with "Could not find any Visual Studio
installation to use". `GYP_MSVS_VERSION` and `npm_config_msvs_version` match
that image. Desktop stays on `windows-latest` because it builds Rust, not
node-gyp natives.

On Linux, `uiohook-napi` compiles libuiohook from source and needs the X11
development headers; without them node-gyp fails with "X11/keysym.h: No such
file". Each missing header only surfaces after the previous one is satisfied, so
the package set was derived from the `src/x11/*.c` includes in one pass:
`Intrinsic.h` (libxt-dev), `Xlib-xcb.h` (libx11-xcb-dev), `Xrandr.h`
(libxrandr-dev), `XKBrules.h` (libxkbfile-dev), `XTest.h` and `record.h`
(libxtst-dev), `Xinerama.h` (libxinerama-dev). The xf86misc headers it also
names are behind a disabled `#ifdef`.

### Rust build dependencies

On Linux the `build` jobs install `pkg-config` and `libssl-dev` for
`openssl-sys`, and `libdbus-1-dev` for `libdbus-sys` (the Linux keyring). macOS
needs only `pkg-config`, which the runner images already ship; the step installs
`pkgconf` only when it is missing. dbus is not installed on macOS: on
`macos-15-intel` that formula pulled in python@3.15, built it from source, and
then failed at `brew link` against the image's own python links (v0.5.3, 11 Dec
2026).

No job installs a system Opus library: `opus` 0.4 builds its bundled libopus
from source through `opusic-sys` (CMake 3.16 or newer) and links it statically,
so `ryu-core` needs no libopus to build or to run. `CMAKE_POLICY_VERSION_MINIMUM=3.5` stays as a
guard for other vendored CMake projects, because CMake 4 refuses projects that
declare a minimum below 3.5.

### Attestation retry

Sigstore's Rekor log sometimes answers 500 "error creating tlog entry" (five
legs of the v0.5.2 run). In `release.yml` every "Attest build provenance" step
runs with `continue-on-error`; when it fails, the job waits 60 seconds and runs
the same pinned action once more. A second failure fails the job, so no release
is promoted with an unattested asset.

### Island update feed

`electron-builder` writes `latest.yml`, `latest-mac.yml` and `latest-linux.yml`
plus `*.blockmap` next to the installers. `collect-island-installers.sh` keeps
them, so they are uploaded with the installers. electron-updater in the Island
reads them from the release (`publish` in `apps/island/electron-builder.yml`);
without them the Island cannot see an update. `builder-debug.yml` is not kept.
