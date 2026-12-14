// Clipboard history: cmd-ctrl-y opens a picker over the copies Herdr kept. Opening it records
// what is on the clipboard now, so the list always starts with the latest copy.
//
// Pasting writes the chosen entry to a file and runs scripts/herdr-copy, because a mod can read
// the clipboard but not write it. That makes the entry the system clipboard, as tmux's
// paste-buffer from a chosen buffer does, and then pastes it into the terminal.
//
// The list and its caps live in ./history.js (pure, tested in Node).

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
	props, run, closeOverlay, notify, theme, home, exec, readTextFile, writeTextFile, shared, setShared, checking,
} from "herdr";
import { KEY_TABLE, LIMIT, add, deleteAt, filter as filterList, readList, rowText, stateDir, updateList } from "./history.js";

// Rows drawn at once. The window of rows follows the selection, so no scroll handle is needed.
const VISIBLE = 12;

export default class Clip extends View {
	init(_p, cx) {
		this.handle = cx.focus_handle();
		this.handle.focus();
		this.list = [];
		this.selection = 0;
		this.query = "";
		this.filtering = false;
		// The keymaps mod lists these keys; shared state is how one mod hands a table to another.
		setShared("keys.clip", KEY_TABLE);
		// A check has no clipboard to read and no history file to write.
		if (checking()) return;
		this.load(cx);
	}

	// The stored history, the clipboard now, and any texts copy-mode yanked since the last open.
	load(cx) {
		cx.spawn(async (cx) => {
			const io = this.io();
			let fresh = "";
			try {
				const pasted = await exec("pbpaste");
				fresh = pasted?.stdout ?? "";
			} catch (e) {
				console.error("clip: reading the clipboard:", e?.message ?? e);
			}
			const yanked = pendingTexts();
			const now = Date.now();
			const change = (list) => yanked.reduce((acc, text) => add(acc, text, now), add(list, fresh, now));
			try {
				this.list = await updateList(change, io);
				if (yanked.length) setShared("clip.pending", []);
			} catch (e) {
				console.error("clip: saving the history:", e?.message ?? e);
				const { list } = await readList(io);
				this.list = change(list);
			}
			cx.notify();
		});
	}

	io() {
		return {
			home: home(),
			read: (path) => readTextFile(path),
			write: (path, text, expected) => writeTextFile(path, text, expected),
			ensureDir: (dir) => exec("mkdir", ["-p", dir]),
		};
	}

	rows() {
		return this.filtering || this.query ? filterList(this.list, this.query) : this.list;
	}

	onKey(event, cx) {
		const key = event.key ?? "";
		const mods = event.modifiers ?? {};
		if (key === "escape") { this.escapeKey(cx); return; }
		if (this.filtering && !mods.control && !mods.platform && !mods.alt && this.typeKey(key, cx)) return;

		const rows = this.rows();
		if (key === "j" || key === "down") { this.move(1, rows.length, cx); return; }
		if (key === "k" || key === "up") { this.move(-1, rows.length, cx); return; }
		if (key === "enter") { this.paste(rows[this.selection], cx); return; }
		if (key === "d") { this.remove(rows[this.selection], cx); return; }
		if (key === "/") {
			this.filtering = !this.filtering;
			if (!this.filtering) this.query = "";
			this.selection = 0;
			cx.notify();
		}
	}

	// Escape drops the filter first, then closes the picker.
	escapeKey(cx) {
		if (this.query || this.filtering) {
			this.query = "";
			this.filtering = false;
			this.selection = 0;
			cx.notify();
			return;
		}
		closeOverlay(props().overlay);
	}

	// While filtering, a typed character goes into the query. Answers whether it did.
	typeKey(key, cx) {
		if (key === "backspace") {
			this.query = this.query.slice(0, -1);
		} else if (key === "space") {
			this.query += " ";
		} else if (key.length === 1) {
			this.query += key;
		} else return false;
		this.selection = 0;
		cx.notify();
		return true;
	}

	move(delta, count, cx) {
		if (!count) return;
		this.selection = Math.max(0, Math.min(this.selection + delta, count - 1));
		cx.notify();
	}

