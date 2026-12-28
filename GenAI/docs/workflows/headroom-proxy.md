# Headroom proxy for agent panes

Agent CLIs started in a herdr pane, a Herdr app terminal or a Paseo terminal send their model traffic
through [Headroom](https://github.com/chopratejas/headroom), a local proxy that
compresses tool output and other context before it reaches the provider. On a
Linux agent box every shell is routed, so tmux and a plain SSH session get it
too.

## Pieces

| Piece | What it does |
| --- | --- |
| `GenAI/launchd/.../com.vietbui.headroom-proxy.plist` | Proxy on `127.0.0.1:8787` for Claude Code (Anthropic) and Codex. It loads the `hrdash` extension. Codex traffic from a ChatGPT login is detected and forwarded to `chatgpt.com/backend-api/codex`. |
| `GenAI/launchd/.../com.vietbui.headroom-zen.plist` | Proxy on `127.0.0.1:8788` for the OpenCode Go subscription (`opencode-go`). Both the OpenAI-style and the Anthropic-style upstreams point at Zen Go, because one proxy has a single upstream per API style. |
| `GenAI/systemd/.config/systemd/user/headroom-proxy.service`, `headroom-zen.service` | The same two proxies as systemd user units on Linux, stowed from the `systemd` package. The agents role enables and starts them, with `Restart=always` and logs in the journal. |
| `GenAI/zsh/.zsh/headroom.zsh` | On macOS, in herdr panes (`HERDR_ENV=1`), Herdr app terminals (`HC_TERMINAL_ID` set) and Paseo terminals (`PASEO_TERMINAL_ID` set), when 8787 answers `/livez` at shell start: exports `ANTHROPIC_BASE_URL` and `ENABLE_TOOL_SEARCH=true`, and wraps `codex` with `-c openai_base_url=...`. On Linux every shell matches while the user's own `headroom-proxy` unit is active and owns the 8787 socket, so herdr, tmux and plain SSH are all routed. Plain terminals on macOS are untouched. |
| `GenAI/headroom/extension/` | The `hrdash` extension. It mounts `GenAI/headroom/dashboard/` at `/hr/` on the 8787 proxy. The 8788 proxy loads no extension. |
| `GenAI/scripts/headroom-install` | Installs Headroom, pinned, with the extension, from the main dotfiles checkout. Run it again after a pin change. |
| `GenAI/scripts/pi-headroom-models` | Writes the `opencode-go` entry of Pi's machine-local `~/.pi/agent/models.json` so Pi uses 8788. `off` removes it. |
| `GenAI/scripts/headroom-doctor` | Read-only check: both ports, the dashboard at `/hr/`, that port 8790 is closed, the unit state, which gate this shell matched, the two Claude Code variables, the `codex` wrapper and Pi's route. Exits 1 when a service or the dashboard is down, port 8790 is open, or a routed shell is not routed. |

Both proxies bind `127.0.0.1` only. There is no remote access to any Headroom port.

Both services run in `cache` mode, which keeps earlier turns frozen so provider
prompt caching still hits. `HEADROOM_BEACON=off` stops the anonymous usage
upload. `HEADROOM_TELEMETRY=off` is avoided because it also turns off the local
`/stats` endpoint.

## Why each tool is wired differently

- **Claude Code** reads `ANTHROPIC_BASE_URL`, and this works with subscription
  OAuth. A custom base URL turns off on-demand tool loading unless
  `ENABLE_TOOL_SEARCH` is set, which would put every MCP tool schema in context.
- **Codex** ignores `OPENAI_BASE_URL`; only the `openai_base_url` config key
  works, so the shell function passes it with `-c` instead of editing the stowed
  `~/.codex/config.toml`.
- **Pi** has no env override for a provider's base URL, so the routing lives in
  `models.json`. `opencode-go` mixes OpenAI-style models, whose client posts to
  `<baseUrl>/chat/completions`, and Anthropic-style models (Claude, MiniMax,
  Qwen), whose client posts to `<baseUrl>/v1/messages`. `modelOverrides` cannot
  set `baseUrl`, so the script copies the Anthropic-style models from Pi's own
  catalog with the proxy URL. Rerun it after a Pi update changes the catalog.
  The file is global for the machine and is not stowed, so a machine without the
  proxy keeps the direct route; the agents role runs the script on full Linux
  boxes. On macOS Pi uses the proxy in every terminal, including pueue tasks; if
  8788 is down, `opencode-go` calls fail until launchd restarts it.
- **OpenCode** is not wired yet. OpenCode v2 runs a shared background service
  that does not see a pane's environment, so an `OPENCODE_CONFIG_CONTENT`
  override in the shell never reaches it. Routing it means editing the global
  `opencode.json` (stowed to every machine) or using `headroom wrap opencode`.
- **`hclaude`** (`headroom wrap claude`) still works and reuses the running
  proxy on 8787.

## Install

### macOS

```sh
cd ~/dotfiles && ./scripts/restow.sh    # links herdr's config too
stow -R launchd     # links the two plists into ~/Library/LaunchAgents
HEADROOM_EXTRAS=proxy,pytorch-mps GenAI/scripts/headroom-install
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.vietbui.headroom-proxy.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.vietbui.headroom-zen.plist
~/dotfiles/GenAI/scripts/pi-headroom-models
```

The plists hardcode `/Users/vietquocbui` in `ProgramArguments` and `PATH`, so a
Mac with another username needs those edited before `launchctl bootstrap`.

Only one process can own port 8787. Quit any `hclaude` session started before
the install, because its own proxy holds the port.

### Linux

```sh
~/dotfiles/scripts/bootstrap-ubuntu.sh --agent
```

The agents role runs `GenAI/scripts/headroom-install` on full agent boxes, stows the
`systemd` package into `~/.config/systemd/user`, enables linger so the units keep running
without a login session, and starts them. It also points Pi at the Zen proxy.
Logs go to the journal instead of `/tmp`. The 4 GB Raspberry Pi class box
(`--agent-lite`) stays off by default because Kompress is memory hungry; opt in
per run with `-e agents_headroom_enabled=true`.

Every shell on the box is routed while your own `headroom-proxy` user unit is
active and 8787 answers, so herdr panes, tmux windows and a plain SSH session
all go through the proxy. An answer on 8787 alone is not trusted: on a box
without the unit, any local process holding that port would receive the API
credentials. A `Type=simple` unit reads active before it binds, so the shell
also checks that every listener on `127.0.0.1:8787` is a socket owned by your UID
(`ss -Hltne`, exact `uid:` field, at least one listener);
another user holding the port fails that, herdr panes included. The macOS gate
does not do this check (single-user Mac, launchd owns the port). The check fails open: a box without the
unit, or a stopped one, exports nothing and shell start is not delayed.

## Check and bypass

```sh
~/dotfiles/GenAI/scripts/headroom-doctor                  # everything, exit 1 on a problem
curl -s http://127.0.0.1:8787/livez                 # health
curl -s http://127.0.0.1:8787/stats | jq .summary   # requests and savings
launchctl print gui/$(id -u)/com.vietbui.headroom-proxy | grep -E 'state|pid'
tail -f /tmp/headroom-proxy.err.log /tmp/headroom-zen.err.log
systemctl --user status headroom-proxy              # Linux
journalctl --user -u headroom-proxy -f              # Linux
env -u ANTHROPIC_BASE_URL claude     # one Claude session without the proxy
command codex                        # one Codex session without the proxy
~/dotfiles/GenAI/scripts/pi-headroom-models off   # Pi back to direct
```

New panes pick the routing up at shell start; panes opened while the proxy was
down stay direct until reopened.

## Merged dashboard

The merged dashboard is at **http://127.0.0.1:8787/hr/**. It shows a card per
proxy (requests by provider, compression, tokens saved, cache hit rate and
busts), a combined card that sums this boot's numbers, and lifetime totals.
Lifetime is shown once, because both proxies write the same
`~/.headroom/proxy_savings.json`. Summing it would double-count.

The `hrdash` extension serves the folder `GenAI/headroom/dashboard/` from the 8787
proxy. The page reads `127.0.0.1:8788/stats` from the browser, and the proxy
allows loopback origins through CORS. Each proxy keeps its own `/dashboard`.

The separate server on port 8790 is removed. No unit or plist serves that port.
`GenAI/scripts/headroom-doctor` fails when 8790 is open.

`GenAI/scripts/headroom-install` installs the extension in editable mode from the main
checkout, so a change to `GenAI/headroom/dashboard/` goes live after merge and pull.
It refuses a linked worktree.

## Move a Mac from the 8790 dashboard

Do these steps once on a Mac that ran `com.vietbui.headroom-dash`.

1. Stop the old server.
   ```sh
   launchctl bootout gui/$(id -u)/com.vietbui.headroom-dash
   ```
2. Remove the link of the old plist.
   ```sh
   rm ~/Library/LaunchAgents/com.vietbui.headroom-dash.plist
   ```
3. Pull the dotfiles and install Headroom with the extension.
   ```sh
   cd ~/dotfiles && git pull && HEADROOM_EXTRAS=proxy,pytorch-mps GenAI/scripts/headroom-install
   ```
4. Stop the two proxies, then start them again.
   ```sh
   launchctl bootout gui/$(id -u)/com.vietbui.headroom-proxy
   launchctl bootout gui/$(id -u)/com.vietbui.headroom-zen
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.vietbui.headroom-proxy.plist
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.vietbui.headroom-zen.plist
   ```
5. Run `GenAI/scripts/headroom-doctor`. The lines `dashboard` and `port 8790` show `up` and `closed`.

## Kompress on the Apple GPU (macOS)

Kompress is Headroom's ML compressor for prose. By default it runs the int8
ONNX model on the CPU. Both macOS services set
`HEADROOM_KOMPRESS_BACKEND=pytorch_mps` to run the fp32 model on the GPU through
Metal Performance Shaders instead. That needs PyTorch in Headroom's tool
environment:

```sh
HEADROOM_EXTRAS=proxy,pytorch-mps GenAI/scripts/headroom-install
```

The Linux units do not set the backend: MPS does not exist there, so they run the
default ONNX CPU model.

Measured on an M1 Pro (2,000 words of prose, model cached): ONNX CPU took 4.1 s
per call and MPS 0.38 s. The fp32 model keeps slightly more text than the int8
one. After a service start the proxy warms the model in the background (about
70 s under launchd, look for `Kompress PyTorch loaded on mps` in the error log);
requests that arrive before then are not blocked, they just skip Kompress. The
first start ever also downloads the PyTorch weights. If the MPS check fails at load, Headroom
falls back to ONNX CPU on its own. The "UNEXPECTED" weight keys logged at load
are the unused pretraining head and are harmless.

To upgrade Headroom, change the pin in `GenAI/scripts/headroom-install`. Then run the
script again with the same `HEADROOM_EXTRAS`.
