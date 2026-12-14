// Tests for the copy-mode mod's pure logic (herdr-app mods/copy-mode/logic.js).
// Run: node --test scripts/copy-mode-logic.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import * as C from "../herdr-app/.config/herdr-app/mods/copy-mode/logic.js";

// A window of rows as terminalRows would give it: texts[0] is row `from`.
const rows = (from, texts) => ({ from, texts });

// A state with the cursor at row/col and 8 rows behind it.
const state = (over = {}) => ({ mode: "normal", cursor: { row: 0, col: 0 }, anchor: null, total: 3, page: 4, ...over });

const press = (event) => C.step(state(), C.normalizeKey(event), rows(0, ["abc"]));

test("the key table lists every motion the step function handles", () => {
	const listed = C.KEY_TABLE.flatMap((entry) => entry.keys.split(" ")).filter((key) => key !== "arrows");
	for (const key of ["h", "j", "k", "l", "w", "b", "e", "0", "$", "^", "ctrl-u", "ctrl-d", "ctrl-b", "ctrl-f", "g", "G", "v", "V", "y", "enter", "Y", "/", "?", "q", "escape"]) {
		assert.ok(listed.includes(key), `key ${key} is in KEY_TABLE`);
	}
	for (const entry of C.KEY_TABLE) assert.ok(entry.desc, `desc for ${entry.keys}`);
});

test("normalizeKey turns a ctrl chord into ctrl-<key> and leaves a plain key alone", () => {
	assert.equal(C.normalizeKey({ key: "u", modifiers: { control: true } }), "ctrl-u");
	assert.equal(C.normalizeKey({ key: "h", modifiers: {} }), "h");
	assert.equal(C.normalizeKey({ key: "up", modifiers: {} }), "up");
	assert.equal(C.normalizeKey({ key: "v", modifiers: { shift: true } }), "V");
	assert.equal(C.normalizeKey({ key: "g", key_char: "G", modifiers: { shift: true } }), "G");
	assert.equal(C.normalizeKey(null), null);
});

test("a shifted letter is the capital key: G, V and Y given as the lower-case key plus shift", () => {
	const out = (key, cursor = { row: 1, col: 1 }) =>
		C.step(state({ total: 3, cursor }), C.normalizeKey({ key, modifiers: { shift: true } }), rows(0, ["abc", "def", "ghi"]));
	assert.equal(out("g").state.cursor.row, 2, "G goes to the last row");
	assert.equal(out("g", { row: 0, col: 0 }).state.cursor.row, 2, "G goes to the last row from the top");
	assert.equal(out("v").state.mode, "vline", "V starts a line selection");
	assert.deepEqual(out("y").actions, [
		{ command: "terminal.select", args: { at: { row: 1, col: 0 }, mode: "line" } },
		{ command: "terminal.copy" },
		{ effect: "copy" },
		{ effect: "close" },
	], "Y copies the cursor's line");
});

test("h and l move one cell and clamp at both line ends", () => {
	const view = rows(0, ["abc", "de"]);
	assert.deepEqual(C.step(state({ cursor: { row: 0, col: 1 } }), "l", view).state.cursor, { row: 0, col: 2 });
	assert.deepEqual(C.step(state({ cursor: { row: 0, col: 2 } }), "l", view).state.cursor, { row: 0, col: 2 }, "at the line end");
	assert.deepEqual(C.step(state({ cursor: { row: 0, col: 0 } }), "h", view).state.cursor, { row: 0, col: 0 }, "at the line start");
	assert.deepEqual(C.step(state({ cursor: { row: 0, col: 0 } }), "right", view).state.cursor, { row: 0, col: 1 });
	assert.deepEqual(C.step(state({ cursor: { row: 0, col: 1 } }), "left", view).state.cursor, { row: 0, col: 0 });
});

