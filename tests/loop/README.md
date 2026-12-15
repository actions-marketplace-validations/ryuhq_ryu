# The v1 loop test

Ryu v1 ships when one loop works every time on Windows, macOS and Linux:
install, sign in, pick an agent, chat, connect an app, run a routine. These
files test that loop. They need plain Node 20 or newer and nothing else: no
bun, no `bun install`, no package. The stubs are Node too, so Core starts the
stub MCP server with the same Node binary that runs the test.

| File | What it is |
|---|---|
| `loop.mjs` | The loop steps and their checks, through Core's HTTP API |
| `run.mjs` | Layer (a): starts the stub model and an isolated Core, runs `loop.mjs`, stops both |
| `launch.mjs` | Layer (c): starts the installed desktop app, checks its Core, quits it |
| `lib.mjs` | Shared helpers: isolated environment, process control, HTTP, app window screenshots |
| `stub_llm.mjs` | OpenAI-compatible stub model on `127.0.0.1:18999`, answers `LOOP-OK ...` |
| `stub_mcp.mjs` | stdio MCP server with one tool, `loop_echo` (no network socket) |
| `fetch.sh` | Downloads release assets and verifies each against its `.sha256` |
| `install-app.sh` | Installs the desktop app silently on a throwaway CI runner |

The workflow is `.github/workflows/loop.yml` (dispatch it with a release tag).

## The steps (loop.mjs)

1. **install** - `GET /api/health` answers 200 (waits up to 120 s).
2. **sign_in** - `GET /api/agents` with the node token answers 200. The status
   without a token is recorded, not checked: a real account sign-in needs a
   person, so this layer proves the node credential instead.
3. **pick_agent** - `GET /api/agents` lists `ryu`, and it does not say
   `installed: false` (waits up to 300 s for the managed agent install).
4. **chat** - `POST /api/chat/stream` with `agent_id: "ryu"`; the streamed reply
   contains `LOOP-OK`, which only the stub model sends.
5. **connect_app** - `POST /api/mcp/servers` adds `stub_mcp.mjs`, `GET
   /api/mcp/tools` lists `loop_echo`, and `POST /api/mcp/tools/call` echoes.
6. **run_routine** - `POST /heartbeat/jobs` with an agent target, `POST
   /heartbeat/jobs/:id/run`, then `GET /heartbeat/jobs/:id` until
   `last_outcome` is `success`.

A failed step is recorded and the next step still runs. Every step writes
`steps/NN-name.json` (requests, statuses, reply excerpts, the token redacted).
`loop-report.json` holds one line per step with its time; the exit code is 0
only when every step passed.

## Screenshots

Off by default. `--shots on` saves `shots/NN-name.png` per step, and each shot
holds the app's own window only, never the rest of the screen: on Windows the
window is drawn with `PrintWindow`, on macOS `screencapture -R` takes the
window's bounds, on Linux `xdotool` finds the window and `import -window` saves
it (both must be installed). Layer (a) starts no window, so there a step with
shots on records `shot_error` instead of a picture. A shot that fails never
falls back to the whole screen.

## The merge gate (merge-gate.sh)

Every change reaches main through one combined merge branch, and that branch
runs this loop once before main moves. Nothing runs per branch.

```bash
# on build-1, user depbuild, in a clean checkout of the merge branch, inside the build lock
bash tests/loop/merge-gate.sh run <out-dir>
# right before the fast-forward of main
bash tests/loop/merge-gate.sh check <out-dir> <full commit hash>
```

`run` builds `ryu-core` and `ryu-gateway` from that exact tree (debug profile,
default features, `CARGO_BUILD_JOBS=2` unless set), runs layer (a) and writes
`<out-dir>/loop-gate.result` as `pass|fail <commit> <UTC time> <exit code>`.
`check` exits 0 only for `pass` on exactly the commit main is about to move
to. Any other answer, a missing result or a commit added after the run means
main stays where it is until the loop passes on the new head. The window check
(layer c) runs on the public repo through `loop.yml` against the canary and
release tags built from the new main.

## Layer (a): run the loop against an isolated Core

```bash
REPO=ryuhq/ryu bash tests/loop/fetch.sh <tag> bin ryu-core-linux-x86_64 ryu-gateway-linux-x86_64
node tests/loop/run.mjs --core-bin bin/ryu-core-linux-x86_64 \
  --gateway-bin bin/ryu-gateway-linux-x86_64 --run-dir /tmp/ryu-loop-run --out loop-out
```

`run.mjs` refuses a `--run-dir` that is not empty and refuses to start when any
of ports 17980 to 17999 or 18999 is in use. It starts Core with its own data
folder and nothing from the calling shell's `RYU_*`, `SHADOW_*`, `GHOST_*` or
credential variables:

- `RYU_DIR=<run-dir>/data`, `RYU_PROFILE=release`, `RYU_PORT_OFFSET=10000`,
  `RYU_BIND=127.0.0.1:17980` (loopback only)
- `RYU_KEYCHAIN=off` with a random `RYU_MASTER_KEY`, and a random 64 character
  `RYU_TOKEN` made for this run only
- `RYU_SKIP_PATH_PROFILE_UPDATE=1`, `RYU_SKIP_LOCAL_STACK_INSTALL=1`,
  `RYU_DOWNLOADS_AUTORESUME=0`, analytics and crash reports off
- `LOCAL_LLM_URL` and `RYU_DEFAULT_LLM_BASE_URL` at `http://127.0.0.1:18999/v1`
  (the stub model, as the node's default provider with a placeholder key)
- its own home folder `<run-dir>/home` (POSIX) and npm cache, so agents that
  Core starts through npx install as on a new machine and never touch the
  caller's cache
- `RYU_MARKETPLACE_API_URL=http://127.0.0.1:1` (refused, so the loop proves it
  needs no marketplace; `--marketplace on` lifts it)
- `RYU_SHADOW_RELEASE_URL` and `RYU_GHOST_RELEASE_URL` set to a refused
  loopback URL, so Core cannot download Shadow or Ghost (see "Shadow" below)

It stops what it started by process id (never by program name) and writes
`run-report.json` with whether bun is on PATH, the step results, whether Core exited
early, and which `shadow` or `ryu-projects` binaries landed in the data folder.

## Layer (c): the installed app

```bash
bash tests/loop/install-app.sh installer Apps   # prints app=... and identifier=...
node tests/loop/launch.mjs --app <app binary> --identifier <bundle id> \
  --data /tmp/ryu-launch --out launch-out [--core-bin ... --gateway-bin ...]
```

`launch.mjs` writes `<data>/state/nodes.json` with this machine as the default
node, starts the app binary directly (so the environment reaches it), and
checks in order: the app is alive after 60 s; its Core answers `/api/health` on
17980 and `GET /api/agents` lists `ryu`; the app is still alive; and after a normal quit
(`osascript quit app id` on macOS, a close request on Windows, SIGTERM on Linux)
Core stops answering within 15 s. Run `install-app.sh` on throwaway runners only.

## Shadow

A release-profile Core starts Shadow on a fresh node after downloading it. The
run blocks that download, so no Shadow binary exists and none starts. Even a
started Shadow would capture nothing: with no consent record and no
`SHADOW_CAPTURE_KINDS`, every capture kind is off, and the environment the test
gives Core has no `SHADOW_*` variable. `run-report.json` lists any `shadow`
binary found in the data folder afterwards; the list should be empty.

## What this does not prove

A real account sign-in, a real model, OAuth app connections, the window UI
(chat in the window), and macOS Intel. A failing chat step on a machine without
bun is expected until Core ships bun for the default agent.
