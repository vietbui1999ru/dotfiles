// Tests for the keymaps mod's pure logic (herdr-app mods/keymaps/logic.js).
// Run: node --test scripts/keymaps-logic.test.mjs
//
// The rows come from the real keys.json, so a ranking test fails if a binding moves.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as K from "../herdr-app/.config/herdr-app/mods/keymaps/logic.js";

const KEYS_PATH = new URL("../herdr-app/.config/herdr-app/keys.json", import.meta.url);

// keys.json as herdr's keys() reports it: one entry per section and key.
function bindings() {
	const file = JSON.parse(readFileSync(KEYS_PATH, "utf8"));
	const rows = [];
	for (const [section, map] of Object.entries(file)) {
		for (const [keys, action] of Object.entries(map)) rows.push({ section, keys, action });
	}
	return rows;
}

// The first argument of the commands this test needs to resolve.
const FIRST_ARG = {
	"pane.split": "direction",
	"pane.go": "direction",
	"pane.swap": "direction",
	"tab.select": "index",
	"space.select": "index",
	"layout.switch": "name",
	"terminal.scroll": null,
};

const herdr = () => K.herdrRows(bindings(), (name) => FIRST_ARG[name] ?? null);

// A leader row, as sources.js builds it from LEADER_MAP.
const leaderRow = (key, label, command, args) => ({ scope: "leader", keys: `cmd-; ${key}`, label, command, args, action: command });

test("'splt rgt' puts the split-right binding first", () => {
	const rows = K.describeAll(herdr(), {}, {});
	const ranked = K.rank(rows, "splt rgt");
	assert.ok(ranked.length > 0, "some rows match");
	assert.equal(ranked[0].keys, "cmd-d", `first row is ${ranked[0].keys}`);
	assert.equal(ranked[0].command, "pane.split");
	assert.deepEqual(ranked[0].args, { direction: "right" });
});

test("the real keys.json sends the layout shortcut to herdr", () => {
	const row = herdr().find((r) => r.keys === "cmd-ctrl-l");
	assert.equal(row.command, "layout.switch");
	assert.deepEqual(row.args, { name: "herdr" });
});

test("the easy chords are bound in keys.json with a description", () => {
	const rows = herdr();
	const byKey = (keys) => rows.find((r) => r.keys === keys);
	assert.equal(byKey("cmd-ctrl-s").command, "pane.split");
	assert.deepEqual(byKey("cmd-ctrl-s").args, { direction: "right" });
	assert.equal(byKey("cmd-ctrl-d").command, "pane.split");
	assert.deepEqual(byKey("cmd-ctrl-d").args, { direction: "down" });
	assert.equal(byKey("cmd-ctrl-u").command, "tab.prev");
	assert.equal(byKey("cmd-ctrl-i").command, "tab.next");
	const copyMode = byKey("cmd-ctrl-c");
	assert.equal(copyMode.scope, "terminal");
	assert.equal(copyMode.command, "mod.open");
	// The hard chords stay as aliases.
	assert.equal(byKey("cmd-ctrl-%").command, "pane.split");
	assert.equal(byKey('cmd-ctrl-"').command, "pane.split");
	assert.equal(byKey("cmd-ctrl-[").command, "mod.open");

	const descs = JSON.parse(readFileSync(new URL("../herdr-app/.config/herdr-app/keymaps.desc.json", import.meta.url), "utf8"));
	for (const id of ["global:cmd-ctrl-s", "global:cmd-ctrl-d", "global:cmd-ctrl-u", "global:cmd-ctrl-i", "terminal:cmd-ctrl-c"]) {
		assert.equal(typeof descs[id], "string", `description for ${id}`);
	}
});

test("every term must match, so a term nothing has gives an empty list", () => {
	const rows = K.rank(K.describeAll(herdr(), {}, {}), "splt zzzz");
	assert.deepEqual(rows, []);
	assert.deepEqual(K.rank(K.describeAll(herdr(), {}, {}), "qqqqqq"), []);
});

