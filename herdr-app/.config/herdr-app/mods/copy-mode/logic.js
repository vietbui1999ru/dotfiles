// Pure logic for the copy-mode mod: every vi motion, the mode machine and the action list a
// key produces. No imports from `herdr` or `gpui-*`, so Node can test it
// (scripts/copy-mode-logic.test.mjs).
//
// state: { mode: "normal" | "visual" | "vline", cursor: {row, col}, anchor: {row, col} | null,
//          total: number of rows in the view, page: visible rows }
// rows:  { from: row index of texts[0], texts: [row text, ...] } — the rows near the cursor
//        read with terminalRows.
// step returns { state, actions }. An action is { command, args } for run(), or
// { effect: "copy" | "close" | "search" } for main.js to do itself.

// The key table, in the order the helper lists it. T5's keymaps mod reads this.
export const KEY_TABLE = [
	{ keys: "h j k l", desc: "Move the cursor one cell or row" },
	{ keys: "arrows", desc: "Move the cursor one cell or row" },
	{ keys: "w b e", desc: "Next word start, previous word start, word end" },
	{ keys: "0 $ ^", desc: "Line start, last non-blank, first non-blank" },
	{ keys: "ctrl-u ctrl-d", desc: "Move half a page up or down" },
	{ keys: "ctrl-b ctrl-f", desc: "Move a full page up or down" },
	{ keys: "g G", desc: "First row, last row" },
	{ keys: "v", desc: "Start or stop a character selection" },
	{ keys: "V", desc: "Start or stop a whole-line selection" },
	{ keys: "y enter", desc: "Copy the selection and leave copy mode" },
	{ keys: "Y", desc: "Copy the cursor's line and leave copy mode" },
	{ keys: "/ ?", desc: "Leave copy mode and search the terminal" },
	{ keys: "q escape", desc: "Leave copy mode" },
];

// Shifted or modified keys arrive as a key plus modifiers; step matches one string.
export function normalizeKey(event) {
	if (!event || typeof event.key !== "string" || !event.key) return null;
	const key = event.key;
	if (key === "tab") return "tab";
	const mods = event.modifiers ?? {};
	if (mods.control) return `ctrl-${key}`;
	if (mods.alt || mods.platform || mods.function) return `alt-${key}`;
	// A shifted letter arrives as the lower-case key plus shift, so G reads as g without this.
	// The character the keystroke types is the exact answer when the event carries it.
	if (mods.shift) {
		if (typeof event.key_char === "string" && event.key_char) return event.key_char;
		if (key.length === 1) return key.toUpperCase();
	}
	return key;
}

const isSpace = (ch) => ch === undefined || ch === " " || ch === "\t";

// The text of one row, "" for a row outside the window.
function lineText(rows, row) {
	return rows.texts[row - rows.from] ?? "";
}

// The last column a cursor may sit on in that row: 0 on an empty row.
function lastColumn(rows, row) {
	return Math.max(0, lineText(rows, row).length - 1);
}

function clampColumn(rows, row, col) {
	return Math.max(0, Math.min(col, lastColumn(rows, row)));
}

function clampRow(state, row) {
	return Math.max(0, Math.min(row, Math.max(0, state.total - 1)));
}

function lastNonBlank(text) {
	for (let i = text.length - 1; i >= 0; i--) if (!isSpace(text[i])) return i;
	return 0;
}

function firstNonBlank(text) {
	for (let i = 0; i < text.length; i++) if (!isSpace(text[i])) return i;
	return 0;
}

// Next word start from (row, col), across rows, splitting on whitespace. Stays inside the
// window; when the window has no word left, it returns the window's last cell.
function nextWordStart(rows, row, col) {
	let ri = row - rows.from;
	let ci = col;
	const { texts } = rows;
	for (;;) {
		const text = texts[ri] ?? "";
		if (ci >= text.length || isSpace(text[ci])) break;
		ci++;
	}
	for (;;) {
		const text = texts[ri] ?? "";
		while (ci < text.length && isSpace(text[ci])) ci++;
		if (ci < text.length) return { row: rows.from + ri, col: ci };
		if (ri + 1 >= texts.length) return { row: rows.from + ri, col: Math.max(0, text.length - 1) };
		ri++;
		ci = 0;
	}
}

