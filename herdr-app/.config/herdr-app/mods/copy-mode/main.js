// Copy mode: a tmux copy-mode-vi equivalent for Herdr's terminals. It keeps a cursor in its own
// state, mirrors it into the terminal's selection, and turns vi motions into terminal.select,
// terminal.copy and terminal.search commands.
//
// The selection is the source of truth for what gets copied: a one-cell selection in NORMAL,
// anchor to cursor in VISUAL, whole rows in V-LINE. Every motion re-selects. Leaving clears the
// selection and scrolls back to the live screen, as tmux does.
//
// Pure logic (the motions, the mode machine, the action list) is in ./logic.js and tested in
// Node. This file reads input, calls step() and runs what step() returns.

import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import {
	props, run, focused, panes, terminalRows, closeOverlay, notify, theme, exec, shared, setShared,
} from "herdr";
import { step, normalizeKey, rowText, targetRow, windowFor, statusLine, KEY_TABLE } from "./logic.js";

// The visible rows when panes() reports no scroll (the alternate screen, a missing view).
const PAGE_FALLBACK = 24;
// How many 16 ms waits for the selection terminal.select asked for to arrive.
const SELECT_TRIES = 20;
// A yank needs Herdr's copy to reach the clipboard before pbpaste reads it.
const COPY_DELAY = 150;

export default class CopyMode extends View {
	init(_p, cx) {
		this.handle = cx.focus_handle();
		this.handle.focus();
		this.state = null;
		this.terminal = null;
		this.exited = false;
		// The keymaps mod lists these keys; shared state is how one mod hands a table to another.
		setShared("keys.copy-mode", KEY_TABLE);
		this.start(cx);
	}

	// Anchor the cursor on the terminal's own cursor, then follow keyboard presses.
	start(cx) {
		cx.spawn(async (cx) => {
			const terminal = focused()?.terminal;
			if (!terminal) {
				notify({ title: "Copy mode needs a terminal", level: "info", timeout: 4000 });
				closeOverlay(props().overlay);
				return;
			}
			this.terminal = terminal;
			run("terminal.select", { at: "cursor", terminal });
			const end = await this.selectionEnd(cx);
			if (!end) {
				notify({ title: "Copy mode could not read the cursor", level: "warning", timeout: 4000 });
				closeOverlay(props().overlay);
				return;
			}
			this.state = {
				mode: "normal",
				cursor: { row: end.row, col: end.col },
				anchor: null,
				total: this.totalRows(end.row),
				page: this.pageRows(),
			};
			cx.notify();
		});
	}

	// terminal.select applies just after the call returns, so the selection is read in a short
	// poll rather than once.
	async selectionEnd(cx) {
		for (let attempt = 0; attempt < SELECT_TRIES; attempt++) {
			const end = focused()?.selection?.end;
			if (end) return end;
			await this.tick(cx);
		}
		return null;
	}

	tick(cx, ms = 16) {
		return new Promise((resolve) => cx.timer.after(ms, () => resolve()));
	}

	// Every retained row plus the active screen, as terminalRows counts them.
	totalRows(row) {
		const read = terminalRows(this.terminal, 0, 1);
		return read?.total ?? row + 1;
	}

	// The visible rows: what one page in ctrl-f, ctrl-b, ctrl-u and ctrl-d means.
	pageRows() {
		const pane = panes().find((p) => p.terminal === this.terminal);
		return pane?.scroll?.len ?? PAGE_FALLBACK;
	}

	// The pane's history scroll, or null on the alternate screen. Its rows count from the oldest
	// history, the same as a terminalRows row, so the cursor row can be kept inside it.
	paneScroll() {
		const pane = panes().find((p) => p.terminal === this.terminal);
		return pane?.scroll ?? null;
	}

	// The rows around `row`: the cursor's row, or the row a far jump lands on, so the column is
	// clamped against the row the cursor really lands on.
	readRows(row = this.state.cursor.row) {
		const { from, count } = windowFor(row);
		const read = terminalRows(this.terminal, from, count);
		if (!read) return null;
		return { from, texts: read.rows.map((r) => rowText(r.cells)), total: read.total };
	}

	onKey(event, cx) {
		if (!this.state) return;
		const key = normalizeKey(event);
		if (!key) return;
		const scroll = this.paneScroll();
		const rows = this.readRows(targetRow({ ...this.state, scroll }, key));
		if (!rows) return;
		const out = step({ ...this.state, total: rows.total, page: this.pageRows(), scroll }, key, rows);
		this.state = out.state;
		for (const action of out.actions) this.act(action, cx);
		cx.notify();
	}

	act(action, cx) {
		if (action.effect === "close") { this.exit(); return; }
		if (action.effect === "search") { run("terminal.search", { terminal: this.terminal }); return; }
		if (action.effect === "copy") { this.record(cx); return; }
		run(action.command, action.args ?? {});
	}

	// A yank reaches the clipboard history too, so cmd-ctrl-y can paste it again later. A mod may
	// not import another mod, so the text waits in shared state and clip merges it when it opens.
	record(cx) {
		cx.spawn(async (cx) => {
			await this.tick(cx, COPY_DELAY);
			try {
				const copied = await exec("pbpaste");
				const text = copied?.stdout ?? "";
				if (!text.trim()) return;
				const pending = shared("clip.pending");
				const list = Array.isArray(pending) ? pending : [];
				setShared("clip.pending", [...list, text]);
			} catch (e) {
				console.error("copy-mode: clipboard history:", e?.message ?? e);
			}
		});
	}

	// Back to the live screen: tmux leaves copy mode at the bottom, with nothing selected.
	exit() {
		this.cleanup();
		closeOverlay(props().overlay);
	}

	cleanup() {
		if (this.exited) return;
		this.exited = true;
		if (!this.terminal) return;
		run("terminal.clear_selection", { terminal: this.terminal });
		run("terminal.scroll", { to: "bottom", terminal: this.terminal });
	}

	// Esc closes the popup without going through a key: clear the selection here too.
	async close() {
		this.cleanup();
	}

	render() {
		const t = theme();
		const state = this.state;
		return v_flex().id("copy-mode").size_full().p(8).gap(3).bg(t.popover).rounded(8)
			.border_1().border_color(t.border).text_color(t.foreground)
			.track_focus(this.handle)
			.on_key_down((e, cx) => { cx.stop_propagation(); this.onKey(e, cx); })
			.child(div().text_size(12).font_semibold().text_color(state ? t.accent : t.dim).child(statusLine(state)))
			.child(div().text_size(10).text_color(t.dim).truncate().child(KEY_TABLE.map((key) => key.keys).join(" · ")));
	}
}