test("an empty query keeps every row", () => {
	const all = K.describeAll(herdr(), {}, {});
	assert.equal(K.rank(all, "").length, all.length);
});

test("the leader: prefix keeps only leader rows", () => {
	const rows = [...K.describeAll(herdr(), {}, {}), leaderRow("h", "Focus left", "pane.go", { direction: "left" })];
	const ranked = K.rank(rows, "leader:");
	assert.ok(ranked.length > 0);
	for (const row of ranked) assert.equal(row.scope, "leader", row.keys);
	assert.ok(ranked.some((row) => row.keys === "cmd-; h"));
});

test("the herdr: prefix keeps only the keys.json rows", () => {
	const rows = [...K.describeAll(herdr(), {}, {}), leaderRow("h", "Focus left", "pane.go", { direction: "left" })];
	for (const row of K.rank(rows, "herdr:")) {
		assert.ok(["global", "terminal"].includes(row.scope) || row.scope.startsWith("layout:"), row.scope);
	}
});

test("the copy: and clip: prefixes select those key tables", () => {
	const rows = [
		{ scope: "copy-mode", keys: "y", desc: "Copy and leave" },
		{ scope: "clip", keys: "enter", desc: "Paste the entry" },
		{ scope: "global", keys: "cmd-c", action: "terminal.copy" },
	];
	assert.deepEqual(K.rank(rows, "copy:").map((row) => row.keys), ["y"]);
	assert.deepEqual(K.rank(rows, "clip:").map((row) => row.keys), ["enter"]);
});

test("a chord query lists only the keys that start with it", () => {
	const ranked = K.rank(K.describeAll(herdr(), {}, {}), "cmd-ctrl");
	assert.ok(ranked.length > 3, `found ${ranked.length}`);
	for (const row of ranked) assert.ok(row.keys.startsWith("cmd-ctrl"), row.keys);
});

test("the chord list puts the shorter keys first, as the primary bindings", () => {
	const ranked = K.rank(K.describeAll(herdr(), {}, {}), "cmd-");
	const lengths = ranked.map((row) => row.keys.length);
	assert.deepEqual(lengths, [...lengths].sort((a, b) => a - b), "shorter keys first");
	assert.equal(ranked[0].keys.length, Math.min(...lengths));
});

test("isChord is about modifiers, not about any dash", () => {
	assert.equal(K.isChord("cmd-ctrl"), true);
	assert.equal(K.isChord("shift-pageup"), true);
	assert.equal(K.isChord("splt-rgt"), false);
	assert.equal(K.isChord("pageup"), false);
});

test("parseQuery splits only a known scope prefix", () => {
	assert.deepEqual(K.parseQuery("leader:h"), { group: "leader", rest: "h" });
	assert.deepEqual(K.parseQuery("nvim:  jk "), { group: "nvim", rest: "jk" });
	assert.deepEqual(K.parseQuery("cmd-d"), { group: null, rest: "cmd-d" });
	assert.deepEqual(K.parseQuery("  "), { group: null, rest: "" });
});

test("scoreField rewards a match at a word start and consecutive characters", () => {
	const wordStart = K.scoreField("go", "go to the left");
	const inside = K.scoreField("go", "ago away");
	assert.ok(wordStart > inside, `${wordStart} > ${inside}`);
	assert.equal(K.scoreField("zz", "abc"), null);
	assert.equal(K.scoreField("", "abc"), 0);
});

test("a description beats an action on the same score", () => {
	const row = { scope: "global", keys: "cmd-x", desc: "split", action: "pane.split" };
	assert.equal(K.score("split", row), K.scoreField("split", "split"));
});

test("tab completes to the longest common prefix of the matches", () => {
	const rows = [{ keys: "cmd-ctrl-j" }, { keys: "cmd-ctrl-k" }, { keys: "cmd-ctrl-l" }];
	assert.deepEqual(K.complete("cmd-ctrl", rows), { query: "cmd-ctrl-", advanced: true });
	assert.deepEqual(K.complete("cmd-c", rows), { query: "cmd-ctrl-", advanced: true });
});

