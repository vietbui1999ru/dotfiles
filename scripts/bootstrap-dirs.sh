#!/usr/bin/env bash
# bootstrap-dirs.sh
# Creates directories expected by dotfiles (symlinks, tools, etc).
# Safe to re-run — all operations are idempotent.
#
# Usage: ./scripts/bootstrap-dirs.sh

set -euo pipefail

mkdir -p "$HOME/repos" "$HOME/.local/bin"
echo "✓ ~/repos"

# Git hooks (post-commit, reference-transaction) are tracked in scripts/hooks and linked into the
# repo's common hooks folder by scripts/link-git-hooks.
"${DOTFILES:-$HOME/dotfiles}/scripts/link-git-hooks"

# The AI setup lives in GenAI/. The system parts work without it.
GENAI_BOOTSTRAP="${DOTFILES:-$HOME/dotfiles}/GenAI/scripts/bootstrap-genai.sh"
if [ -x "$GENAI_BOOTSTRAP" ]; then
	"$GENAI_BOOTSTRAP"
else
	echo ""
	echo "Done."
fi