// Previous word start from (row, col), across rows. Stays inside the window.
function previousWordStart(rows, row, col) {
	let ri = row - rows.from;
	let ci = col;
	const { texts } = rows;
	if (ci > 0) ci--;
	else if (ri > 0) {
		ri--;
		ci = Math.max(0, (texts[ri] ?? "").length - 1);
	} else return { row: rows.from, col: 0 };
	for (;;) {
		const text = texts[ri] ?? "";
		while (ci > 0 && isSpace(text[ci])) ci--;
		if (!isSpace(text[ci])) break;
		if (ri === 0) return { row: rows.from, col: 0 };
		ri--;
		ci = Math.max(0, (texts[ri] ?? "").length - 1);
	}
	for (;;) {
		const text = texts[ri] ?? "";
		if (ci === 0 || isSpace(text[ci - 1])) break;
		ci--;
	}
	return { row: rows.from + ri, col: ci };
}

// End of the next word from (row, col), across rows. Stays inside the window.
function nextWordEnd(rows, row, col) {
	let ri = row - rows.from;
	let ci = col;
	const { texts } = rows;
	const text = texts[ri] ?? "";
	if (ci + 1 < text.length) ci++;
	else if (ri + 1 < texts.length) {
		ri++;
		ci = 0;
	} else return { row: rows.from + ri, col: Math.max(0, text.length - 1) };
	for (;;) {
		const rowText = texts[ri] ?? "";
		while (ci < rowText.length && isSpace(rowText[ci])) ci++;
		if (ci < rowText.length) break;
		if (ri + 1 >= texts.length) return { row: rows.from + ri, col: Math.max(0, rowText.length - 1) };
		ri++;
		ci = 0;
	}
	for (;;) {
		const rowText = texts[ri] ?? "";
		if (ci + 1 >= rowText.length || isSpace(rowText[ci + 1])) break;
		ci++;
	}
	return { row: rows.from + ri, col: ci };
}

const cell = (c) => ({ row: c.row, col: c.col });

// One row's cells as text whose index is the column: an empty cell is a space, and a wide cell
// is followed by a placeholder for the spacer column the app leaves out.
export function rowText(cells) {
	let text = "";
	for (const entry of cells ?? []) {
		text += entry?.text ? entry.text : " ";
		if (entry?.wide) text += " ";
	}
	return text;
}

// The selection commands for the cursor's current place and mode.
function showActions(state) {
	if (state.mode === "normal" || !state.anchor) {
		return [{ command: "terminal.select", args: { at: cell(state.cursor) } }];
	}
	const args = { at: cell(state.anchor), to: cell(state.cursor) };
	if (state.mode === "vline") args.mode = "line";
	return [{ command: "terminal.select", args }];
}

// The keys that move the cursor, as { rowDelta, pageDelta, to } or a word or line motion.
const MOVE_KEYS = new Set(["h", "j", "k", "l", "left", "down", "up", "right", "w", "b", "e", "0", "$", "^"]);
const PAGE_KEYS = new Set(["ctrl-u", "ctrl-d", "ctrl-b", "ctrl-f"]);

