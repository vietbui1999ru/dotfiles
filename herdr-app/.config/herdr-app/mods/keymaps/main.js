// Keymaps: the Herdr equivalent of nvim's :Telescope keymaps plus which-key. One list over
// keys.json's bindings, the leader's map, the copy-mode and clip tables and nvim's own maps,
// with a fuzzy search, a preview of what the selected row runs, and a way into the file that
// writes it.
//
// The scoring, ranking, completion and description order are in ./logic.js (pure, tested in
// Node); the sources are in ./sources.js; the helper's own keys and the source order are the
// person's, in config.json.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, run, closeOverlay, notify, theme, home, exec, readTextFile, writeTextFile, checking, shared } from "herdr";
import { DEFAULT_CONFIG, ROW_PX, complete, descWith, keyAction, preview, rank, shouldYield, wheelStep } from "./logic.js";
import { cacheAge, descPath, dumpNvim, loadConfig, loadRows, missingSources } from "./sources.js";

const VISIBLE = 12;
const DAY = 24 * 60 * 60 * 1000;
// How often the dialog checks whether the leader has taken the keys. Shared state has no
// subscription, so it is polled.
const LEADER_POLL_MS = 150;

export default class Keymaps extends View {
	init(_p, cx) {
		this.handle = cx.focus_handle();
		this.handle.focus();
		this.config = DEFAULT_CONFIG;
		this.rows = [];
		this.drafted = [];
		this.query = "";
		this.selection = 0;
		this.wheelCarry = 0;
		this.note = "Loading";
		// A check has no keys to read and must not run the nvim dump.
		if (checking()) return;
		this.load(cx, false);
		cx.timer.every(LEADER_POLL_MS, () => this.yieldToLeader());
	}

	// The leader owns the keys while its overlay is open or a sticky mode is active. Closing here
	// lets the leader's next press reach the leader instead of this list.
	yieldToLeader() {
		if (!shouldYield({ overlay: shared("leader.overlay"), mode: shared("leader.mode") })) return;
		closeOverlay(props().overlay);
	}

	// Reads every source, dumping nvim's maps first when the cache is missing or a day old.
	load(cx, fresh) {
		cx.spawn(async (cx) => {
			this.config = await loadConfig();
			if (fresh || (await cacheAge()) === null || (await cacheAge()) > DAY) await this.dump();
			try {
				const { rows } = await loadRows(this.config);
				this.rows = rows;
				const missing = missingSources(this.config);
				this.note = missing.length ? `${rows.length} keys · ${missing.join(", ")} appear after that mod opens once` : `${rows.length} keys`;
			} catch (e) {
				this.note = `Could not read the keys: ${e?.message ?? e}`;
			}
			this.drafted = rank(this.rows, this.query, this.config);
			cx.notify();
		});
	}

	async dump() {
		try {
			const out = await dumpNvim();
			if (out?.code) this.note = `nvim dump failed: ${out.stderr?.trim() || out.code}`;
		} catch (e) {
			this.note = `nvim dump failed: ${e?.message ?? e}`;
		}
	}

	onKey(event, cx) {
		// keystroke is the whole chord in the spelling keys.json uses, so ctrl-e, ctrl-r, ctrl-n,
		// ctrl-p and shift-tab match the config as it is written.
		const chord = event.keystroke ?? event.key ?? "";
		const action = keyAction(chord, this.config?.keys);
		if (action) { this.act(action, cx); return; }
		// Anything else that types goes into the query.
		const mods = event.modifiers ?? {};
		if (mods.control || mods.platform || mods.alt) return;
		this.type(event.key_char ?? event.key ?? "", cx);
	}

	act(action, cx) {
		if (action === "close") { closeOverlay(props().overlay); return; }
		if (action === "reload") { this.load(cx, true); return; }
		if (action === "run") { this.runRow(this.selected(), cx); return; }
		if (action === "edit") { this.editRow(this.selected(), cx); return; }
		if (action === "nextMatch") { this.completeQuery(cx); return; }
		if (action === "previousMatch") { this.move(-1, cx); return; }
		if (action === "next") { this.move(1, cx); return; }
		if (action === "previous") { this.move(-1, cx); return; }
	}

	// Typing re-ranks. Backspace takes one character off the end.
	type(key, cx) {
		if (key === "backspace") this.query = this.query.slice(0, -1);
		else if (key === "space") this.query += " ";
		else if (key.length === 1) this.query += key;
		else return;
		this.selection = 0;
		this.drafted = rank(this.rows, this.query, this.config);
		cx.notify();
	}

	// Tab: grow the query to the longest common prefix of the matches; when it cannot grow, move
	// to the next match.
	completeQuery(cx) {
		const out = complete(this.query, this.drafted);
		if (!out.advanced) { this.move(1, cx); return; }
		this.query = out.query;
		this.selection = 0;
		this.drafted = rank(this.rows, this.query, this.config);
		cx.notify();
	}

	move(delta, cx) {
		if (!this.drafted.length) return;
		this.selection = Math.max(0, Math.min(this.selection + delta, this.drafted.length - 1));
		cx.notify();
	}

	// A wheel or trackpad gesture over the list moves the selection by whole rows. The fraction of
	// a row that does not make a step yet is kept, so a slow trackpad scroll still moves.
	onWheel(event, cx) {
		const { rows, carry } = wheelStep(this.wheelCarry, event.delta_lines?.y, event.delta?.y, ROW_PX);
		this.wheelCarry = carry;
		if (rows) this.move(rows, cx);
	}