test("tab keeps the scope prefix it completed inside", () => {
	const rows = [{ keys: "cmd-d" }, { keys: "cmd-shift-d" }];
	assert.deepEqual(K.complete("herdr:cmd-", rows), { query: "herdr:cmd-", advanced: false });
	assert.deepEqual(K.complete("herdr:c", rows), { query: "herdr:cmd-", advanced: true });
});

test("tab with no longer prefix asks for the next match instead", () => {
	const rows = [{ keys: "cmd-d" }, { keys: "cmd-shift-d" }];
	assert.deepEqual(K.complete("cmd-d", rows), { query: "cmd-d", advanced: false });
	assert.deepEqual(K.complete("cmd-", rows), { query: "cmd-", advanced: false }, "already the whole prefix");
	assert.deepEqual(K.complete("", rows), { query: "cmd-", advanced: true }, "an empty query grows to the prefix");
});

test("descWith adds an entry to a file whose last entry has no trailing comma", () => {
	const file = '{\n"global:cmd-d": "Split right"\n}';
	const out = K.descWith(file, "copy-mode:y");
	assert.equal(out.changed, true);
	assert.deepEqual(JSON.parse(out.text), { "global:cmd-d": "Split right", "copy-mode:y": "" }, "the file still parses");
	assert.equal(out.text.split("\n")[out.line - 1].trim(), '"copy-mode:y": ""', "the line names the entry");
});

test("descWith keeps a key that holds a quote or a backslash", () => {
	const id = 'global:cmd-\\"';
	const out = K.descWith("{}", id);
	assert.deepEqual(JSON.parse(out.text), { [id]: "" });
	assert.equal(out.text.split("\n")[out.line - 1].trim(), `${JSON.stringify(id)}: ""`);
});

test("descWith leaves a file that already holds the entry alone", () => {
	const file = '{\n  "global:cmd-d": "Split right"\n}\n';
	const out = K.descWith(file, "global:cmd-d");
	assert.equal(out.changed, false);
	assert.equal(out.text, file);
	assert.equal(out.line, 2);
});

test("descWith refuses to rewrite a file that does not parse", () => {
	const file = '{ "a": "b",, }';
	const out = K.descWith(file, "x:y");
	assert.equal(out.changed, false);
	assert.equal(out.invalid, true);
	assert.equal(out.line, 1);
	assert.equal(out.text, file);
});

test("descWith treats whitespace only as an empty file", () => {
	const out = K.descWith("  \n", "x:y");
	assert.equal(out.changed, true);
	assert.deepEqual(JSON.parse(out.text), { "x:y": "" });
});

test("tab never replaces the query with a prefix that leaves it behind", () => {
	const rows = [{ keys: "cmd-d" }, { keys: "cmd-shift-d" }];
	assert.deepEqual(K.complete("z", rows), { query: "z", advanced: false }, "a desc match completes nothing");
	assert.deepEqual(K.complete("sp", rows), { query: "sp", advanced: false }, "a prefix the query does not start");
	assert.deepEqual(K.complete("CM", rows), { query: "cmd-", advanced: true }, "case does not matter");
});

test("commonPrefix handles one string, many strings and no shared start", () => {
	assert.equal(K.commonPrefix(["abc"]), "abc");
	assert.equal(K.commonPrefix(["abcd", "abce", "abx"]), "ab");
	assert.equal(K.commonPrefix(["abc", "xyz"]), "");
	assert.equal(K.commonPrefix([]), "");
});

test("the description order is desc.json, then the label, then the about, then the action", () => {
	const row = { scope: "global", keys: "cmd-d", label: "Split right", desc: "table desc", command: "pane.split", action: "pane.split:right" };
	const abouts = { "pane.split": "Split a pane" };
	assert.equal(K.describe(row, { "global:cmd-d": "from the file" }, abouts), "from the file");
	assert.equal(K.describe(row, { "global:cmd-d": "   " }, abouts), "Split right", "a blank entry does not win");
	assert.equal(K.describe({ ...row, label: null }, {}, abouts), "table desc");
	assert.equal(K.describe({ ...row, label: null, desc: null }, {}, abouts), "Split a pane");
	assert.equal(K.describe({ ...row, label: null, desc: null }, {}, {}), "pane.split:right");
	assert.equal(K.describe({ scope: "leader", keys: "cmd-; h", label: "Focus left", command: "pane.go", args: { direction: "left" } }, {}, {}), "Focus left");
});

