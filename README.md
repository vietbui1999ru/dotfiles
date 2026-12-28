# dotfiles

Personal configuration for macOS and Linux, managed with [GNU Stow](https://www.gnu.org/software/stow/). Each top-level directory is a stow package that mirrors its layout under `$HOME`. Ansible provisions fresh Linux machines, and mise pins the dev tools. Theme: Catppuccin Macchiato.

Everything for AI-assisted coding (Claude Code, Codex, OpenCode, Pi, their scripts, rules and docs) is in [`GenAI/`](GenAI/README.md).

```mermaid
flowchart LR
  repo["dotfiles repo"] --> stow["stow packages"]
  repo --> genai["GenAI/ stow packages"]
  stow --> home["$HOME configs"]
  genai --> home
  repo --> ans["Ansible"]
  ans --> linux["Linux machines"]
```

## Prerequisites

- git, with SSH access to GitHub (the `llm-wiki` submodule uses an SSH URL)
- macOS: [Homebrew](https://brew.sh)
- Linux: Ubuntu or Debian for the bootstrap script, or Ansible for other targets

## Installation

macOS:

```sh
git clone --recurse-submodules git@github.com:vietbui1999ru/dotfiles.git ~/dotfiles
cd ~/dotfiles && brew bundle      # Brewfile: stow, tmux, herdr, kitty, ...
./scripts/bootstrap-dirs.sh       # create directories, materialize default configs
./scripts/restow.sh               # symlink configs into $HOME
mise install                      # dev CLIs and runtimes
```

Linux (Ubuntu desktop, from the box itself):

```sh
curl -fsSL https://raw.githubusercontent.com/vietbui1999ru/dotfiles/main/scripts/bootstrap-ubuntu.sh | bash
```

### jj (default VCS)

`jj` (Jujutsu) is the default VCS for both the human and agent sessions. Each
checkout or worktree is colocated with git (`jj git init --colocate`), so
agent-review, `spec`, `floor-guard` and session-band keep reading git state.
Agents commit only through `GenAI/scripts/commit-funnel`, which in jj mode also tracks
the paths, moves the bookmark and runs `git switch <branch>`; inside agent
worktrees plain `git commit`/`jj commit` and other branch moves are blocked (see
the "Git history" section of `GenAI/shared/research-tool-routing.md` and
`GenAI/docs/workflows/worktree-guard-bandaid.md`). The workflows below are the human's. Claude's `settings.json` allows `jj` and denies
pushing or moving `main`/`master`.

Three workflows:

- **Review Pi's commits by rewriting**, after its pueue task finishes:
  `jj log -r 'main..feat/x'`, then `jj abandon` / `jj squash --from A --into B` /
  `jj split -r C`, then `jj git push -b feat/x`. Undo with `jj op undo`.
- **Sync a branch without merge commits:** `jj git fetch && jj rebase -b feat/x -d main@origin`.
- **Quick tweak:** `jj new main`, edit, `jj file track <path>`,
  `jj describe -m ...`, `jj bookmark create fix/x -r @`, `jj git push -b fix/x`,
  `gh pr create`.

After any jj operation git HEAD is detached, so run `git switch <branch>` before
running agents or `spec`. Never rewrite a branch that a running Pi worktree has
checked out.

## Updating

After editing or adding a package, re-run `./scripts/restow.sh`. It is idempotent and is the source of truth for the packages it manages: `zsh starship mise nvim tmux tmuxinator kitty git jj herdr herdr-app` from the repo root, then `zsh claude opencode pi codex herdr-app` from `GenAI/`. Packages not in that list (`omniwm`, `aerospace`, `sketchybar`, `mouseless`, `GenAI/launchd`, `i3`) are stowed by hand where used, and `i3` is applied by Ansible on Linux. Back up an existing live config before the first stow of a package.

Upgrade mise-managed tools with `mise up`, not `brew upgrade`. Machine-local shell overrides go in `~/.zshrc.local` (untracked). To refresh the wiki submodule pin: `git submodule update --remote GenAI/repos/llm-wiki`.

## What's inside

- Shell and terminal: zsh, starship, kitty, tmux and tmuxinator, herdr
- Editor: Neovim
- Version control: git, jj (default VCS), `gh` with `gh-stack`
- Tooling: mise for CLIs and runtimes, Homebrew for the rest
- macOS desktop: OmniWM (`omniwm/`, keys in `omniwm/.config/omniwm/README.md`), mouseless; AeroSpace and sketchybar are kept for rollback but do not start. Linux desktop: i3
- AI setup: `GenAI/`, see its README
- Docs: workflows in `docs/workflows/`, plans in `docs/plans/` and `docs/superpowers/`
