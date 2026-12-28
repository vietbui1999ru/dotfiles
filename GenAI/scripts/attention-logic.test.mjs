// Tests for the attention mod's pick logic (herdr-app mods/attention/logic.js).
// Run: node --test GenAI/scripts/attention-logic.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import * as A from "../herdr-app/.config/herdr-app/mods/attention/logic.js";

const agent = (address, status, since = 0, focused = false) => ({ address, status, since, focused });

test("a blocked agent comes before a done agent, whatever its time", () => {
	const agents = [agent("done-old", "done", 100), agent("blocked-new", "blocked", 200)];
	assert.equal(A.pickAttention(agents, null).address, "blocked-new");
});

test("inside one status the oldest since comes first", () => {
	const agents = [agent("new", "blocked", 200), agent("old", "blocked", 100)];
	assert.equal(A.pickAttention(agents, null).address, "old");
	const done = [agent("done-new", "done", 20), agent("done-old", "done", 10)];
	assert.equal(A.pickAttention(done, null).address, "done-old");
});

test("a null since goes after every known time in its status", () => {
	const agents = [agent("unknown", "blocked", null), agent("known", "blocked", 100)];
	assert.equal(A.pickAttention(agents, null).address, "known");
	const both = [agent("unknown-done", "done", null), agent("unknown-blocked", "blocked", null)];
	assert.equal(A.pickAttention(both, null).address, "unknown-blocked");
});

test("repeated presses move past lastAddress and wrap to the first", () => {
	const agents = [agent("b1", "blocked", 100), agent("b2", "blocked", 200), agent("d1", "done", 50)];
	const first = A.pickAttention(agents, null);
	assert.equal(first.address, "b1");
	const second = A.pickAttention(agents, first.address);
	assert.equal(second.address, "b2");
	const third = A.pickAttention(agents, second.address);
	assert.equal(third.address, "d1");
	const wrapped = A.pickAttention(agents, third.address);
	assert.equal(wrapped.address, "b1");
});

test("a lastAddress that is no longer waiting starts again at the first candidate", () => {
	const agents = [agent("b1", "blocked", 100), agent("d1", "done", 50)];
	assert.equal(A.pickAttention(agents, "gone").address, "b1");
	assert.equal(A.pickAttention(agents, "b1").address, "d1");
});

test("the focused agent is skipped unless it is the only candidate", () => {
	const agents = [agent("focused", "blocked", 0, true), agent("other", "done", 10)];
	assert.equal(A.pickAttention(agents, null).address, "other");
	assert.equal(A.pickAttention([agent("only", "blocked", 0, true)], null).address, "only");
	assert.equal(A.pickAttention([agent("focused", "done", 0, true)], null).address, "focused");
});

test("no candidate gives null", () => {
	assert.equal(A.pickAttention([], null), null);
	assert.equal(A.pickAttention(null, null), null);
	assert.equal(A.pickAttention([agent("working", "working"), agent("idle", "idle")], null), null);
	assert.equal(A.pickAttention([{ address: "broken" }, null], null), null);
});