test("an empty row keeps the cursor on column 0", () => {
	const view = rows(0, ["", "abc"]);
	assert.deepEqual(C.step(state({ total: 2, cursor: { row: 1, col: 2 } }), "k", view).state.cursor, { row: 0, col: 0 });
	assert.deepEqual(C.step(state({ cursor: { row: 0, col: 0 } }), "l", view).state.cursor, { row: 0, col: 0 });
});

test("j and k move one row and clamp at the first and last row", () => {
	const view = rows(0, ["abc", "def", "ghi"]);
	assert.deepEqual(C.step(state(), "j", view).state.cursor, { row: 1, col: 0 });
	assert.deepEqual(C.step(state({ cursor: { row: 0, col: 0 } }), "k", view).state.cursor, { row: 0, col: 0 }, "row 0");
	assert.deepEqual(C.step(state({ cursor: { row: 2, col: 0 } }), "j", view).state.cursor, { row: 2, col: 0 }, "last row");
	assert.deepEqual(C.step(state({ cursor: { row: 0, col: 0 } }), "down", view).state.cursor, { row: 1, col: 0 });
});

test("g and G go to the first and the last row of the view", () => {
	const view = rows(0, ["abc", "def", "ghi"]);
	assert.deepEqual(C.step(state({ cursor: { row: 2, col: 1 } }), "g", view).state.cursor, { row: 0, col: 1 });
	assert.deepEqual(C.step(state(), "G", view).state.cursor, { row: 2, col: 0 });
});

test("0, ^ and $ go to the line start, the first and the last non-blank", () => {
	const view = rows(0, ["  abc  "]);
	const at = (key) => C.step(state({ cursor: { row: 0, col: 4 } }), key, view).state.cursor.col;
	assert.equal(at("0"), 0);
	assert.equal(at("^"), 2);
	assert.equal(at("$"), 4);
});

test("$ and ^ on a blank row stay on column 0", () => {
	const view = rows(0, ["    "]);
	assert.equal(C.step(state(), "$", view).state.cursor.col, 0);
	assert.equal(C.step(state(), "^", view).state.cursor.col, 0);
});

test("w jumps over the rest of a word and blank runs, and onto the next row", () => {
	const view = rows(0, ["one  two", "   three four"]);
	const at = (cursor) => C.step(state({ cursor }), "w", view).state.cursor;
	assert.deepEqual(at({ row: 0, col: 0 }), { row: 0, col: 5 }, "the rest of the word, then the next one");
	assert.deepEqual(at({ row: 0, col: 4 }), { row: 0, col: 5 }, "a blank run to the next word");
	assert.deepEqual(at({ row: 0, col: 5 }), { row: 1, col: 3 }, "across a row boundary and a blank run");
	assert.deepEqual(at({ row: 1, col: 3 }), { row: 1, col: 9 }, "the second word");
	assert.deepEqual(at({ row: 1, col: 9 }), { row: 1, col: 12 }, "no word left: the last cell of the window");
});

test("b jumps back to a word start over blank runs, and onto the previous row", () => {
	const view = rows(0, ["one  two", "   three four"]);
	const at = (cursor) => C.step(state({ cursor }), "b", view).state.cursor;
	assert.deepEqual(at({ row: 1, col: 12 }), { row: 1, col: 9 }, "back to the start of the word");
	assert.deepEqual(at({ row: 1, col: 9 }), { row: 1, col: 3 }, "over a blank run to the previous word");
	assert.deepEqual(at({ row: 1, col: 3 }), { row: 0, col: 5 }, "onto the previous row");
	assert.deepEqual(at({ row: 0, col: 5 }), { row: 0, col: 0 });
	assert.deepEqual(at({ row: 0, col: 0 }), { row: 0, col: 0 }, "at the first word");
});

test("e goes to the end of the word, across blank runs and rows", () => {
	const view = rows(0, ["one  two", "   three"]);
	const at = (cursor) => C.step(state({ cursor }), "e", view).state.cursor;
	assert.deepEqual(at({ row: 0, col: 0 }), { row: 0, col: 2 });
	assert.deepEqual(at({ row: 0, col: 2 }), { row: 0, col: 7 }, "past the blank run");
	assert.deepEqual(at({ row: 0, col: 7 }), { row: 1, col: 7 }, "onto the next row");
});

