#!/usr/bin/env bash
# Stop hook — biome autofix + session quality summary.
# Runs biome check --write on the project if linting: enabled in profile.md.
# Safe to run here (not PostToolUse) — no file-state conflict with CC's Edit tool.

INPUT=$(cat)

# ── Biome autofix ─────────────────────────────────────────────────────────────
LINTING=$(grep "^linting:" .claude/profile.md 2>/dev/null | cut -d: -f2 | tr -d ' ')
if [[ "$LINTING" == "enabled" ]]; then
  BIOME=""
  command -v biome &>/dev/null && BIOME="biome"
  [[ -z "$BIOME" && -f "node_modules/.bin/biome" ]] && BIOME="node_modules/.bin/biome"

  if [[ -n "$BIOME" ]]; then
    CHANGED=$(git diff --name-only HEAD 2>/dev/null && git ls-files --others --exclude-standard 2>/dev/null)
    TS_FILES=$(echo "$CHANGED" | grep -E '\.(ts|tsx|js|jsx)$' || true)
    if [[ -n "$TS_FILES" ]]; then
      echo "biome autofix:"
      echo "$TS_FILES" | xargs "$BIOME" check --write 2>&1
    fi
  fi
fi

# ── Session quality summary ───────────────────────────────────────────────────
SESSION_ID=$(printf '%s' "$INPUT" | jq -r '.session_id // ""' 2>/dev/null)
[[ -z "$SESSION_ID" ]] && SESSION_ID=$(date +%s)
SESSION_SHORT="${SESSION_ID:0:8}"
# Count files changed in this session

FILE_COUNT=$(git diff --name-only HEAD 2>/dev/null | grep -c .)

echo ""
echo "── Session summary [$SESSION_SHORT] ──────────────────────────"
echo "  Files changed: ${FILE_COUNT}"
echo "──────────────────────────────────────────────────────────────"

exit 0
