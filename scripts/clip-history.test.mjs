// Tests for the clip mod's pure list logic (herdr-app mods/clip/history.js).
// Run: node --test scripts/clip-history.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import * as H from "../herdr-app/.config/herdr-app/mods/clip/history.js";

const texts = (list) => list.map((entry) => entry.text);

// The file functions a mod passes in, kept in memory.
function io(initial = null) {
	const files = new Map();
	if (initial !== null) files.set(H.statePath("/home/me"), initial);
	const store = {
		home: "/home/me",
		dirs: [],
		read: async (path) => (files.has(path) ? files.get(path) : null),
		write: async (path, text) => { files.set(path, text); return null; },
		ensureDir: async (dir) => { store.dirs.push(dir); },
		files,
	};
	return store;
}

test("a new copy goes to the top with its time", () => {
	const list = H.add([], "first", 1000);
	assert.deepEqual(list, [{ text: "first", at: 1000 }]);
	assert.deepEqual(H.add(list, "second", 2000), [
		{ text: "second", at: 2000 },
		{ text: "first", at: 1000 },
	]);
});

test("the same text again moves to the top instead of repeating", () => {
	let list = H.add([], "a", 1);
	list = H.add(list, "b", 2);
	list = H.add(list, "a", 3);
	assert.deepEqual(list, [
		{ text: "a", at: 3 },
		{ text: "b", at: 2 },
	]);
});

test("empty and whitespace-only text is ignored", () => {
	const list = H.add([], "kept", 1);
	assert.equal(H.add(list, "", 2), list);
	assert.equal(H.add(list, "   \n\t ", 2), list);
	assert.equal(H.add(list, null, 2), list);
	assert.equal(H.add(list, undefined, 2), list);
});

test("the list stops at 50 entries, dropping the oldest", () => {
	let list = [];
	for (let i = 0; i < 55; i++) list = H.add(list, `copy ${i}`, i);
	assert.equal(list.length, H.LIMIT);
	assert.equal(list[0].text, "copy 54");
	assert.equal(list.at(-1).text, "copy 5");
	assert.equal(H.LIMIT, 50);
});

test("text over 64 KiB is dropped and one under it is kept", () => {
	const big = "x".repeat(H.MAX_BYTES + 1);
	const justUnder = "y".repeat(H.MAX_BYTES);
	const list = H.add([], "before", 1);
	assert.equal(H.add(list, big, 2), list, "over the cap");
	assert.equal(H.add(list, justUnder, 2)[0].text.length, H.MAX_BYTES, "at the cap");
	assert.equal(H.MAX_BYTES, 64 * 1024);
});

test("the cap counts UTF-8 bytes, not characters", () => {
	assert.equal(H.byteLength("abc"), 3);
	assert.equal(H.byteLength("é"), 2);
	assert.equal(H.byteLength("日本"), 6);
	assert.equal(H.byteLength("🚀"), 4);
	// 40000 three-byte characters are 120000 bytes: over the cap despite a short length.
	const wide = "日".repeat(40000);
	assert.ok(wide.length < H.MAX_BYTES);
	assert.equal(H.add([{ text: "kept", at: 1 }], wide, 2).length, 1);
});

test("deleteAt drops one entry and leaves the rest alone", () => {
	const list = [{ text: "a", at: 3 }, { text: "b", at: 2 }, { text: "c", at: 1 }];
	assert.deepEqual(texts(H.deleteAt(list, 1)), ["a", "c"]);
	assert.deepEqual(texts(H.deleteAt(list, 0)), ["b", "c"]);
	assert.deepEqual(texts(H.deleteAt(list, 2)), ["a", "b"]);
	assert.equal(H.deleteAt(list, 9), list, "an index off the end changes nothing");
	assert.equal(H.deleteAt(list, -1), list);
	assert.deepEqual(H.deleteAt(list, 0.5), list);
});

test("filter keeps the entries that contain the substring, ignoring case", () => {
	const list = [{ text: "git status", at: 3 }, { text: "ls -la", at: 2 }, { text: "GIT log", at: 1 }];
	assert.deepEqual(texts(H.filter(list, "git")), ["git status", "GIT log"]);
	assert.deepEqual(texts(H.filter(list, " -l")), ["ls -la"]);
	assert.equal(H.filter(list, "").length, 3);
	assert.equal(H.filter(list, "nothing").length, 0);
});

test("a missing or broken file reads as an empty list", () => {
	assert.deepEqual(H.parse(null), []);
	assert.deepEqual(H.parse(""), []);
	assert.deepEqual(H.parse("not json"), []);
	assert.deepEqual(H.parse("{}"), []);
	assert.deepEqual(H.parse("[1,2]"), []);
	assert.equal(H.parse('[{"text":"a","at":5}]').length, 1);
});

