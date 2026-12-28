#!/usr/bin/env bash
# bootstrap-genai.sh
# Creates the links, default configs and tools that the AI setup expects.
# Called by scripts/bootstrap-dirs.sh. Safe to re-run: all operations are idempotent.
#
# Usage: ./GenAI/scripts/bootstrap-genai.sh

set -euo pipefail

mkdir -p "$HOME/repos" "$HOME/.local/bin"

# pueue stores the full environment of every `pueue add` in its state file. The wrapper,
# ahead of Homebrew's pueue on PATH, drops secret variables before `add` reaches pueue.
ln -sfn "$(cd "$(dirname "$0")" && pwd)/pueue-safe" "$HOME/.local/bin/pueue"
echo "✓ ~/.local/bin/pueue → GenAI/scripts/pueue-safe"
# pueue rewrites state.json by rename, so a chmod on the file does not last; the folder's does.
# Owner-only keeps other accounts out of the state file and the task logs.
for pueue_dir in "$HOME/Library/Application Support/pueue" "$HOME/.local/share/pueue"; do
	if [[ -d "$pueue_dir" ]]; then
		chmod 700 "$pueue_dir"
		echo "✓ $pueue_dir is owner-only"
	fi
done

# Firecrawl, CLI first: the CLI's own skills (curated in GenAI/shared/firecrawl-skills.txt) are the
# default for every harness, and the key-loading shim is linked. The research-tool routing
# (Context7 vs Ketch vs Firecrawl) lives in GenAI/shared/research-tool-routing.md, not in a skill copy.
"${DOTFILES:-$HOME/dotfiles}/GenAI/scripts/firecrawl-setup.sh"

# Project-view CLI uses the same opt-in bootstrap path as agent-session.
if [ -x "$HOME/dotfiles/GenAI/scripts/agent-project" ]; then
	ln -sf "$HOME/dotfiles/GenAI/scripts/agent-project" "$HOME/.local/bin/agent-project"
	echo "✓ ~/.local/bin/agent-project → ~/dotfiles/GenAI/scripts/agent-project"
fi

# Shared personal skills are symlinked so Claude and Pi cannot drift. Never
# overwrite a real existing destination: it may be a user-managed fork.
# ~/.agents/skills is Pi's global skill directory too, so this loop is the list Pi
# sees; a skill that is Claude-only is linked further down, under ~/.claude.
link_shared_skill() {
	local name="$1"
	local src="$HOME/dotfiles/GenAI/shared/skills/$name"
	local dest="$HOME/.agents/skills/$name"
	[[ -f "$src/SKILL.md" ]] || return 0
	if [[ -e "$dest" && ! -L "$dest" ]]; then
		echo "⚠ ~/.agents/skills/$name is a real directory; left as a deliberate fork"
		return 0
	fi
	mkdir -p "$(dirname "$dest")"
	ln -sfn "$src" "$dest"
	echo "✓ ~/.agents/skills/$name → GenAI/shared/skills/$name"
}

for shared_skill in approval-workflow delegate-pi kanban-status grill-me verify-spec pele design-brief repo-docs context-switch; do
	link_shared_skill "$shared_skill"
done

# Claude-only skills: gh-stack (stacked PRs are an interactive review workflow), the
# vendored superpowers process skills and the Matt Pocock forks (GenAI/shared/skills/vendor.json).
# Pi's skills stay lean (pi-lens's ast-grep and lsp-navigation only). Pi reads
# ~/.agents/skills, so these link into Claude's own directory instead.
for claude_skill in gh-stack systematic-debugging writing-plans brainstorming \
	verification-before-completion finishing-a-development-branch subagent-driven-development \
	improve-codebase-architecture zoom-out; do
	if [[ -d "$HOME/.claude/skills" && ! -e "$HOME/.claude/skills/$claude_skill" ]]; then
		ln -sfn "../../dotfiles/GenAI/shared/skills/$claude_skill" "$HOME/.claude/skills/$claude_skill"
		echo "✓ ~/.claude/skills/$claude_skill → GenAI/shared/skills/$claude_skill (Claude only)"
	fi
done