test("describeAll fills every row and leaves the order alone", () => {
	const rows = K.describeAll(herdr(), { "global:cmd-d": "Split right" }, {});
	assert.equal(rows.length, herdr().length);
	assert.equal(rows.find((row) => row.keys === "cmd-d").desc, "Split right");
	assert.ok(rows.every((row) => typeof row.desc === "string" && row.desc.length > 0));
});

test("herdrRows reads both action forms and leaves send: unrun", () => {
	const rows = K.herdrRows(
		[
			{ section: "global", keys: "cmd-d", action: "pane.split:right" },
			{ section: "global", keys: "cmd-ctrl-l", action: { command: "layout.switch", args: { name: "herdr-pi" } } },
			{ section: "terminal", keys: "alt-left", action: "send:\u001bb" },
			{ section: "terminal", keys: "cmd-f", action: "terminal.search" },
		],
		(name) => ({ "pane.split": "direction" }[name] ?? null),
	);
	assert.deepEqual(rows[0].args, { direction: "right" });
	assert.equal(rows[0].command, "pane.split");
	assert.equal(rows[1].command, "layout.switch");
	assert.deepEqual(rows[1].args, { name: "herdr-pi" });
	assert.equal(rows[2].command, undefined, "send: is not a command");
	assert.equal(rows[3].command, "terminal.search");
	assert.equal(rows[3].args, null);
});

test("the helper's own keys come from a key map and can be rebound", () => {
	const keys = K.DEFAULT_CONFIG.keys;
	assert.equal(K.keyAction("tab", keys), "nextMatch");
	assert.equal(K.keyAction("shift-tab", keys), "previousMatch");
	assert.equal(K.keyAction("ctrl-e", keys), "edit");
	assert.equal(K.keyAction("enter", keys), "run");
	assert.equal(K.keyAction("a", keys), null);
	assert.equal(K.keyAction("tab", { nextMatch: ["space"] }), null, "a rebind drops the old key");
	assert.equal(K.keyAction("space", { nextMatch: ["space"] }), "nextMatch");
});

test("shouldYield only when the leader has an overlay or a sticky mode", () => {
	assert.equal(K.shouldYield({ overlay: null, mode: null }), false);
	assert.equal(K.shouldYield({}), false);
	assert.equal(K.shouldYield(), false);
	assert.equal(K.shouldYield({ overlay: "overlay-3", mode: null }), true, "a leader prefix started");
	assert.equal(K.shouldYield({ overlay: null, mode: "resize" }), true, "resize mode is active");
	assert.equal(K.shouldYield({ overlay: null, mode: "space" }), true, "space mode is active");
	assert.equal(K.shouldYield({ overlay: "overlay-3", mode: "space" }), true);
});

test("scopeIndex follows the configured source order", () => {
	const sources = ["herdr", "leader", "copy-mode", "clip", "nvim"];
	assert.equal(K.scopeIndex("global", sources), 0);
	assert.equal(K.scopeIndex("terminal", sources), 0);
	assert.equal(K.scopeIndex("layout:herdr-pi", sources), 0);
	assert.equal(K.scopeIndex("leader", sources), 1);
	assert.equal(K.scopeIndex("copy-mode", sources), 2);
	assert.equal(K.scopeIndex("clip", sources), 3);
	assert.equal(K.scopeIndex("nvim:n", sources), 4);
	assert.equal(K.scopeIndex("nvim:x", sources), 4);
});