	selected() {
		return this.drafted[this.selection] ?? null;
	}

	// Enter: run the row's Herdr command. An nvim row has none, so its keys go to the clipboard.
	runRow(row, cx) {
		if (!row) return;
		if (row.command) {
			closeOverlay(props().overlay);
			run(row.command, row.args ?? {});
			return;
		}
		if (String(row.scope).startsWith("nvim:")) {
			this.copy(row.keys, cx);
			return;
		}
		notify({ title: "Nothing to run", body: `${row.keys} is a key table entry`, level: "info", timeout: 3000 });
	}

	// ctrl-e: open the file that writes the row, at its line, in a split on the right.
	editRow(row, cx) {
		if (!row) return;
		cx.spawn(async () => {
			try {
				const place = await this.fileFor(row);
				closeOverlay(props().overlay);
				run("terminal.open", { argv: ["nvim", `+${place.line}`, place.file], place: "right" });
			} catch (e) {
				notify({ title: "Could not open that key's file", body: String(e?.message ?? e), level: "error", timeout: 6000 });
			}
		});
	}

	// keys.json for a Herdr binding, the nvim file for an nvim row, and keymaps.desc.json for a
	// key table entry. A missing description entry is added before it is opened.
	async fileFor(row) {
		if (row.file && row.line) return { file: row.file, line: row.line };
		if (row.file) return { file: row.file, line: 1 };
		return this.descEntry(row);
	}

	// The description entry for a key table row, added when it is missing. The file is parsed and
	// written back whole: the old line insert left the comma before the last entry wrong, and a
	// key holding a quote or a backslash broke the parse on its own.
	async descEntry(row) {
		const path = descPath();
		const raw = await readTextFile(path).catch(() => null);
		const entry = descWith(raw ?? "", `${row.scope}:${row.keys}`);
		if (entry.invalid) {
			notify({
				title: "keymaps.desc.json does not parse",
				body: "Opened it at line 1 to fix.",
				level: "warning",
			});
			return { file: path, line: 1 };
		}
		if (entry.changed) await writeTextFile(path, entry.text, raw ?? null);
		return { file: path, line: entry.line };
	}

	// A mod can read the clipboard but not write it, so the text goes through a file.
	copy(text, cx) {
		cx.spawn(async () => {
			try {
				const dir = `${home()}/.local/state/herdr-keymaps`;
				const file = `${dir}/copied.txt`;
				await exec("mkdir", ["-p", dir]);
				const current = await readTextFile(file).catch(() => null);
				await writeTextFile(file, text, current ?? null);
				// exec rejects only when the program cannot start, so the exit code is the answer.
				const copied = await exec(`${home()}/dotfiles/scripts/herdr-copy`, [file]);
				if (copied?.code !== 0) {
					notify({
						title: "Could not copy",
						body: String(copied?.stderr ?? "").trim() || `herdr-copy exited ${copied?.code}`,
						level: "error",
						timeout: 5000,
					});
					return;
				}
				notify({ title: `Copied ${text}`, level: "success", timeout: 2500 });
				closeOverlay(props().overlay);
			} catch (e) {
				notify({ title: "Could not copy", body: String(e?.message ?? e), level: "error", timeout: 5000 });
			}
		});
	}

	render() {
		const t = theme();
		const rows = this.drafted;
		const selected = Math.max(0, Math.min(this.selection, Math.max(0, rows.length - 1)));
		const start = Math.max(0, Math.min(selected - Math.floor(VISIBLE / 2), Math.max(0, rows.length - VISIBLE)));
		const shown = rows.slice(start, start + VISIBLE);
		return v_flex().id("keymaps").size_full().p(12).gap(6).bg(t.popover).rounded(10)
			.border_1().border_color(t.border).text_color(t.foreground).text_size(13)
			.track_focus(this.handle)
			.on_key_down((e, cx) => { cx.stop_propagation(); this.onKey(e, cx); })
			.child(h_flex().gap(6).px(6).py(4).rounded(6).bg(t.input).border_1().border_color(t.border)
				.child(div().text_color(t.accent).child(">"))
				.child(div().flex_1().truncate().text_color(this.query ? t.foreground : t.dim).child(this.query || "type to filter · ctrl-e to edit the binding")))
			.child(v_flex().gap(1)
				.on_scroll_wheel((e, cx) => this.onWheel(e, cx))
				.children(shown.map((row, index) => {
				const at = start + index;
				const isSelected = at === selected;
				return h_flex().id(`keymaps-${at}`).gap(10).px(6).py(2).rounded(4)
					.when(isSelected, (el) => el.bg(t.selected))
					.on_click((_e, cx) => { this.selection = at; cx.notify(); })
					.child(div().w(170).truncate().font_semibold().text_color(isSelected ? t.accent : t.accent).child(row.keys))
					.child(div().flex_1().truncate().text_color(isSelected ? t.foreground : t.muted).child(row.desc ?? ""))
					.child(div().w(90).truncate().text_size(10).text_color(t.dim).child(row.scope ?? ""));
			})))
			.child(div().text_size(10).text_color(t.dim).truncate().child(preview(rows[selected] ?? null)))
			.child(h_flex().justify_between()
				.child(div().text_size(10).text_color(t.dim).truncate()
					.child("tab complete · ↑↓ move · enter run · ctrl-e edit · ctrl-r reload · esc close"))
				.child(div().text_size(10).text_color(t.dim).child(this.note)));
	}
}