test("the word motions stay inside the rows they were given", () => {
	const view = rows(0, ["one", "two"]);
	assert.deepEqual(C.step(state({ cursor: { row: 1, col: 2 } }), "w", view).state.cursor, { row: 1, col: 2 });
	assert.deepEqual(C.step(state({ cursor: { row: 1, col: 2 } }), "e", view).state.cursor, { row: 1, col: 2 });
});

test("ctrl-u and ctrl-d move half a page, ctrl-b and ctrl-f a whole one", () => {
	const texts = Array.from({ length: 20 }, (_, i) => `row ${i}`);
	const view = rows(0, texts);
	const at = (key, over = {}) => C.step(state({ total: 20, page: 8, cursor: { row: 10, col: 0 }, ...over }), key, view).state.cursor.row;
	assert.equal(at("ctrl-u"), 6);
	assert.equal(at("ctrl-d"), 14);
	assert.equal(at("ctrl-b"), 2);
	assert.equal(at("ctrl-f"), 18);
	assert.equal(at("ctrl-u", { cursor: { row: 2, col: 0 } }), 0, "clamped at row 0");
	assert.equal(at("ctrl-f", { cursor: { row: 18, col: 0 } }), 19, "clamped at the last row");
});

test("the page size falls back to 24 rows", () => {
	const texts = Array.from({ length: 40 }, (_, i) => `row ${i}`);
	const view = rows(0, texts);
	assert.equal(C.step(state({ total: 40, page: 0, cursor: { row: 20, col: 0 } }), "ctrl-b", view).state.cursor.row, 0);
});

test("a move in NORMAL mode selects the one cell under the cursor, with to so the view follows", () => {
	const out = C.step(state(), "l", rows(0, ["abc"]));
	assert.deepEqual(out.actions, [{ command: "terminal.select", args: { at: { row: 0, col: 1 }, to: { row: 0, col: 1 } } }]);
});

test("v starts a character selection from the cursor and v again returns to NORMAL", () => {
	const opened = C.step(state({ cursor: { row: 0, col: 1 } }), "v", rows(0, ["abc"]));
	assert.equal(opened.state.mode, "visual");
	assert.deepEqual(opened.state.anchor, { row: 0, col: 1 });
	assert.deepEqual(opened.actions, [{ command: "terminal.select", args: { at: { row: 0, col: 1 }, to: { row: 0, col: 1 } } }]);

	const moved = C.step(opened.state, "l", rows(0, ["abc"]));
	assert.deepEqual(moved.actions, [{ command: "terminal.select", args: { at: { row: 0, col: 1 }, to: { row: 0, col: 2 } } }]);

	const closed = C.step(moved.state, "v", rows(0, ["abc"]));
	assert.equal(closed.state.mode, "normal");
	assert.equal(closed.state.anchor, null);
	assert.deepEqual(closed.actions, [{ command: "terminal.select", args: { at: { row: 0, col: 2 }, to: { row: 0, col: 2 } } }]);
});

test("V selects whole lines: the select command carries mode line", () => {
	const opened = C.step(state({ cursor: { row: 0, col: 2 } }), "V", rows(0, ["abc", "def"]));
	assert.equal(opened.state.mode, "vline");
	const moved = C.step(opened.state, "j", rows(0, ["abc", "def"]));
	assert.deepEqual(moved.actions, [
		{ command: "terminal.select", args: { at: { row: 0, col: 2 }, to: { row: 1, col: 2 }, mode: "line" } },
	]);
	const closed = C.step(moved.state, "V", rows(0, ["abc", "def"]));
	assert.equal(closed.state.mode, "normal");
});

test("V then v switches the selection from lines to characters", () => {
	const opened = C.step(state(), "V", rows(0, ["abc"]));
	const switched = C.step(opened.state, "v", rows(0, ["abc"]));
	assert.equal(switched.state.mode, "visual");
	assert.deepEqual(switched.state.anchor, { row: 0, col: 0 });
});