test("a row with no file has no place in the preview", () => {
	assert.equal(K.preview({ scope: "leader", keys: "cmd-; h", label: "Focus left", command: "pane.go", args: { direction: "left" } }), "pane.go left");
	assert.equal(K.preview({ scope: "nvim:n", keys: "<leader>q", action: "<cmd>lua vim.diagnostic.setloclist()<cr>", file: "/home/me/.config/nvim/init.lua", line: 55 }), "<cmd>lua vim.diagnostic.setloclist()<cr>  /home/me/.config/nvim/init.lua:55");
	assert.equal(K.preview(null), "");
});

test("keyLines names the line each binding sits on, per section", () => {
	const text = readFileSync(KEYS_PATH, "utf8");
	const lines = K.keyLines(text);
	const source = text.split("\n");
	assert.equal(source[lines["global:cmd-d"] - 1].trim(), '"cmd-d": "pane.split:right",');
	assert.equal(source[lines["terminal:cmd-f"] - 1].trim(), '"cmd-f": "terminal.search",');
	// cmd-; is in two sections, so each section names its own line.
	assert.notEqual(lines["global:cmd-;"], lines["layout:herdr-pi:cmd-;"]);
	for (const key of ["global:cmd-d", "terminal:cmd-f", "global:cmd-;", "layout:herdr-pi:cmd-;"]) {
		assert.ok(lines[key] > 0, `a line for ${key}`);
	}
	// An object binding's inner fields are not keys of their own.
	assert.equal(lines["global:command"], undefined);
	assert.equal(lines["global:args"], undefined);
});

test("herdrRows reads an object binding that comes back as its JSON text", () => {
	const rows = K.herdrRows([{ section: "global", keys: "cmd-ctrl-l", action: '{"command":"layout.switch","args":{"name":"herdr-pi"}}' }]);
	assert.equal(rows[0].command, "layout.switch");
	assert.deepEqual(rows[0].args, { name: "herdr-pi" });
	const plain = K.herdrRows([{ section: "global", keys: "cmd-d", action: "pane.split:right" }], () => "direction");
	assert.equal(plain[0].command, "pane.split", "a plain string is still a command");
});

test("wheelStep turns a pixel delta into whole rows and keeps the fraction", () => {
	assert.deepEqual(K.wheelStep(0, undefined, 22, 22), { rows: 1, carry: 0 }, "one row down");
	assert.deepEqual(K.wheelStep(0, undefined, 11, 22), { rows: 0, carry: 0.5 }, "half a row waits");
	assert.deepEqual(K.wheelStep(0.5, undefined, 11, 22), { rows: 1, carry: 0 }, "two halves make a row");
	assert.deepEqual(K.wheelStep(0, undefined, -22, 22), { rows: -1, carry: 0 }, "one row up");
	assert.deepEqual(K.wheelStep(-0.5, undefined, -11, 22), { rows: -1, carry: 0 }, "two half rows up");
	assert.deepEqual(K.wheelStep(0, undefined, 33, 22), { rows: 1, carry: 0.5 });
});

test("wheelStep uses the line delta when the device reports one", () => {
	assert.deepEqual(K.wheelStep(0, 3, 999, 22), { rows: 3, carry: 0 }, "lines win over pixels");
	assert.deepEqual(K.wheelStep(0.75, 0.5, 0, 22), { rows: 1, carry: 0.25 });
	assert.deepEqual(K.wheelStep(0, -1.25, 0, 22), { rows: -1, carry: -0.25 });
});

test("a downward scroll is a positive delta and moves to later rows", () => {
	// GPUI reports a downward scroll as a positive y delta.
	assert.ok(K.wheelStep(0, 1, 0, 22).rows > 0);
	assert.ok(K.wheelStep(0, -1, 0, 22).rows < 0);
});

test("wheelStep tolerates a missing delta and a bad row height", () => {
	assert.deepEqual(K.wheelStep(undefined, undefined, undefined, 22), { rows: 0, carry: 0 });
	assert.deepEqual(K.wheelStep(null, null, 44, 0), { rows: 2, carry: 0 }, "a zero row height falls back to 22");
	assert.equal(K.ROW_PX, 22);
});
