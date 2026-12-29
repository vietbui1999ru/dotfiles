---
status: approved
branch: issue/331-headroom-dash
work_type: feature
issue: 331
scope:
  - headroom/**
  - scripts/headroom-install
  - scripts/headroom-doctor
  - scripts/tests/test_headroom_dash.py
  - systemd/.config/systemd/user/headroom-*.service
  - launchd/Library/LaunchAgents/com.vietbui.headroom-*.plist
  - ansible/roles/agents/tasks/main.yml
  - docs/workflows/headroom-proxy.md
  - docs/specs/2026-11-30-headroom-dash*
---
# SPEC: Two loopback Headroom proxies, merged dashboard served from 8787 (issue #331)

## Objective

Reduce the Headroom surface on the host to two loopback proxy ports. Serve the merged dashboard from the 8787 proxy. Remove the separate 8790 dashboard server.

Success: on a full Linux box and on the Mac, Headroom listens only on `127.0.0.1:8787` and `127.0.0.1:8788`. The merged dashboard loads at `http://127.0.0.1:8787/hr/` and shows both proxies.

### Decisions (user, 2026-11-30)

- Two proxies stay. `8787` serves Claude Code (Codex later). `8788` serves OpenCode Go for Pi and OpenCode.
- The 8790 static server is removed. The custom dashboard (`headroom/dashboard/`) stays and moves to the 8787 proxy.
- No tailnet or LAN access to any Headroom port.
- herdr (app and core) stays. Orca was removed in #257; no change.
- The OAuth2 upstream extension is not used. Clients keep their own credentials (Claude subscription OAuth, the Pi OpenCode Go key), and the proxy passes them through.

### Design

1. **Extension.** A new package `headroom/extension/` (`pyproject.toml` and `hrdash/__init__.py`) declares the entry point `hrdash` in the group `headroom.proxy_extension`. Its `install(app, config)` mounts `headroom/dashboard/` at `/hr` with Starlette `StaticFiles(html=True)`. It adds no other route and no middleware. Headroom keeps its own `/dashboard`.
2. **Evidence (headroom 0.45.0, 2026-11-30).** `headroom/proxy/extensions.py` allows an extension to "add routes or health endpoints". Extensions install before every built-in route (`server.py:4612`), so no built-in route shadows `/hr`. A test package mounted at `/hr` loaded with `--proxy-extension hrdash`. The default CORS rule allows only loopback origins, with `allow_credentials=False`. So the page on 8787 reads `127.0.0.1:8788/stats` from the browser, and `app.js` keeps its fetch logic. `StaticFiles` blocks path traversal and does not follow symlinks.
3. **Install.** A new script `scripts/headroom-install` installs from the main checkout only. The checkout is `$DOTFILES`, default `$HOME/dotfiles`. The script refuses a checkout that is a linked worktree. It runs `git -C "$DOTFILES" rev-parse --path-format=absolute --git-dir --git-common-dir` and refuses when the two paths differ. It runs `uv tool install --reinstall --python 3.13 "headroom-ai[<extras>]==0.45.0" --with-editable $DOTFILES/headroom/extension`. The extras come from `HEADROOM_EXTRAS`, default `all`. The script is idempotent. It skips the install and exits 0 when the tool reports version 0.45.0 and `hrdash.__file__` in the tool env is under `$DOTFILES/headroom/extension`. It prints the line `headroom-install: installed` only when it installs.
4. **Proxy units.** `headroom-proxy.service` and `com.vietbui.headroom-proxy.plist` add `--proxy-extension hrdash`. Both launchd plists add `--host 127.0.0.1`, so the bind no longer depends on the default. The 8788 proxy loads no extension.
5. **Removals.** Delete `launchd/Library/LaunchAgents/com.vietbui.headroom-dash.plist` and `systemd/.config/systemd/user/headroom-dash.service`. Remove `headroom-dash.service` from the ansible service loop.
6. **Ansible order.** The role runs these tasks in this order:
   - `scripts/headroom-install`, registered, with `changed_when` on the `headroom-install: installed` line;
   - stop and disable `headroom-dash.service` on every run, with `failed_when: false` and no guard (the dotfiles role may have pruned the link already, while the unit still runs);
   - after that, remove the `~/.config/systemd/user/headroom-dash.service` link when it exists;
   - `daemon_reload`, then start the services in the loop;
   - restart `headroom-proxy.service` when the install task changed, or when `/proc/<MainPID>/cmdline` of the running unit lacks `hrdash`. The unit file is not the signal: after `daemon_reload` it already names `hrdash` while the old process still runs.
7. **No remote access.** Remove the `tailscale serve` guidance from the ansible comment and from both proxy units. Each says: loopback only, no remote access.
8. **Doctor.** `scripts/headroom-doctor` adds two checks, the same on Linux and macOS. `GET http://127.0.0.1:8787/hr/` returns 200 (`dashboard` up or DOWN). A TCP connect to `127.0.0.1:8790` with `curl --connect-timeout 0.3` fails (`8790` closed or OPEN). An OPEN 8790 makes the doctor exit 1. The doctor does not use `ss` for this check, because macOS has no `ss`.
9. **Docs.** `docs/workflows/headroom-proxy.md` describes the extension, the install script, the `/hr/` URL and the removal of 8790. The Mac install line becomes `HEADROOM_EXTRAS=proxy,pytorch-mps scripts/headroom-install`, the extras that line 140 records today. The line `uv tool upgrade headroom-ai` is replaced: an upgrade changes the pin in `scripts/headroom-install`. A Mac section in STE gives the launchd steps:
   - `launchctl bootout gui/$(id -u)/com.vietbui.headroom-dash`;
   - remove the `~/Library/LaunchAgents/com.vietbui.headroom-dash.plist` link;
   - `launchctl bootout` and then `launchctl bootstrap` for `com.vietbui.headroom-proxy` and `com.vietbui.headroom-zen`.

## Acceptance Criteria
- AC-1: `hrdash.install` mounts exactly one route at `/hr` that serves `headroom/dashboard/index.html`, and adds no middleware. The test uses a fake app object, so it needs no FastAPI.
  verify: `python3 -m unittest discover -s scripts/tests -p test_headroom_dash.py -k ext_mount`
- AC-2: `scripts/headroom-install --dry-run` prints the pinned install command with `--reinstall`, `headroom-ai[all]==0.45.0` and `--with-editable <DOTFILES>/headroom/extension`, and changes nothing. With `HEADROOM_EXTRAS=proxy,pytorch-mps` it prints `headroom-ai[proxy,pytorch-mps]==0.45.0`. With `DOTFILES` set to a linked worktree it exits 1 and installs nothing. With `DOTFILES` set to a main checkout and the script run from a subdirectory, it does not refuse. With a fake tool env that reports 0.45.0 and an `hrdash` under `$DOTFILES`, it prints no install line and exits 0.
  verify: `python3 -m unittest discover -s scripts/tests -p test_headroom_dash.py -k installer`
- AC-3: A proxy started with `--proxy-extension hrdash` on a free loopback port answers `GET /hr/` with 200 and the dashboard title, and answers `GET /stats` with 200. The test does not use the user tool. It runs `uv tool install "headroom-ai[proxy]==0.45.0"` with `--with-editable` on the extension of the checkout under test, into a temporary `UV_TOOL_DIR` and `UV_TOOL_BIN_DIR`. It starts that proxy with `HEADROOM_OFFLINE=1` and `HEADROOM_BEACON=off`. It skips with a printed reason only when `uv` is missing. The root session's report must show the test ran, not skipped.
  verify: `python3 -m unittest discover -s scripts/tests -p test_headroom_dash.py -k live_proxy`
- AC-4: No unit or plist names port 8790 or `headroom-dash`, and no unit, plist or ansible file names `tailscale serve`. AC-6 covers the ansible service loop. The ansible stop task, the doctor check and the doc removal note may name 8790 or `headroom-dash`.
  verify: `! git grep -n -E "8790|headroom-dash" -- systemd launchd headroom && ! git grep -n "tailscale serve" -- ansible systemd launchd`
- AC-5: The 8787 unit and plist pass `--proxy-extension hrdash`. Both plists pass `--host 127.0.0.1`. The 8788 unit and plist pass no `--proxy-extension`.
  verify: `python3 -m unittest discover -s scripts/tests -p test_headroom_dash.py -k unit_flags`
- AC-6: The ansible role calls `scripts/headroom-install` with `changed_when` on its install line, has no `headroom-dash.service` in the service loop, stops and disables `headroom-dash.service` on every run with `failed_when: false` and no guard, removes its link after the stop and before `daemon_reload`, and restarts `headroom-proxy.service` when the install changed or the running process command line (`/proc/<MainPID>/cmdline`) lacks `hrdash`.
  verify: `python3 -m unittest discover -s scripts/tests -p test_headroom_dash.py -k role_tasks`
- AC-7: With stub `systemctl`, `ss`, `curl` and `zsh` on PATH that make a baseline run exit 0, `scripts/headroom-doctor` reports `dashboard` and `8790` and exits 0. When only the 8790 stub changes to open, it exits 1 and prints `8790` with `OPEN`.
  verify: `python3 -m unittest discover -s scripts/tests -p test_headroom_dash.py -k doctor_port`
- AC-8: The existing Headroom tests still pass with no edit.
  verify: `for t in measure prune workflow; do python3 -m unittest discover -s scripts/tests -p test_headroom_$t.py || exit 1; done && node --test scripts/tests/headroom-*.test.mjs`
- AC-9: On the Mac and on a full Linux box, after `scripts/headroom-install` and a proxy restart, `lsof -iTCP -sTCP:LISTEN` (Mac) or `ss -ltn` (Linux) shows Headroom only on `127.0.0.1:8787` and `127.0.0.1:8788`. `http://127.0.0.1:8787/hr/` shows both proxy cards, and `scripts/headroom-doctor` exits 0.
  verify: manual: needs the Mac and a full Linux box with running proxies

## Boundaries
### Always
- Bind every Headroom process to `127.0.0.1`.
- Pin `headroom-ai` to `0.45.0`.
- Keep client credentials with the client. The proxy injects no credential.
### Ask first
- A third proxy port, or any bind address other than `127.0.0.1`.
- A change to Pi routing (`scripts/pi-headroom-models`, `pi/.pi/agent/extensions/headroom.ts`) or to the shell gate in `zsh/.zsh/headroom.zsh`.
- A Headroom version other than `0.45.0`.
### Never
- Set `HEADROOM_CORS_ORIGINS` to `*`, or turn on `HEADROOM_ALLOW_UNAUTHENTICATED_BIND`.
- Use the `headroom-oauth2` extension.
- Edit the existing Headroom tests.

## Open Questions
- Mac extras: the doc records `headroom-ai[proxy,pytorch-mps]` on the Mac. The `proxy` extra must still provide the extension entry-point loader; AC-9 confirms it on the Mac.
- The editable install serves the main checkout copy of `headroom/dashboard/`. On this Linux host the checkout is `~/repos/agent-harness/dotfiles`, so it sets `DOTFILES`. A dashboard change goes live after a pull and a proxy restart.
- Codex on the dashboard is out of scope. `app.js` gets a third card when Codex has its own route.
- Worker VMs are out of scope. agent-harness #130 covers Headroom for Pi workers.