test("y copies and leaves, enter does the same", () => {
	for (const key of ["y", "enter"]) {
		assert.deepEqual(C.step(state(), key, rows(0, ["abc"])).actions, [
			{ command: "terminal.copy" },
			{ effect: "copy" },
			{ effect: "close" },
		]);
	}
});

test("Y selects the cursor's line, copies it and leaves", () => {
	assert.deepEqual(C.step(state({ cursor: { row: 1, col: 4 } }), "Y", rows(0, ["abc", "defg"])).actions, [
		{ command: "terminal.select", args: { at: { row: 1, col: 0 }, mode: "line" } },
		{ command: "terminal.copy" },
		{ effect: "copy" },
		{ effect: "close" },
	]);
});

test("/ and ? leave copy mode and search", () => {
	for (const key of ["/", "?"]) {
		assert.deepEqual(C.step(state(), key, rows(0, ["abc"])).actions, [{ effect: "close" }, { effect: "search" }]);
	}
});

test("q and escape leave copy mode", () => {
	for (const key of ["q", "escape"]) {
		assert.deepEqual(C.step(state(), key, rows(0, ["abc"])).actions, [{ effect: "close" }]);
	}
});

test("a key outside the map is ignored, so a stray press does not close copy mode", () => {
	const before = state();
	for (const key of ["x", "Q", "f1", "ctrl-z", "tab", "backspace"]) {
		const out = C.step(before, key, rows(0, ["abc"]));
		assert.deepEqual(out.actions, [], `actions for ${key}`);
		assert.deepEqual(out.state.cursor, before.cursor, `cursor for ${key}`);
		assert.equal(out.state.mode, "normal");
	}
});

test("statusLine names the mode and the cursor place", () => {
	assert.equal(C.statusLine(null), "Copy mode · reading the cursor");
	assert.equal(C.statusLine(state({ cursor: { row: 3, col: 4 } })), "NORMAL  3:4  of 3");
	assert.equal(C.statusLine(state({ mode: "visual" })), "VISUAL  0:0  of 3");
	assert.equal(C.statusLine(state({ mode: "vline" })), "V-LINE  0:0  of 3");
});

test("targetRow names the row a jump lands on, clamped to the view", () => {
	const at = (key, over = {}) => C.targetRow(state({ total: 100, page: 10, cursor: { row: 40, col: 3 }, ...over }), key);
	assert.equal(at("G"), 99);
	assert.equal(at("g"), 0);
	assert.equal(at("ctrl-d"), 45);
	assert.equal(at("ctrl-f"), 50);
	assert.equal(at("ctrl-b", { cursor: { row: 5, col: 3 } }), 0, "clamped at row 0");
	assert.equal(at("j"), 40, "a one-row move stays put");
});

test("a far jump keeps the column when the target row's text is in the window", () => {
	// main.js reads the rows around targetRow, so G lands on a row the window holds.
	const state100 = state({ total: 100, page: 10, cursor: { row: 40, col: 3 } });
	const target = C.targetRow(state100, "G");
	assert.equal(target, 99);
	const texts = Array.from({ length: 9 }, (_, i) => (i === 8 ? "abcdef" : ""));
	const out = C.step(state100, "G", rows(91, texts));
	assert.equal(out.state.cursor.row, 99);
	assert.equal(out.state.cursor.col, 3, "the column is kept, not reset to 0");
});

test("a row's text counts columns, not cells", () => {
	const cells = (list) => list.map(([text, wide = false]) => ({ text, wide }));
	assert.equal(C.rowText(cells([["a"], [""], ["b"]])), "a b", "an empty cell is a space");
	assert.equal(C.rowText(cells([["日", true], ["b"]])), "日 b", "a wide cell holds two columns");
	assert.equal(C.rowText(cells([["日", true], [""], ["b"]])), "日  b");
	assert.equal(C.rowText([]), "");
});