# pele skill owns a pinned node dependency (bun.lock, installed with bun); install it in
# place and expose its wrapper as pele-render. Claude reads the skill through
# ~/.agents/skills, the same chain as the firecrawl skill.
PELE_DIR="$HOME/dotfiles/GenAI/shared/skills/pele"
if [ -f "$PELE_DIR/bun.lock" ]; then
	if ! command -v bun >/dev/null 2>&1; then
		echo "⚠ bun missing — skipped pele install (install bun, then re-run)"
	elif [[ ! -d "$PELE_DIR/node_modules" || "$PELE_DIR/bun.lock" -nt "$PELE_DIR/node_modules" ]]; then
		bun ci --cwd "$PELE_DIR" --silent && touch "$PELE_DIR/node_modules"
		echo "✓ pele dependencies installed in GenAI/shared/skills/pele with bun"
	fi
	mkdir -p "$HOME/.local/bin"
	ln -sf "$PELE_DIR/render.mjs" "$HOME/.local/bin/pele-render"
	echo "✓ ~/.local/bin/pele-render → GenAI/shared/skills/pele/render.mjs"
	if [[ -d "$HOME/.claude/skills" && ! -e "$HOME/.claude/skills/pele" ]]; then
		ln -s ../../.agents/skills/pele "$HOME/.claude/skills/pele"
		echo "✓ ~/.claude/skills/pele → ~/.agents/skills/pele"
	fi
fi

# design-brief: Claude reads it through ~/.agents/skills, like pele. Its
# design-on-write hook is linked by stow with the rest of GenAI/claude/.claude/hooks.
if [[ -d "$HOME/.claude/skills" && ! -e "$HOME/.claude/skills/design-brief" ]]; then
	ln -s ../../.agents/skills/design-brief "$HOME/.claude/skills/design-brief"
	echo "✓ ~/.claude/skills/design-brief → ~/.agents/skills/design-brief"
fi

if [ -x "$HOME/dotfiles/GenAI/scripts/agent-workflow" ]; then
	ln -sf "$HOME/dotfiles/GenAI/scripts/agent-workflow" "$HOME/.local/bin/agent-workflow"
	echo "✓ ~/.local/bin/agent-workflow → ~/dotfiles/GenAI/scripts/agent-workflow"
fi

if [ -x "$HOME/dotfiles/GenAI/scripts/agent-session" ]; then
	ln -sf "$HOME/dotfiles/GenAI/scripts/agent-session" "$HOME/.local/bin/agent-session"
	echo "✓ ~/.local/bin/agent-session → ~/dotfiles/GenAI/scripts/agent-session"
fi

# Herdr owns these integration files and overwrites them on reinstall. Keep
# them out of stow; bootstrap is the reproducible installer.
if command -v herdr >/dev/null 2>&1; then
	for integration in pi claude codex; do
		herdr integration install "$integration"
	done
	echo "✓ Herdr integrations: pi, claude, codex"
else
	echo "⚠ herdr missing — skipped managed agent integrations"
fi

# llm-wiki is a git submodule at ~/dotfiles/GenAI/repos/llm-wiki.
# Symlinks inside ~/.claude/ point to ~/repos/llm-wiki, so we create that as a
# redirect on machines where the standalone clone doesn't exist.
DOTFILES_WIKI="$HOME/dotfiles/GenAI/repos/llm-wiki"
REPOS_WIKI="$HOME/repos/llm-wiki"
if [ -e "$DOTFILES_WIKI/.git" ] && [ ! -e "$REPOS_WIKI" ]; then
	ln -s "$DOTFILES_WIKI" "$REPOS_WIKI"
	echo "✓ ~/repos/llm-wiki → ~/dotfiles/GenAI/repos/llm-wiki"
elif [ -e "$REPOS_WIKI" ]; then
	echo "✓ ~/repos/llm-wiki (exists — standalone clone or symlink already present)"
else
	echo "⚠ ~/dotfiles/GenAI/repos/llm-wiki not populated — run: git submodule update --init"
fi

