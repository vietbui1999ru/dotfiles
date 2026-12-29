# Claude Customizations Adapted for Codex

## Packaged plugins

- `GenAI/.agents/plugins/marketplace.json` exposes the local packages to Codex's
  plugin manager.
- `GenAI/llm-wiki-plugin/plugin.json` makes the existing `build-agent` skill
  available as a Codex-compatible plugin package.
- `GenAI/session-band-plugin/plugin.json` exposes a Codex session overview skill.
  The Codex status line already provides directory, Git branch, context,
  five-hour and weekly usage, model, and run-state fields.
- `GenAI/codex-guardrails-plugin/plugin.json` packages Codex-native pre-tool hooks
  for dangerous shell commands and protected lint configuration files.

## Other Claude configuration

- Global instructions are already shared through `GenAI/shared/AGENTS.md` and
  `GenAI/scripts/sync-agent-rules.sh`.
- The `wiki-context`, `security-patterns`, and `agent-orchestration` skills
  are already present in the local Codex skill directories.
- The `firecrawl` agent already has a Codex TOML definition. Added Codex
  definitions for Claude's `scout` and `worker` agents.
- MCP definitions are maintained through `GenAI/shared/mcp-servers.json` and
  `GenAI/scripts/sync-agent-rules.sh`; Codex-specific registrations remain in its
  user config.

## Codex limits

Codex plugins do not expose Claude's custom above-prompt React panel, buttons,
or its plugin state API. The session overview skill provides an on-demand,
read-only summary; it does not reproduce the live panel or its controls.
Claude keybindings, output-style plugins, and custom above-prompt panels have
no direct package-level equivalent. Lint reporting/autofix and trial expiry
are not ported: Codex lacks equivalent write events for the existing Claude
scripts, and trial expiry is specific to Claude. Existing global Codex hooks
are left under their current configuration because that file has local edits
in progress. Plugin hooks require Codex trust review before they run.

## Explicit Claude/Codex context continuity

The additive [takeover workflow](workflows/claude-codex-takeover.md) uses the
existing session inbox and same Git worktree. context-switch is a shared skill;
repo-docs supplies documentation maintenance and curated project-view guidance.
Bootstrap discovers both; no live bootstrap/config sync ran from this branch.
Codex scout/worker configs pin gpt-6-luna (confirmed in installed model catalog);
planning and consequential review retain the parent planner's chosen model.

A CLI read-only live pilot passed; fixture tests cover manual Desktop claims
and return checkpoints. That does not establish native Codex hook/UI parity or
live Claude/Desktop round-trip behavior. Existing modified global hooks remain
untouched. See the linked verification record for limits.