	remove(entry, cx) {
		if (!entry) return;
		const index = this.list.indexOf(entry);
		if (index < 0) return;
		this.list = deleteAt(this.list, index);
		this.selection = Math.max(0, Math.min(this.selection, this.rows().length - 1));
		cx.notify();
		cx.spawn(async () => {
			try {
				// The same delete against whatever is stored now: another copy may have written.
				await updateList((stored) => {
					const at = stored.findIndex((item) => item.text === entry.text);
					return at < 0 ? stored : deleteAt(stored, at);
				}, this.io());
			} catch (e) {
				console.error("clip: saving the history:", e?.message ?? e);
			}
		});
	}

	// The entry becomes the system clipboard, then the overlay closes and it is pasted.
	paste(entry, cx) {
		if (!entry) return;
		cx.spawn(async () => {
			const file = `${stateDir(home())}/paste.txt`;
			try {
				await exec("mkdir", ["-p", stateDir(home())]);
				const current = await readTextFile(file);
				await writeTextFile(file, entry.text, current ?? null);
				// exec rejects only when the program cannot start; a copy that exits nonzero wrote
				// nothing to the clipboard, so the paste would reuse whatever was there.
				const copied = await exec(`${home()}/dotfiles/scripts/herdr-copy`, [file]);
				if (copied?.code !== 0) {
					notify({
						title: "Clipboard history could not write the clipboard",
						body: String(copied?.stderr ?? "").trim() || `herdr-copy exited ${copied?.code}`,
						level: "error",
						timeout: 6000,
					});
					return;
				}
			} catch (e) {
				notify({ title: "Clipboard history could not write the clipboard", body: String(e?.message ?? e), level: "error", timeout: 6000 });
				return;
			}
			closeOverlay(props().overlay);
			run("terminal.paste");
		});
	}

	render() {
		const t = theme();
		const rows = this.rows();
		const count = rows.length;
		const selected = Math.max(0, Math.min(this.selection, Math.max(0, count - 1)));
		const start = Math.max(0, Math.min(selected - Math.floor(VISIBLE / 2), Math.max(0, count - VISIBLE)));
		const shown = rows.slice(start, start + VISIBLE);
		const title = this.filtering || this.query
			? `Clipboard history · ${count}/${this.list.length} · /${this.query}`
			: `Clipboard history · ${this.list.length} of ${LIMIT}`;
		return v_flex().id("clip").size_full().p(10).gap(6).bg(t.popover).rounded(10)
			.border_1().border_color(t.border).text_color(t.foreground).text_size(13)
			.track_focus(this.handle)
			.on_key_down((e, cx) => { cx.stop_propagation(); this.onKey(e, cx); })
			.child(div().text_size(11).font_semibold().text_color(this.filtering ? t.accent : t.dim).truncate().child(title))
			.child(v_flex().gap(1).children(shown.map((entry, index) => {
				const row = start + index;
				const isSelected = row === selected;
				return h_flex().id(`clip-${row}`).gap(8).px(6).py(2).rounded(4)
					.when(isSelected, (el) => el.bg(t.selected))
					.on_click(() => { this.selection = row; })
					.child(div().flex_1().truncate().text_color(isSelected ? t.foreground : t.muted).child(rowText(entry)))
					.child(div().text_size(10).text_color(t.dim).child(clock(entry.at)));
			})))
			.child(div().text_size(10).text_color(t.dim).truncate().child(KEY_TABLE.map((key) => key.keys).join(" · ")));
	}
}

// The texts copy-mode yanked since the last open. A mod cannot import another mod's module, so
// the yanks travel on shared state and are merged here, then cleared.
function pendingTexts() {
	const pending = shared("clip.pending");
	return Array.isArray(pending) ? pending.filter((text) => typeof text === "string") : [];
}

// A copy's time as HH:MM, in the machine's own zone.
function clock(at) {
	if (!Number.isFinite(at) || at <= 0) return "";
	const date = new Date(at);
	const hours = String(date.getHours()).padStart(2, "0");
	const minutes = String(date.getMinutes()).padStart(2, "0");
	return `${hours}:${minutes}`;
}

// The key table travels on to the keymaps mod through shared state, not an import: the loader
// refuses a module path outside a mod's own folder.
export { KEY_TABLE };