// One key's effect on the state. `rows` is the window of rows around the cursor.
export function step(state, key, rows) {
	const next = { ...state, cursor: cell(state.cursor), anchor: state.anchor ? cell(state.anchor) : null };
	const view = rows ?? { from: 0, texts: [] };

	if (key === "escape" || key === "q") return { state: next, actions: [{ effect: "close" }] };
	if (key === "/" || key === "?") return { state: next, actions: [{ effect: "close" }, { effect: "search" }] };
	if (key === "y" || key === "enter") {
		return { state: next, actions: [{ command: "terminal.copy" }, { effect: "copy" }, { effect: "close" }] };
	}
	if (key === "Y") {
		const line = { at: { row: next.cursor.row, col: 0 }, mode: "line" };
		return {
			state: next,
			actions: [
				{ command: "terminal.select", args: line },
				{ command: "terminal.copy" },
				{ effect: "copy" },
				{ effect: "close" },
			],
		};
	}
	if (key === "v" || key === "V") {
		const mode = key === "v" ? "visual" : "vline";
		if (next.mode === mode) {
			next.mode = "normal";
			next.anchor = null;
		} else {
			next.mode = mode;
			next.anchor = cell(next.cursor);
		}
		return { state: next, actions: showActions(next) };
	}

	const moving = MOVE_KEYS.has(key) || PAGE_KEYS.has(key) || key === "g" || key === "G";
	if (!moving) return { state: next, actions: [] };

	if (key === "h" || key === "left") next.cursor.col = clampColumn(view, next.cursor.row, next.cursor.col - 1);
	else if (key === "l" || key === "right") next.cursor.col = clampColumn(view, next.cursor.row, next.cursor.col + 1);
	else if (key === "j" || key === "down") moveRow(next, view, 1);
	else if (key === "k" || key === "up") moveRow(next, view, -1);
	else if (key === "g" || key === "G" || PAGE_KEYS.has(key)) moveRow(next, view, jumpRows(next, key));
	else if (key === "0") next.cursor.col = 0;
	else if (key === "$") next.cursor.col = lastNonBlank(lineText(view, next.cursor.row));
	else if (key === "^") next.cursor.col = firstNonBlank(lineText(view, next.cursor.row));
	else if (key === "w") next.cursor = nextWordStart(view, next.cursor.row, next.cursor.col);
	else if (key === "b") next.cursor = previousWordStart(view, next.cursor.row, next.cursor.col);
	else if (key === "e") next.cursor = nextWordEnd(view, next.cursor.row, next.cursor.col);

	next.cursor.row = clampRow(next, next.cursor.row);
	next.cursor.col = clampColumn(view, next.cursor.row, next.cursor.col);
	return { state: next, actions: showActions(next) };
}

// Moves the cursor by `delta` rows and keeps the column inside the new row. Both ends clamp to
// the view.
function moveRow(state, rows, delta) {
	state.cursor.row = clampRow(state, state.cursor.row + delta);
	state.cursor.col = clampColumn(rows, state.cursor.row, state.cursor.col);
}

// How far a key jumps: the page keys by a page or half of one, g and G to the view's ends.
function jumpRows(state, key) {
	const page = Math.max(1, Math.floor(state.page || 24));
	if (key === "g") return -state.cursor.row;
	if (key === "G") return state.total - 1 - state.cursor.row;
	if (key === "ctrl-u") return -Math.max(1, Math.floor(page / 2));
	if (key === "ctrl-d") return Math.max(1, Math.floor(page / 2));
	if (key === "ctrl-b") return -page;
	if (key === "ctrl-f") return page;
	return 0;
}

// The row a jump lands on, clamped to the view. main.js reads that row's text before step runs:
// a jump past the read window would otherwise clamp the cursor's column against a row it does
// not hold, and the column would reset to 0.
export function targetRow(state, key) {
	return clampRow(state, state.cursor.row + jumpRows(state, key));
}

// The rows to read for the window around the cursor: from, count.
export const WINDOW_BEFORE = 8;
export const WINDOW_ROWS = 32;

export function windowFor(row) {
	return { from: Math.max(0, row - WINDOW_BEFORE), count: WINDOW_ROWS };
}

// The status line: the mode and where the cursor is.
export const MODE_LABEL = { normal: "NORMAL", visual: "VISUAL", vline: "V-LINE" };

export function statusLine(state) {
	if (!state) return "Copy mode · reading the cursor";
	return `${MODE_LABEL[state.mode] ?? "NORMAL"}  ${state.cursor.row}:${state.cursor.col}  of ${state.total}`;
}
