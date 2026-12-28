# Switching a Mac to the GenAI layout

The AI folders moved from the repo root into `GenAI/`. Links in the home folder still point at the old places, so the merge and the relink belong together. Between them, hooks and guards do not load.

Run this in a plain terminal, not from an agent session. `git`, `stow` and `relink` steps were rehearsed in a temp home; the `launchctl`, Codex and Headroom steps were not.

## 1. Check first

1. Stop every Claude, Codex, OpenCode and Pi session. `pueue status` must show nothing running.
2. Commit or set aside open changes in `~/dotfiles`. On 2026-12-28 these were `claude/.claude/settings.json`, `mise/.config/mise/config.toml`, `zsh/.zsh/aliases.zsh`, `zsh/.zshrc` and the untracked `mise/.config/mise/config.local.toml`. AI lines in the first and third now belong in `GenAI/claude/.claude/settings.json` and `GenAI/zsh/.zsh/genai.zsh`.
3. Merge or finish the worktrees in `~/dotfiles/.claude/worktrees/`. They keep the old layout until they are rebased. Git follows the renames, but new files in an old folder must be moved by hand. The live `~/.config/omniwm` links point into the `omniwm` worktree: do not remove it.
4. Rebase `refactor/genai-folder` on the current `main`, then check that nothing new landed in an old folder: `git ls-tree --name-only HEAD` must not list `claude`, `codex`, `pi`, `opencode` or `shared`.
5. Check that the submodule has no work of its own: `git -C ~/dotfiles/repos/llm-wiki status -sb`.
6. Save the names of the ignored files: `git -C ~/dotfiles status --short --ignored > ~/genai-ignored-before.txt`.
7. Note the current commit for the undo: `git -C ~/dotfiles rev-parse HEAD > ~/genai-before.txt`.

## 2. Switch

Stop the background jobs, merge, and move the submodule:

```sh
for job in automation-miner headroom-proxy headroom-zen; do
  launchctl bootout "gui/$(id -u)/com.vietbui.$job"
done
cd ~/dotfiles
git merge refactor/genai-folder
git submodule update --init GenAI/repos/llm-wiki
mv repos/llm-wiki ~/llm-wiki-old-submodule
```

Git leaves ignored files behind in the old folders. Move the ones that are used:

| Old place | What to do |
|---|---|
| `claude/.claude/keybindings.json.bak`, `settings.json.bak`, `plugins/*.bak` | move to the same path under `GenAI/` (linked from `~/.claude`) |
| `shared/skills/pele/node_modules/` | move (used by `pele-render`) |
| `pi/.pi/agent/extensions/provider-governance/node_modules/` | move |
| `docs/.pi/` | move if you still need it |
| `herdr-app/.config/herdr-app/mods/{ai-spend,attention,pi-*}/` (`jsconfig.json`, `*.d.ts`) | delete the old folders; Herdr writes the files again |
| `session-band-plugin/.claude-plugin/types/`, `scripts/__pycache__`, `scripts/.pytest_cache`, `.DS_Store` | delete or leave |

Then remove the empty folders. An old folder that stays makes `relink` leave its links alone. Compare with `~/genai-ignored-before.txt`: only files of the system part and `/.agents/` may remain at the old places.

Repoint the links. Read the dry run before `--apply`:

```sh
roots=(~/.agents ~/.claude ~/.codex ~/.config ~/.gemini ~/.local/bin ~/.pi ~/.zsh ~/Library/LaunchAgents ~/sync-agent-rules.sh)
~/dotfiles/GenAI/scripts/relink $roots
~/dotfiles/GenAI/scripts/relink --apply $roots
```

`relink` prints the command that undoes it. Already broken links are reported and left: `com.vietbui.headroom-dash.plist`, `com.vietbui.herdr-sketchybar-bridge.plist`, `~/.local/bin/ao` and three in `~/.gemini/skills`.

Then restow, which adds the new `~/.zsh/genai.zsh`, and write the generated copies again:

```sh
~/dotfiles/scripts/restow.sh
~/dotfiles/scripts/bootstrap-dirs.sh
~/dotfiles/GenAI/scripts/sync-agent-rules.sh
```

Codex keeps its own paths. In `~/.codex/config.toml` change:

- `CLAUDE_CODE_PLUGIN_DIRS` to `~/dotfiles/GenAI/session-band-plugin`
- `source` under `[marketplaces.vietbui-dotfiles]` to `/Users/vietquocbui/dotfiles/GenAI`

`headroom-install` links the `/hr` dashboard extension by its path in dotfiles. On 2026-12-28 the installed Headroom did not have that extension, so nothing breaks; run `~/dotfiles/GenAI/scripts/headroom-install` only if you want it. Then start the jobs:

```sh
for job in automation-miner headroom-proxy headroom-zen; do
  launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/com.vietbui.$job.plist
done
```

Open new shells, reload Herdr, and start new agent sessions.

## 3. Other repos that name the old paths

- `~/repos/llm-wiki`: `scripts/link-claude-to-dotfiles.sh` and `scripts/init-claude-setup.sh` write to the old `claude/` and `shared/`, so do not run them before they are changed. Also `.claude/settings.local.json` (permission entries), `claude-setup/rules/applied-ai.md`, `claude-setup/README.md` and `GUIDE.md`. `claude-setup/scripts/install.sh` names `scripts/hooks`, which stays.
- `~/repos/agent-harness`: `tests/fixtures/links.tsv`, `tests/test_repo_tools.py`, `docs/setup.md` and `docs/migration.md`. `harness/tools/paths.py` matches `~/dotfiles` as a whole and needs no change.
- `~/repos/PortfolioVault`, `DiffViewer`, `Commandr`, `github-profile`, `llm-wiki-kit`, `agent-events` and `pi-live-status`: nothing found outside docs, specs and agent records.
- `~/repos/WORK`: many `personal-ai-gateway/specs` files name `~/dotfiles`. They were not read one by one.
- `~/.claude/settings.json` on a Linux box is a rendered copy: pull there, move the links the same way, then run `GenAI/scripts/claude-settings-render`.

Search again on the day: `rg -l 'dotfiles/(scripts|shared|claude|pi|codex|opencode|headroom|session-band-plugin|docs)' ~/repos`.

## 4. Verify

```sh
~/dotfiles/GenAI/scripts/relink $roots                      # 0 links to change
find ~/.claude ~/.codex ~/.config ~/.local/bin ~/.zsh -type l ! -exec test -e {} \; -print
~/dotfiles/GenAI/scripts/sync-agents --check
bash ~/dotfiles/GenAI/claude/.claude/hooks/tests/enforce-bash-safety.test.sh
launchctl list | grep vietbui
zsh -ic 'whence -w claude codex opencode jw spec'
```

In a new Claude session, check that the hooks load without errors, that the session band shows, and that an edit to `~/dotfiles/GenAI/shared/AGENTS.md` from the sandboxed shell is refused. In a new Codex session, check that the three `vietbui-dotfiles` plugins load.

## 5. Undo

```sh
~/dotfiles/GenAI/scripts/relink --undo <file printed by --apply>
cd ~/dotfiles && git revert -m 1 <merge commit>            # without -m 1 if the merge was a fast-forward of one commit
git submodule update --init repos/llm-wiki
rm ~/.zsh/genai.zsh
```

Run `relink --undo` first, because the revert removes the script. Then move the ignored files back, undo the two Codex lines, run `scripts/restow.sh`, `scripts/bootstrap-dirs.sh` and `scripts/sync-agent-rules.sh`, and restart the launchd jobs. Delete `~/llm-wiki-old-submodule` only when the new layout has worked for a while.
