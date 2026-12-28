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
# not one link into zsh/. The dry run stops here on a conflict; without one, the
# folder gets a link for each file right away.
if [[ "$HOME/.zsh" -ef zsh/.zsh ]]; then
  stow -n zsh
  rm "$HOME/.zsh"
  mkdir "$HOME/.zsh"
  stow zsh
fi
mkdir -p "$HOME/.zsh"

if [[ ! -d GenAI ]]; then
  stow -R "${PACKAGES[@]}"
  exit 0
fi

# On Linux ~/.claude/settings.json is a rendered regular file, not a link, so
# stowing the claude package would conflict. Same handling as the ansible role.
stow_genai() {
  if [[ "$(uname -s)" == "Darwin" ]]; then
    stow -d GenAI -t "$HOME" "$@" -R "${GENAI_PACKAGES[@]}"
  else
    stow -d GenAI -t "$HOME" "$@" -R --ignore='\.claude/settings\.json' claude &&
      stow -d GenAI -t "$HOME" "$@" -R "${GENAI_OTHER_PACKAGES[@]}"
  fi
}

if [[ "$(uname -s)" != "Darwin" ]]; then
  mkdir -p "$HOME/.claude"
fi

# Find conflicts while every link is still in place.
if ! dry_run="$(stow_genai -n 2>&1)"; then
  printf '%s\n' "$dry_run" >&2
  exit 1
fi

# Take GenAI's links out of the shared folders first. GenAI/ is inside this stow
# folder, so stow -R below would take those links for its own and fail on them.
# That also rules out a dry run of the root packages, so a conflict there puts
# GenAI's links back.
stow -d GenAI -t "$HOME" -D zsh herdr-app
if ! stow -R "${PACKAGES[@]}"; then
  stow -d GenAI -t "$HOME" zsh herdr-app
  exit 1
fi

if [[ "$(uname -s)" != "Darwin" && -L "$HOME/.claude/settings.json" ]]; then
  rm "$HOME/.claude/settings.json"
fi
stow_genai
if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "run ~/dotfiles/GenAI/scripts/claude-settings-render to render ~/.claude/settings.json"
fi