# Materialize known_marketplaces.json from llm-wiki template.
# Template uses ${HOME} placeholder; envsubst expands only that variable so
# that Claude Code's own ${env:VAR} opencode syntax is left untouched.
WIKI_KM_TEMPLATE="$HOME/repos/llm-wiki/claude-setup/plugins/known_marketplaces.json"
CLAUDE_KM_FILE="$HOME/.claude/plugins/known_marketplaces.json"
if [ ! -f "$CLAUDE_KM_FILE" ] && [ -f "$WIKI_KM_TEMPLATE" ]; then
	mkdir -p "$(dirname "$CLAUDE_KM_FILE")"
	HOME="$HOME" envsubst '${HOME}' <"$WIKI_KM_TEMPLATE" >"$CLAUDE_KM_FILE"
	echo "✓ ~/.claude/plugins/known_marketplaces.json (materialized from llm-wiki template)"
elif [ -f "$CLAUDE_KM_FILE" ]; then
	echo "✓ ~/.claude/plugins/known_marketplaces.json (exists — Claude Code manages updates)"
else
	echo "⚠ llm-wiki template missing — skipping known_marketplaces.json (run after submodule init)"
fi

# Materialize opencode.json from dotfiles template.
# Template uses ${HOME} placeholder; only that variable is expanded.
OPENCODE_TEMPLATE="$HOME/dotfiles/GenAI/opencode/.config/opencode/opencode.json"
OPENCODE_CONFIG="$HOME/.config/opencode/opencode.json"
if [ ! -f "$OPENCODE_CONFIG" ] && [ -f "$OPENCODE_TEMPLATE" ]; then
	mkdir -p "$(dirname "$OPENCODE_CONFIG")"
	HOME="$HOME" envsubst '${HOME}' <"$OPENCODE_TEMPLATE" >"$OPENCODE_CONFIG"
	echo "✓ ~/.config/opencode/opencode.json (materialized from dotfiles template)"
elif [ -f "$OPENCODE_CONFIG" ]; then
	echo "✓ ~/.config/opencode/opencode.json (exists — run sync-agent-rules.sh to update MCP)"
else
	echo "⚠ opencode template missing — skipping opencode.json"
fi

# Seed Pi's settings (model routing, packages) once. Not stowed: Pi writes
# machine state such as deviceId into this file (see GenAI/pi/.stow-local-ignore).
PI_SETTINGS_SEED="$HOME/dotfiles/GenAI/pi/.pi/agent/settings.json"
PI_SETTINGS="$HOME/.pi/agent/settings.json"
if [ ! -e "$PI_SETTINGS" ] && [ -f "$PI_SETTINGS_SEED" ]; then
	mkdir -p "$(dirname "$PI_SETTINGS")"
	cp "$PI_SETTINGS_SEED" "$PI_SETTINGS"
	echo "✓ ~/.pi/agent/settings.json (seeded from dotfiles)"
fi

# Materialize agent-workflow config from dotfiles default.
AGENT_WORKFLOW_TEMPLATE="$HOME/dotfiles/GenAI/shared/agent-workflow.default.json"
AGENT_WORKFLOW_CONFIG="$HOME/.config/agent-workflow/config.json"
if [ ! -f "$AGENT_WORKFLOW_CONFIG" ] && [ -f "$AGENT_WORKFLOW_TEMPLATE" ]; then
	mkdir -p "$(dirname "$AGENT_WORKFLOW_CONFIG")"
	cp "$AGENT_WORKFLOW_TEMPLATE" "$AGENT_WORKFLOW_CONFIG"
	echo "✓ ~/.config/agent-workflow/config.json (materialized from dotfiles default)"
elif [ -f "$AGENT_WORKFLOW_CONFIG" ]; then
	echo "✓ ~/.config/agent-workflow/config.json (exists)"
else
	echo "⚠ agent-workflow default missing — skipping config"
fi

# Symlinks in GenAI/opencode/plugins point into these repos — clone them if absent:
#   ~/repos/DiffViewer → diffviewer.js plugin

echo ""
echo "Done."
echo "If opencode plugin symlinks are broken, clone the missing repos into ~/repos:"
echo "  ~/repos/DiffViewer"
