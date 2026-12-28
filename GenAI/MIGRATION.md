# Switching a Mac to the GenAI layout

The AI folders moved from the repo root into `GenAI/`. Links in the home folder still point at the old places, so the merge and the relink belong together. Between them, hooks and guards do not load.

Run this in a plain zsh terminal, not from an agent session, one block at a time. Stop at the first command that fails. The commands were rehearsed in a temp home with a copy of the live links; `launchctl`, Codex, Claude and Headroom were not.

## 1. Check first

1. Stop every Claude, Codex, OpenCode and Pi session. `pueue status` must show nothing running.
2. Merge or finish the worktrees in `~/dotfiles/.claude/worktrees/`. They keep the old layout until they are rebased. Git follows the renames, but new files in an old folder must be moved by hand. The live `~/.config/omniwm` links point into the `omniwm` worktree: do not remove it.
3. Update main. On 2026-12-28 four tracked files had uncommitted edits. `aliases.zsh` and mise `config.toml` hold what main already has, so they are dropped, but only when they really match. `zsh/.zshrc` and `claude/.claude/settings.json` stay as uncommitted edits. The untracked `mise/.config/mise/config.local.toml` is ignored by the new main and stays in place.

```sh
mkdir -m 700 ~/genai-switch                                # private: .zshrc holds a key
cd ~/dotfiles
git fetch origin
git diff --quiet origin/main -- zsh/.zsh/aliases.zsh mise/.config/mise/config.toml &&
  git restore zsh/.zsh/aliases.zsh mise/.config/mise/config.toml
git merge --ff-only origin/main
```