test("windowFor reads rows around the cursor and never starts below row 0", () => {
	assert.deepEqual(C.windowFor(0), { from: 0, count: C.WINDOW_ROWS });
	assert.deepEqual(C.windowFor(100), { from: 100 - C.WINDOW_BEFORE, count: C.WINDOW_ROWS });
});

test("a missing rows window still moves and clamps, so a read failure is not a crash", () => {
	const out = C.step(state({ total: 2 }), "j", null);
	assert.equal(out.state.cursor.row, 1);
	assert.equal(press({ key: "h", modifiers: {} }).state.cursor.col, 0);
});

// A state with the cursor at row 40 in a view of rows 35..44 of 100, for the view keys.
const viewState = (over = {}) => state({
	total: 100,
	page: 10,
	cursor: { row: 40, col: 2 },
	scroll: { total: 100, offset: 35, len: 10, from_bottom: 55 },
	...over,
});

const viewStep = (event, over = {}) => C.step(viewState(over), C.normalizeKey(typeof event === "string" ? { key: event, modifiers: {} } : event), rows(0, ["abc"]));

// The lines of the scroll action at the front of an action list, 0 when there is none.
const scrollLines = (out) => (out.actions[0]?.command === "terminal.scroll" ? out.actions[0].args.lines : 0);

test("followScroll keeps the cursor inside the view: above, inside, below", () => {
	const scroll = { total: 100, offset: 10, len: 10, from_bottom: 80 };
	assert.equal(C.followScroll(5, scroll), -5, "above the view scrolls up by the rows out");
	assert.equal(C.followScroll(9, scroll), -1);
	assert.equal(C.followScroll(10, scroll), 0, "the top row is visible");
	assert.equal(C.followScroll(19, scroll), 0, "the bottom row is visible");
	assert.equal(C.followScroll(20, scroll), 1, "below the view scrolls down by the rows out");
	assert.equal(C.followScroll(25, scroll), 6);
});

test("followScroll: a null scroll (the alternate screen) or an empty view does nothing", () => {
	assert.equal(C.followScroll(25, null), 0);
	assert.equal(C.followScroll(25, undefined), 0);
	assert.equal(C.followScroll(25, { total: 100, offset: 10, len: 0, from_bottom: 90 }), 0);
});

test("a NORMAL select carries to, so Herdr follows the cursor with the view", () => {
	const out = C.step(state(), "l", rows(0, ["abc"]));
	assert.deepEqual(out.actions, [{ command: "terminal.select", args: { at: { row: 0, col: 1 }, to: { row: 0, col: 1 } } }]);
	// Leave a visual selection: the one-cell select that follows also carries to.
	const visual = C.step(state(), "v", rows(0, ["abc"]));
	const closed = C.step(visual.state, "v", rows(0, ["abc"]));
	assert.deepEqual(closed.actions, [{ command: "terminal.select", args: { at: { row: 0, col: 0 }, to: { row: 0, col: 0 } } }]);
});

test("a move below the view scrolls it down so the cursor stays visible", () => {
	const out = C.step(viewState({ cursor: { row: 19, col: 0 }, scroll: { total: 100, offset: 10, len: 10, from_bottom: 80 } }), "j", rows(0, ["abc"]));
	assert.equal(out.state.cursor.row, 20);
	assert.deepEqual(out.actions, [
		{ command: "terminal.scroll", args: { lines: 1 } },
		{ command: "terminal.select", args: { at: { row: 20, col: 0 }, to: { row: 20, col: 0 } } },
	]);
});

test("a move above the view scrolls it up so the cursor stays visible", () => {
	const out = C.step(viewState({ cursor: { row: 10, col: 0 }, scroll: { total: 100, offset: 10, len: 10, from_bottom: 80 } }), "k", rows(0, ["abc"]));
	assert.equal(out.state.cursor.row, 9);
	assert.equal(scrollLines(out), -1);
});

test("a move inside the view does not scroll it", () => {
	assert.equal(scrollLines(viewStep("j", { cursor: { row: 41, col: 0 } })), 0);
});

