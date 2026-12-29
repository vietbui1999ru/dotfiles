// Run: bun test ./GenAI/pi/.pi/agent/extensions/lib/gate-guard.test.ts

import assert from "node:assert/strict";
import test from "node:test";
import { gateBlocked } from "./gate-guard-core.ts";

const HOME = "/home/tester";
const CWD = "/home/tester/dotfiles";
const call = (toolName: string, input: Record<string, unknown>) => gateBlocked({ toolName, input }, HOME, CWD);

test("refuses approve calls and bash that names approval records", () => {
	for (const command of [
		"~/dotfiles/GenAI/scripts/agent-review approve abc123",
		"python3 GenAI/scripts/agent-review approve abc",
		'bash -c "GenAI/scripts/spec approve SPEC.md"',
		"$HOME/dotfiles/GenAI/scripts/spec  approve SPEC.md",
		"echo '{}' > ~/.local/state/ac-run/x.json",
		"cp d.json .pi/agent-review/decisions/run.json",
	]) assert.equal(call("bash", { command }), true, command);
});

test("refuses a bash call that calls or imports record_approval", () => {
	for (const command of [
		`python3 -c "from harness.tools.spec import record_approval; record_approval('SPEC.md')"`,
		"python3 -c 'import harness.tools.spec as s; s.record_approval(p)'",
		'uv run python -c "from harness.tools.spec import (record_approval as r); r(x)"',
		"python3 - <<EOF\nfrom harness.tools import spec\nspec.record_approval ( 'a' )\nEOF",
	]) assert.equal(call("bash", { command }), true, command);
});

test("a bare record_approval mention stays open for search and tests", () => {
	for (const command of [
		"rg record_approval harness/",
		"git grep -n record_approval",
		"python3 -m unittest tests/test_spec.py",
		"sed -n 1,40p harness/tools/spec.py",
	]) assert.equal(call("bash", { command }), false, command);
});

test("leaves other gate subcommands and plain work alone", () => {
	for (const command of ["GenAI/scripts/agent-review list", "GenAI/scripts/spec status SPEC.md", "GenAI/scripts/spec check SPEC.md", "rg approved docs"])
		assert.equal(call("bash", { command }), false, command);
});

test("refuses writes and edits to approval records and guard files", () => {
	for (const path of [
		"~/.local/state/ac-run/abc.json",
		".pi/agent-review/decisions/run.json",
		"/home/tester/dotfiles/GenAI/scripts/spec",
		"/home/tester/dotfiles/.claude/worktrees/wt/scripts/agent-review",
		"GenAI/claude/.claude/settings.json",
		"GenAI/claude/.claude/hooks/enforce-bash-safety.sh",
		"GenAI/pi/.pi/agent/extensions/secrets-guard.ts",
		"GenAI/pi/.pi/agent/extensions/lib/gate-guard-core.ts",
		"GenAI/codex-guardrails-plugin/hooks/block-dangerous-shell.sh",
	]) {
		assert.equal(call("write", { path }), true, path);
		assert.equal(call("edit", { path }), true, path);
	}
});

test("reads and unrelated files stay open", () => {
	assert.equal(call("read", { path: "GenAI/scripts/spec" }), false);
	assert.equal(call("edit", { path: "scripts/spec-helper.md" }), false);
	assert.equal(call("write", { path: "/home/tester/other/scripts/spec" }), false);
	assert.equal(call("edit", { path: "GenAI/docs/workflows/agent-review.md" }), false);
});
