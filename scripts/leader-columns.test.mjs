// Tests for the leader overlay's column packing (herdr-app mods/leader/logic.js).
// Run: node --test scripts/leader-columns.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import * as L from "../herdr-app/.config/herdr-app/mods/leader/logic.js";

const MAX_ROWS = 16;

// A column's height: one heading row plus every key row.
const height = (column) => column.reduce((rows, group) => rows + L.rowsFor(group).length + 1, 0);

test("every group appears exactly once, in GROUPS order", () => {
	const columns = L.columnsFor(L.GROUPS, MAX_ROWS);
	assert.deepEqual(columns.flat(), L.GROUPS);
	for (const group of L.GROUPS) {
		assert.equal(columns.flat().filter((name) => name === group).length, 1, `group ${group}`);
	}
});

test("no column passes maxRows unless it holds one long group", () => {
	for (const column of L.columnsFor(L.GROUPS, MAX_ROWS)) {
		if (height(column) <= MAX_ROWS) continue;
		assert.equal(column.length, 1, `${column.join(", ")} must be one long group`);
		assert.ok(height(column) > MAX_ROWS, `${column.join(", ")} really is long`);
	}
});

test("a group is packed into the column above it when it still fits", () => {
	// Panels, Pi and App are 5 rows each with their headings: 15, inside maxRows.
	assert.deepEqual(L.columnsFor(["Panels", "Pi", "App"], MAX_ROWS), [["Panels", "Pi", "App"]]);
	assert.deepEqual(L.columnsFor(["Pi", "App"], MAX_ROWS), [["Pi", "App"]]);
});

test("a group that would pass maxRows starts the next column", () => {
	// Panes is 15 rows, so 15 + 1 + 12 (Tabs) passes 16.
	const columns = L.columnsFor(L.GROUPS, MAX_ROWS);
	assert.equal(columns[0][0], "Panes");
	assert.equal(columns[0].length, 1);
	assert.equal(columns[1][0], "Tabs");
});

test("a group longer than maxRows gets a column of its own and is not split", () => {
	assert.deepEqual(L.columnsFor(["Panels", "Panes", "Pi"], 5), [["Panels"], ["Panes"], ["Pi"]]);
});

test("the real groups with maxRows 16 fit in at most 4 columns", () => {
	assert.ok(L.columnsFor(L.GROUPS, MAX_ROWS).length <= 4, `columns: ${L.columnsFor(L.GROUPS, MAX_ROWS).length}`);
});

test("no groups give no columns", () => {
	assert.deepEqual(L.columnsFor([], MAX_ROWS), []);
	assert.deepEqual(L.columnsFor(null, MAX_ROWS), []);
});