4. Check the branch. It is based on main `41d998fa` (PR #363). The first command must say `up to date`, the second must print nothing:

```sh
git merge-base --is-ancestor origin/main refactor/genai-folder && echo "up to date"
git ls-tree --name-only refactor/genai-folder | rg -x 'claude|codex|codex-guardrails-plugin|headroom|launchd|llm-wiki-plugin|opencode|pi|repos|session-band-plugin|shared|specs|systemd|weaknesses'
```

   If main has moved past it, do not rebase in `~/dotfiles`: that switches the live files too early. Rebase a new branch in its own folder, and use `genai-switch` in place of `refactor/genai-folder` from here on, also in the second check. When git stops at a new file in an old folder, it names the place under `GenAI/`: put the file there, `git add` it and run `git rebase --continue`:

```sh rebase
git worktree add -b genai-switch ~/genai-rebase refactor/genai-folder
git -C ~/genai-rebase rebase origin/main
git diff --name-status --diff-filter=A 41d998fa origin/main  # new files: move AI ones into GenAI/ and commit
```

5. Save what the switch is compared with. `before.txt` is main's commit before the merge, for the undo:

```sh
roots=(~/.agents ~/.claude ~/.codex ~/.config ~/.gemini ~/.local/bin ~/.pi ~/.pi-lens ~/.zsh ~/Library/LaunchAgents ~/sync-agent-rules.sh)
git rev-parse HEAD > ~/genai-switch/before.txt
git status --short --ignored > ~/genai-switch/status-before.txt
command find $roots -type l ! -exec test -e {} \; -print | sort > ~/genai-switch/broken-before.txt
```

## 2. Switch

Stop the background jobs:

```sh
for job in automation-miner headroom-proxy headroom-zen; do
  launchctl bootout "gui/$(id -u)/com.vietbui.$job"
done
```

Save the two edits, merge, and put the edits back. `git status --short` must list only these two files; save any other edit the same way first. The full copies are there in case a patch does not apply:

```sh
cd ~/dotfiles
git status --short
cp zsh/.zshrc claude/.claude/settings.json ~/genai-switch/
git diff -- zsh/.zshrc > ~/genai-switch/zshrc.patch
git diff -- claude/.claude/settings.json > ~/genai-switch/settings.patch
git restore zsh/.zshrc claude/.claude/settings.json
git merge --no-ff --no-edit refactor/genai-folder
git rev-parse HEAD > ~/genai-switch/merge.txt
git apply ~/genai-switch/zshrc.patch
git apply --directory=GenAI ~/genai-switch/settings.patch
```

Do not push main before section 4 passes. Git warns that it cannot remove `repos/llm-wiki`. Move that checkout whole, with any work in it, and tell git where it is now:

```sh
rmdir GenAI/repos/llm-wiki
mv repos/llm-wiki GenAI/repos/llm-wiki
echo 'gitdir: ../../../.git/modules/repos/llm-wiki' > GenAI/repos/llm-wiki/.git
git config -f .git/modules/repos/llm-wiki/config core.worktree ../../../../GenAI/repos/llm-wiki
git submodule status GenAI/repos/llm-wiki
```

Git also leaves ignored files behind in the old folders:

| Old place | What to do |
|---|---|
| `claude/.claude/keybindings.json.bak`, `settings.json.bak`, `plugins/config.json.bak`, `plugins/known_marketplaces.json.bak` | move (linked from `~/.claude`) |
| `shared/skills/pele/node_modules/` | move (used by `pele-render`) |
| `pi/.pi/agent/extensions-available/provider-governance/node_modules/` | move |
| `herdr-app/.config/herdr-app/mods/{ai-spend,attention,pi-*}/` (`jsconfig.json`, `gpui-kit.d.ts`) | move |
| `session-band-plugin/.claude-plugin/types/`, `shared/.DS_Store` | move |
| `docs/.pi/`, `scripts/__pycache__/`, `scripts/.pytest_cache/`, and `.agents/`, `.pi/`, `.Codex/` in the root | leave: these folders stay |

```sh
for item in \
  claude/.claude/{keybindings.json,settings.json,plugins/config.json,plugins/known_marketplaces.json}.bak \
  herdr-app/.config/herdr-app/mods/{ai-spend,attention,pi-changes,pi-fleet,pi-monitor,pi-window-bar}/{gpui-kit.d.ts,jsconfig.json} \
  pi/.pi/agent/extensions-available/provider-governance/node_modules \
  session-band-plugin/.claude-plugin/types \
  shared/.DS_Store shared/skills/pele/node_modules
do
  if [[ -e $item ]]; then mv $item GenAI/$item; fi
done
command find claude codex codex-guardrails-plugin headroom launchd llm-wiki-plugin opencode pi repos session-band-plugin shared specs systemd weaknesses herdr-app/.config/herdr-app/mods -type d -empty -delete 2>/dev/null
command ls -d claude codex codex-guardrails-plugin headroom launchd llm-wiki-plugin opencode pi repos session-band-plugin shared specs systemd weaknesses 2>/dev/null
```

The last command must print nothing. An old folder that stays makes `relink` leave its links alone, so compare it with `~/genai-switch/status-before.txt` and move what is left.

Repoint the links. Read the dry run before `--apply`:

```sh
roots=(~/.agents ~/.claude ~/.codex ~/.config ~/.gemini ~/.local/bin ~/.pi ~/.pi-lens ~/.zsh ~/Library/LaunchAgents ~/sync-agent-rules.sh)
~/dotfiles/GenAI/scripts/relink $roots
~/dotfiles/GenAI/scripts/relink --apply $roots
```

`relink` first prints the command that undoes it. Already broken links are reported and left: `com.vietbui.headroom-dash.plist`, `com.vietbui.herdr-sketchybar-bridge.plist`, `~/.local/bin/ao` and three in `~/.gemini/skills`. A link that reaches dotfiles through another link, such as `~/.claude/skills/pele`, is reported and works again once that other link is changed.

Then restow, which adds the new `~/.zsh/genai.zsh`, and write the generated copies again:

```sh
~/dotfiles/scripts/restow.sh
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
roots=(~/.agents ~/.claude ~/.codex ~/.config ~/.gemini ~/.local/bin ~/.pi ~/.pi-lens ~/.zsh ~/Library/LaunchAgents ~/sync-agent-rules.sh)
~/dotfiles/GenAI/scripts/relink $roots                      # 0 links to change
command find $roots -type l ! -exec test -e {} \; -print | sort > ~/genai-switch/broken-after.txt
diff ~/genai-switch/broken-before.txt ~/genai-switch/broken-after.txt   # nothing
git -C ~/dotfiles status --short                            # only .zshrc and settings.json
~/dotfiles/GenAI/scripts/sync-agents --check
bash ~/dotfiles/GenAI/claude/.claude/hooks/tests/enforce-bash-safety.test.sh
launchctl list | command grep vietbui
zsh -ic 'whence -w claude codex opencode jw spec'
```

In a new Claude session, check that the hooks load without errors, that the session band shows, and that an edit to `~/dotfiles/GenAI/shared/AGENTS.md` from the sandboxed shell is refused. In a new Codex session, check that the three `vietbui-dotfiles` plugins load.

## 5. Undo

Stop the agent sessions and the launchd jobs first, as in sections 1 and 2. Put the links back while the script still exists. The newest undo file is the one that `--apply` named:

```sh
~/dotfiles/GenAI/scripts/relink --undo ~/.local/state/genai-relink/undo-*.json(om[1])
```

Save the two edits again, revert the merge, and put them back. Save any other edit the same way first. The merge was made with `--no-ff`, so it is always one merge commit and `-m 1` is right:

```sh
cd ~/dotfiles
git diff -- zsh/.zshrc > ~/genai-switch/zshrc-undo.patch
git diff --relative=GenAI -- GenAI/claude/.claude/settings.json > ~/genai-switch/settings-undo.patch
git restore zsh/.zshrc GenAI/claude/.claude/settings.json
git revert -m 1 --no-edit $(<~/genai-switch/merge.txt)
git apply ~/genai-switch/zshrc-undo.patch ~/genai-switch/settings-undo.patch
```

Move the submodule and the ignored files back:

```sh
rmdir repos/llm-wiki
mv GenAI/repos/llm-wiki repos/llm-wiki
echo 'gitdir: ../../.git/modules/repos/llm-wiki' > repos/llm-wiki/.git
git config -f .git/modules/repos/llm-wiki/config core.worktree ../../../../repos/llm-wiki
git submodule status repos/llm-wiki
for item in \
  claude/.claude/{keybindings.json,settings.json,plugins/config.json,plugins/known_marketplaces.json}.bak \
  herdr-app/.config/herdr-app/mods/{ai-spend,attention,pi-changes,pi-fleet,pi-monitor,pi-window-bar}/{gpui-kit.d.ts,jsconfig.json} \
  pi/.pi/agent/extensions-available/provider-governance/node_modules \
  session-band-plugin/.claude-plugin/types \
  shared/.DS_Store shared/skills/pele/node_modules
do
  if [[ -e GenAI/$item ]]; then mv GenAI/$item $item; fi
done
```

`GenAI/` can still hold empty folders, `.DS_Store`, `__pycache__`, and ignored or new files that a tool or you wrote there since the switch. Set it aside instead of deleting it, and look through it later:

```sh
command find GenAI -type d -empty -delete
if [[ -d GenAI ]]; then mv GenAI ~/genai-switch/GenAI-leftover; fi
```

Remove the links that only the new layout had (at least `~/.zsh/genai.zsh`), then restow and sync the old layout:

```sh
roots=(~/.agents ~/.claude ~/.codex ~/.config ~/.gemini ~/.local/bin ~/.pi ~/.pi-lens ~/.zsh ~/Library/LaunchAgents ~/sync-agent-rules.sh)
command find $roots -type l -lname '*dotfiles/GenAI/*' -print -delete
~/dotfiles/scripts/restow.sh
~/dotfiles/scripts/sync-agent-rules.sh
git diff --stat $(<~/genai-switch/before.txt)               # only .zshrc and settings.json
git status --short --ignored > ~/genai-switch/status-after.txt
diff ~/genai-switch/status-before.txt ~/genai-switch/status-after.txt    # nothing
```

Then undo the two Codex lines and start the launchd jobs again. To switch again later, revert the revert commit first; merging the branch a second time brings nothing back. Keep `~/genai-switch` until the new layout has worked for a while. It holds a copy of `.zshrc` with its key, so delete it after that.
