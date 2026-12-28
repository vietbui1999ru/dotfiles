#!/usr/bin/env bash
# restow.sh
# Restow all managed stow packages. Safe to re-run — stow -R is idempotent
# and works whether or not a package was previously stowed.
#
# Usage: ./scripts/restow.sh

set -euo pipefail
cd "$(dirname "$0")/.."

PACKAGES=(zsh starship mise nvim tmux tmuxinator kitty git jj herdr herdr-app)

# The AI packages live in GenAI/ and are stowed from there when that folder exists.
# codex carries only hooks.json: the rest of ~/.codex is machine state
# (auth.json, sessions/) or holds credentials (config.toml), so it stays untracked.
GENAI_PACKAGES=(zsh claude opencode pi codex herdr-app)
GENAI_OTHER_PACKAGES=(zsh opencode pi codex herdr-app)

# herdr writes sockets, logs and session*.json into ~/.config/herdr. If the
# folder is missing, stow links the whole ~/.config/herdr directory into the
# repo and herdr writes that state into ~/dotfiles/herdr/. Creating the real
# folder first makes stow link only config.toml. The Herdr app does the same
# in ~/.config/herdr-app (keys.error, layouts, mods), so only keys.json, the
# layouts/ and mods/ folder links here. layouts/ is created first so stow links
# only the layout files this repo ships (Herdr replaces its shipped layouts). mods/ is created first so stow links only the mod
# folders this repo ships, not the whole directory with Herdr's own mods.
mkdir -p "$HOME/.config/herdr" "$HOME/.config/herdr-app" "$HOME/.config/herdr-app/mods" "$HOME/.config/herdr-app/layouts"

# zsh and herdr-app come from both stow folders, so ~/.zsh must be a real folder,
# not one link into zsh/.
if [[ "$HOME/.zsh" -ef zsh/.zsh ]]; then
  rm "$HOME/.zsh"
fi
mkdir -p "$HOME/.zsh"

# Take GenAI's links out of the shared folders first. GenAI/ is inside this stow
# folder, so stow -R below would take those links for its own and fail on them.
if [[ -d GenAI ]]; then
  stow -d GenAI -t "$HOME" -D zsh herdr-app
fi

stow -R "${PACKAGES[@]}"

if [[ ! -d GenAI ]]; then
  exit 0
fi

if [[ "$(uname -s)" == "Darwin" ]]; then
  stow -d GenAI -t "$HOME" -R "${GENAI_PACKAGES[@]}"
else
  # On Linux ~/.claude/settings.json is a rendered regular file, not a link, so
  # stowing the claude package would conflict. Same handling as the ansible role.
  mkdir -p "$HOME/.claude"
  if [[ -L "$HOME/.claude/settings.json" ]]; then
    rm "$HOME/.claude/settings.json"
  fi
  stow -d GenAI -t "$HOME" -R --ignore='\.claude/settings\.json' claude
  stow -d GenAI -t "$HOME" -R "${GENAI_OTHER_PACKAGES[@]}"
  echo "run ~/dotfiles/GenAI/scripts/claude-settings-render to render ~/.claude/settings.json"
fi
