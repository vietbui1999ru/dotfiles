// Tests for the nav mod's pure logic (herdr-app mods/nav/logic.js).
// Run: node --test scripts/nav-logic.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import * as N from "../herdr-app/.config/herdr-app/mods/nav/logic.js";

// A pane as panes() reports the fields this mod reads.
const pane = (program, title = "", name = null) => ({
	program: { key: program },
	title,
	name,
	focused: true,
});

test("nvim gets the key: its own split motions come first", () => {
	for (const key of ["nvim", "vim"]) {
		assert.deepEqual(N.decide(pane(key, "init.lua"), "left"), {
			command: "terminal.send_key",
			args: { keys: "ctrl-h" },
		});
		assert.deepEqual(N.decide(pane(key), "right"), {
			command: "terminal.send_key",
			args: { keys: "ctrl-l" },
		});
	}
});

test("fzf is matched by title, since its program key is generic", () => {
	assert.deepEqual(N.decide(pane("program", "fzf"), "up"), {
		command: "terminal.send_key",
		args: { keys: "ctrl-k" },
	});
});

test("tmux is matched by title: its program key alone is not enough", () => {
	assert.deepEqual(N.decide(pane("program", "tmux: 1:zsh*"), "down"), {
		command: "terminal.send_key",
		args: { keys: "ctrl-j" },
	});
	assert.deepEqual(N.decide(pane("tmux", "zsh"), "down"), { command: "pane.go", args: { direction: "down" } });
});

test("a title matches only as a whole name, at its start or after a slash", () => {
	assert.equal(N.ownsHJKL(pane("program", "tmuxinator config")), false, "the word continues");
	assert.equal(N.ownsHJKL(pane("program", "~/projects/fzf")), true, "after a slash");
	assert.equal(N.ownsHJKL(pane("program", "my-fzf")), false, "a hyphen is not a path separator");
	assert.equal(N.ownsHJKL(pane("program", "zsh")), false);
});

test("a shell moves panes, in the pressed direction", () => {
	const directions = { left: "left", down: "down", up: "up", right: "right" };
	for (const [direction, expected] of Object.entries(directions)) {
		assert.deepEqual(N.decide(pane("shell", "zsh"), direction), {
			command: "pane.go",
			args: { direction: expected },
		});
	}
});

test("an unlisted program without a match moves panes too", () => {
	assert.deepEqual(N.decide(pane("program", "python3"), "left"), { command: "pane.go", args: { direction: "left" } });
	assert.deepEqual(N.decide(pane("program"), "up"), { command: "pane.go", args: { direction: "up" } });
});

test("no focused pane moves panes, so the key is never dropped", () => {
	assert.deepEqual(N.decide(null, "right"), { command: "pane.go", args: { direction: "right" } });
	assert.deepEqual(N.decide(undefined, "left"), { command: "pane.go", args: { direction: "left" } });
});

test("an unknown direction is nothing to run", () => {
	assert.equal(N.decide(pane("shell"), "sideways"), null);
	assert.equal(N.decide(pane("nvim"), ""), null);
});

test("directionOf keeps the four mod commands and drops anything else", () => {
	for (const direction of ["left", "down", "up", "right"]) assert.equal(N.directionOf(direction), direction);
	for (const other of ["", "focus", "left2", "LEFT", null]) assert.equal(N.directionOf(other), null, String(other));
});