test("ctrl-e and ctrl-y scroll the view one line and keep the cursor on screen", () => {
	const down = viewStep({ key: "e", modifiers: { control: true } });
	assert.equal(scrollLines(down), 1, "ctrl-e scrolls down one line");
	assert.equal(down.state.cursor.row, 40, "a cursor inside the new view stays put");
	assert.deepEqual(down.actions[1], { command: "terminal.select", args: { at: { row: 40, col: 0 }, to: { row: 40, col: 0 } } });

	const up = viewStep({ key: "y", modifiers: { control: true } });
	assert.equal(scrollLines(up), -1, "ctrl-y scrolls up one line");
	assert.equal(up.state.cursor.row, 40);

	const top = viewStep({ key: "e", modifiers: { control: true } }, { cursor: { row: 35, col: 0 } });
	assert.equal(top.state.cursor.row, 36, "a cursor at the top row moves down with the view");

	const bottom = viewStep({ key: "y", modifiers: { control: true } }, { cursor: { row: 44, col: 0 } });
	assert.equal(bottom.state.cursor.row, 43, "a cursor at the bottom row moves up with the view");
});

test("ctrl-e stops scrolling at the end of the history", () => {
	const out = C.step(viewState({ cursor: { row: 95, col: 0 }, scroll: { total: 100, offset: 90, len: 10, from_bottom: 0 } }), "ctrl-e", rows(0, ["abc"]));
	assert.equal(scrollLines(out), 0);
	assert.equal(out.state.cursor.row, 95);
});

test("zz, zt and zb put the cursor row at the middle, top and bottom of the view", () => {
	const zz = viewStep("zz");
	assert.equal(scrollLines(zz), 1, "row 40 is already the middle of 35..44");
	assert.equal(zz.state.cursor.row, 40);
	assert.equal(zz.state.scroll.offset, 36);

	const zt = viewStep("zt");
	assert.equal(scrollLines(zt), 5);
	assert.equal(zt.state.cursor.row, 40);

	const zb = viewStep("zb");
	assert.equal(scrollLines(zb), -4);
	assert.equal(zb.state.cursor.row, 40);

	// A cursor at the first row cannot be put at the middle: the view clamps at row 0.
	const first = C.step(viewState({ cursor: { row: 0, col: 0 }, scroll: { total: 100, offset: 0, len: 10, from_bottom: 90 } }), "zz", rows(0, ["abc"]));
	assert.equal(scrollLines(first), 0);
	assert.equal(first.state.scroll.offset, 0);
});

test("H, M and L move the cursor to the top, middle and bottom row of the view", () => {
	assert.equal(viewStep("H").state.cursor.row, 35);
	assert.equal(viewStep("M").state.cursor.row, 39);
	assert.equal(viewStep("L").state.cursor.row, 44);
	assert.equal(scrollLines(viewStep("H")), 0, "the view already holds the cursor row");
});

test("a shifted H, M or L arrives as the lowercase key plus shift", () => {
	// normalizeKey is what main.js calls first; the letter plus shift is the capital key.
	for (const [lower, row] of [["h", 35], ["m", 39], ["l", 44]]) {
		const key = C.normalizeKey({ key: lower, modifiers: { shift: true } });
		assert.equal(key, lower.toUpperCase());
		assert.equal(C.step(viewState(), key, rows(0, ["abc"])).state.cursor.row, row);
	}
});

test("targetRow reads the view row that H, M and L land on", () => {
	const s = viewState();
	assert.equal(C.targetRow(s, "H"), 35);
	assert.equal(C.targetRow(s, "M"), 39);
	assert.equal(C.targetRow(s, "L"), 44);
});

test("the key table lists the view keys", () => {
	const listed = C.KEY_TABLE.flatMap((entry) => entry.keys.split(" "));
	for (const key of ["ctrl-e", "ctrl-y", "zz", "zt", "zb", "H", "M", "L"]) {
		assert.ok(listed.includes(key), `key ${key} is in KEY_TABLE`);
	}
});