test("parse drops entries that break the rules and keeps the shape", () => {
	const raw = JSON.stringify([
		{ text: "kept", at: 7 },
		{ text: "", at: 1 },
		{ text: "   ", at: 1 },
		{ nope: true },
		{ text: "no time" },
	]);
	assert.deepEqual(H.parse(raw), [
		{ text: "kept", at: 7 },
		{ text: "no time", at: 0 },
	]);
});

test("the state file path is under the state folder", () => {
	assert.equal(H.stateDir("/home/me"), "/home/me/.local/state/herdr-clip");
	assert.equal(H.statePath("/home/me"), "/home/me/.local/state/herdr-clip/history.json");
});

test("one row is one line, 80 characters at most, with ⏎ for a newline", () => {
	assert.equal(H.rowText({ text: "one\ntwo" }), "one⏎two");
	assert.equal(H.rowText({ text: "a".repeat(120) }).length, 80);
	assert.equal(H.rowText({ text: "tab\there" }), "tab here");
	assert.equal(H.rowText(null), "");
});

test("record writes the new copy to the file and creates the folder", async () => {
	const store = io();
	const list = await H.record("hello", store);
	assert.deepEqual(list, [{ text: "hello", at: list[0].at }]);
	assert.ok(Number.isFinite(list[0].at));
	const raw = store.files.get(H.statePath("/home/me"));
	assert.deepEqual(H.parse(raw), list);
	assert.deepEqual(store.dirs, ["/home/me/.local/state/herdr-clip"], "the folder is created first");
});

test("record reads what is stored and keeps the older copies", async () => {
	const store = io(H.serialize([{ text: "old", at: 1 }]));
	const list = await H.record("new", store);
	assert.deepEqual(texts(list), ["new", "old"]);
});

test("record ignores text the list must not keep, and writes nothing", async () => {
	const store = io(H.serialize([{ text: "old", at: 1 }]));
	const before = store.files.get(H.statePath("/home/me"));
	assert.deepEqual(texts(await H.record("   ", store)), ["old"]);
	assert.equal(store.files.get(H.statePath("/home/me")), before);
});

test("writeList refuses a stale snapshot through the write it was given", async () => {
	const calls = [];
	const store = {
		home: "/home/me",
		read: async () => null,
		write: async (path, text, expected) => { calls.push({ path, expected }); return null; },
		ensureDir: async () => {},
	};
	await H.writeList([{ text: "a", at: 1 }], store, "the old text");
	assert.equal(calls[0].expected, "the old text");
	await H.writeList([{ text: "a", at: 1 }], store, null);
	assert.equal(calls[1].expected, null, "a missing file writes with expected null");
});

test("updateList writes with the snapshot its change was built from", async () => {
	const calls = [];
	const store = io(H.serialize([{ text: "old", at: 1 }]));
	store.write = async (path, text, expected) => { calls.push(expected); store.files.set(path, text); return null; };
	const list = await H.updateList((stored) => H.add(stored, "new", 2), store);
	assert.deepEqual(texts(list), ["new", "old"]);
	assert.equal(calls.length, 1);
	assert.equal(calls[0], H.serialize([{ text: "old", at: 1 }]), "the text it read, not a later read");
});

test("a rejected snapshot reads again and retries once", async () => {
	const path = H.statePath("/home/me");
	const files = new Map([[path, H.serialize([{ text: "old", at: 1 }])]]);
	let writes = 0;
	const store = {
		home: "/home/me",
		read: async (file) => files.get(file) ?? null,
		ensureDir: async () => {},
		write: async (file, text, expected) => {
			writes++;
			if (expected !== (files.get(file) ?? null)) throw new Error("stale snapshot");
			if (writes === 1) {
				// Another copy writes between the read and this write.
				files.set(file, H.serialize([{ text: "other", at: 2 }]));
				throw new Error("stale snapshot");
			}
			files.set(file, text);
			return null;
		},
	};
	const list = await H.updateList((stored) => H.add(stored, "mine", 3), store);
	assert.equal(writes, 2, "one retry");
	assert.deepEqual(texts(list), ["mine", "other"]);
	assert.deepEqual(texts(H.parse(files.get(path))), ["mine", "other"]);
});

test("updateList writes nothing when the change keeps the list", async () => {
	const store = io(H.serialize([{ text: "old", at: 1 }]));
	let writes = 0;
	const write = store.write;
	store.write = async (...args) => { writes++; return write(...args); };
	assert.deepEqual(texts(await H.updateList((stored) => stored, store)), ["old"]);
	assert.equal(writes, 0);
});

test("the key table lists every picker key", () => {
	const keys = H.KEY_TABLE.flatMap((entry) => entry.keys.split(" ")).filter((key) => key !== "arrows");
	for (const key of ["j", "k", "enter", "d", "/", "escape"]) assert.ok(keys.includes(key), `key ${key}`);
	for (const entry of H.KEY_TABLE) assert.ok(entry.desc, `desc for ${entry.keys}`);
});
