// Run: bun test ./GenAI/pi/.pi/agent/extensions/lib/gate-guard.test.ts

import assert from "node:assert/strict";
import test from "node:test";
import { gateBlocked } from "./gate-guard-core.ts";

const HOME = "/home/tester";
const CWD = "/home/tester/dotfiles";
const call = (toolName: string, input: Record<string, unknown>) => gateBlocked({ toolName, input }, HOME, CWD);

test("leaves bash alone", () => {
	for (const command of ["GenAI/scripts/spec check SPEC.md", "rg approved docs"])
		assert.equal(call("bash", { command }), false, command);
});

test("refuses writes and edits to guard files", () => {
	for (const path of [
		"/home/tester/dotfiles/GenAI/scripts/spec",
		"/home/tester/dotfiles/.claude/worktrees/wt/scripts/spec",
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
	assert.equal(call("edit", { path: "GenAI/docs/workflows/stacked-prs.md" }), false);
});
