// The Agents section of the sidebar: one list of every terminal agent (Claude, Codex, Pi,
// others) with Herdr's status, grouping and click-to-focus. A Pi run keeps its own second
// line (model, elapsed time) and its window, and its review actions sit in Needs review.
// Opened by herdr.json as the agents list and by herdr-pi.json as its one list. A copy opened
// with props { role: "new" } is the dialog instead (new-dialog.js): it runs no sync or command loop.
// Key commands (keys.json): pi-fleet.new opens the dialog, pi-fleet.next focuses the next run,
// pi-fleet.monitor opens the Pi monitor beside the focused pane.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
	closeOverlay,
	agents,
	terminals,
	focused,
	panes,
	run,
	theme,
	openOverlay,
	shared,
	setShared,
	setAgentOrder,
	props,
	home,
	appHome,
	nextCommand,
	exec,
	hc,
	notify,
	readTextFile,
	writeTextFile,
} from "herdr";
import { piRows, planSync, nextAddress, windowSpec, duration, reviewRows, approveMessage, cleanupRows, removeMessage, canClose, mergeAgentRows, displayedOrder, subTree, pinnedFirst, byUrgency, pruneChanged, errorReport, reportDir, lastErrorPath, reportFileName, clearableRows, clearMessage } from "./logic.js";

// Opens a run's changes in the Changes panel: picks the run for it, then shows the panel.
function openRunChanges(run_) {
	setShared("pi-changes.run", run_);
	run("layout.select", { stack: "panel-body", child: "changes" });
	run("layout.show", { id: "panel" });
}
import { newDialog, newDialogState } from "./new-dialog.js";

// The agents mod's spinner and icon set, so this section reads like its neighbour.
const ICON = "mods/workspace-chrome";

const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };
const SORTS = [
	{ id: "priority", label: "Priority", icon: "clock" },
	{ id: "grouped", label: "Grouped by space", icon: "layers" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
// A sub-agent's status as its row shows it: an error counts as blocked, done reads as idle
// (the parent's done is the news, as in the built-in list).
const kidStatus = (k, listed) => {
	const s = listed.get(k.address) ?? k.status;
	if (s === "error") return "blocked";
	if (s === "done") return "idle";
	return s;
};

// The Remove button's label: busy while removing, "Remove?" while armed, else "Remove".
const removeLabel = (busy, armed) => {
	if (busy) return "Removing…";
	if (armed) return "Remove?";
	return "Remove";
};

// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
	if (!p?.icon) return null;
	return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}


// The stored state-change map. A missing store, or one that is not JSON, reads as empty.
function readChanged() {
	try {
		const parsed = JSON.parse(localStorage.getItem("changed") ?? "{}");
		return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
	} catch {
		return {};
	}
}

// The mod's config: { "remoteWindows": false }. Read rather than imported, because the loader
// compiles JSON as JavaScript. A missing or malformed file keeps the default: no remote windows.
async function readRemoteWindows() {
	try {
		const raw = await readTextFile(`${appHome()}/mods/pi-fleet/config.json`);
		if (!raw) return false;
		return JSON.parse(raw)?.remoteWindows === true;
	} catch {
		return false;
	}
}

// Pins the person set on a row whose terminal was offline, kept until it comes back.
function readPins() {
	try {
		const parsed = JSON.parse(localStorage.getItem("pins") ?? "[]");
		return Array.isArray(parsed) ? parsed : [];
	} catch {
		return [];
	}
}

// Copy an error report: write it to the reports folder and to last-error.md, put it on the
// clipboard through herdr-copy, and toast the path. A failed copy still leaves the file.
async function copyReport(report, action) {
	const dir = reportDir(home());
	await exec("mkdir", ["-p", dir]);
	let path = `${dir}/${reportFileName("pi-fleet", action)}`;
	for (let n = 2; (await readTextFile(path)) !== null; n++) path = `${dir}/${reportFileName("pi-fleet", action).replace(/\.md$/, `-${n}.md`)}`;
	await writeTextFile(path, report, null);
	const last = lastErrorPath(home());
	await writeTextFile(last, report, await readTextFile(last));
	const copied = await exec(`${home()}/dotfiles/scripts/herdr-copy`, [path], { timeout: 10000 }).then((r) => r.code === 0).catch(() => false);
	notify({ title: copied ? "Error report copied" : "Error report saved", body: copied ? path : `Copy failed. The report is at ${path}`, level: copied ? "info" : "warning", timeout: 8000 });
	return path;
}

// The report for a failed call: `raw` is what exec returned (or what threw), kept by the caller.
function failureReport(action, target, raw, fallback, hint) {
	return errorReport({ mod: "pi-fleet", action, target, argv: raw?.argv, cwd: raw?.cwd, code: raw?.code, stdout: raw?.stdout, stderr: raw?.stderr ?? fallback, hint });
}

export default class PiFleet extends View {
	init(_props, cx) {
		if (props()?.role === "new") {
			this.dialog = newDialogState(props());
			return;
		}
		// The sort menu is its own popup copy of this mod: it draws the menu and runs no loop.
		if (props()?.sortMenu) return;
		this.opened = [];
		this.windowCount = 0;
		this.remoteWindows = false;
		this.rows = [];
		this.agentList = [];
		this.changed = readChanged();
		this.pendingPins = readPins();
		this.migratingPins = new Set();
		this.folded = new Set();
		this.listed = new Map();
		this.hovered = null;
		this.reviews = [];
		this.cleanup = [];
		this.cleaning = false;
		this.removing = undefined;
		this.removeNote = undefined;
		this.sync(cx);
		cx.timer.every(2000, (cx) => this.sync(cx));
		// The config decides whether a remote run opens a window here. The first sync runs before
		// this read finishes, so it takes the safe default and the next tick uses the file.
		cx.spawn(async (cx) => {
			this.remoteWindows = await readRemoteWindows();
			cx.notify();
		});
		cx.timer.every(30000, (cx) => cx.notify());
		this.readReviews(cx);
		cx.timer.every(60000, (cx) => this.readReviews(cx));
		cx.spawn(async (cx) => {
			for (;;) {
				const c = await nextCommand();
				if (c === "new") this.toggleNew();
				if (c === "next") this.focusNext();
				if (c === "monitor") this.openMonitor();
				if (c === "clear") this.clearFinished(cx);
				cx.notify();
			}
		});
	}

	// Recompute the rows and open the window rows that are neither opened nor dismissed.
	sync(cx) {
		this.rows = piRows(terminals());
		const dismissed = shared("pi-fleet.dismissed") ?? [];
		const plan = planSync({ rows: this.rows, opened: this.opened, dismissed, remoteWindows: this.remoteWindows });
		for (const address of plan.open) {
			openOverlay(windowSpec(address, this.windowCount));
			this.windowCount += 1;
		}
		this.opened = plan.opened.concat(plan.open);
		if (plan.dismissed.length !== dismissed.length) setShared("pi-fleet.dismissed", plan.dismissed);
		this.agentList = agents();
		this.listed = new Map(this.agentList.map((a) => [a.address, a.status]));
		this.migratePins(terminals());
		this.stamp(this.agentList, Date.now());
		cx.notify();
	}

	// Stamp each agent whose status changed, so its row can show how long it has been in
	// that state. Done and idle count as one: looking at a finished agent is not new work.
	stamp(list, now) {
		let dirty = false;
		for (const a of list) {
			const s = a.status === "done" ? "idle" : a.status;
			if (this.changed[a.address]?.s === s) continue;
			this.changed[a.address] = { s, at: now };
			dirty = true;
		}
		// Drop addresses no longer listed, so the map does not grow forever.
		const pruned = pruneChanged(this.changed, list.map((a) => a.address));
		if (Object.keys(pruned).length !== Object.keys(this.changed).length) {
			this.changed = pruned;
			dirty = true;
		}
		if (dirty) localStorage.setItem("changed", JSON.stringify(this.changed));
	}

	// Pins (terminal.pin, the same label the built-in list reads): keep an offline pin until its
	// terminal returns, and keep each pending until core echoes the label, so a failed write
	// does not erase the old pin.
	migratePins(all) {
		const listed = new Map(all.filter((t) => t.state === "live").map((t) => [t.address, t]));
		const pending = this.pendingPins.filter((address) => {
			const terminal = listed.get(address);
			if (!terminal) return true;
			if (terminal.labels?.["herdr.pinned"]) return false;
			if (!this.migratingPins.has(address)) {
				this.migratingPins.add(address);
				run("terminal.pin", { terminal: address, pinned: true });
			}
			return true;
		});
		if (pending.length === this.pendingPins.length) return;
		this.pendingPins = pending;
		if (pending.length) localStorage.setItem("pins", JSON.stringify(pending));
		else localStorage.removeItem("pins");
	}

	// Pin or unpin a row. Storing the address keeps the pin across an offline spell.
	togglePin(address, pinned) {
		run("terminal.pin", { terminal: address, pinned });
		if (pinned) {
			if (!this.pendingPins.includes(address)) this.pendingPins = [...this.pendingPins, address];
		} else {
			this.pendingPins = this.pendingPins.filter((a) => a !== address);
		}
		if (this.pendingPins.length) localStorage.setItem("pins", JSON.stringify(this.pendingPins));
		else localStorage.removeItem("pins");
	}

	// A window row: take it out of the dismissed list and open its window; the person
	// clicks the window to type, since pane.focus cannot reach a window's terminal.
	// Any other row (a tab or split): focus its pane.
	focusRow(row) {
		if (row.isWindow) {
			const dismissed = shared("pi-fleet.dismissed") ?? [];
			if (dismissed.includes(row.address)) {
				setShared("pi-fleet.dismissed", dismissed.filter((a) => a !== row.address));
			}
			openOverlay(windowSpec(row.address, this.windowCount));
			this.windowCount += 1;
			return;
		}
		run("pane.focus", { terminal: row.address });
	}

	// Pi-fleet.next: the Pi run after the focused terminal; the Pi list is the Pi runs only.
	focusNext() {
		const address = nextAddress(this.rows, focused()?.terminal);
		const row = this.rows.find((r) => r.address === address);
		if (row) this.focusRow(row);
		else notify({ title: "No Pi runs", timeout: 3000 });
	}

	// A non-Pi agent row: focus its pane, as Herdr's own list does.
	focusAgent(a) {
		run("pane.focus", { pane: a.pane });
	}

	// Close the Pi monitor if it is open, else split one in beside the focused pane.
	openMonitor() {
		const open = panes().find((p) => p.mod === "pi-monitor");
		if (open) run("pane.close", { pane: open.pane });
		else run("pane.split", { direction: "right", mod: "pi-monitor" });
	}

	openNew() {
		setShared("pi-fleet.dialog", openOverlay({
			mod: "pi-fleet",
			kind: "dialog",
			width: 520,
			props: { role: "new", folder: focused()?.cwd ?? home() },
		}));
	}

	// Closes the new-run dialog when it is open, else opens it. A remembered id the app no longer
	// holds is closed quietly and the dialog opens in its place.
	toggleNew() {
		const id = shared("pi-fleet.dialog");
		setShared("pi-fleet.dialog", null);
		if (id) {
			try { closeOverlay(id); return; } catch { /* stale: the dialog is already gone */ }
		}
		this.openNew();
	}

	// One read at a time. A failed read keeps the last rows. The full list (not --offline)
	// is what finds squash-merged runs, so this read is slower.
	async readReviews(cx) {
		if (this.reviewBusy) return;
		this.reviewBusy = true;
		try {
			const argv = ["list", "--global", "--json"];
			const r = await exec(`${home()}/dotfiles/GenAI/scripts/agent-review`, argv, { timeout: 30000 });
			if (r.code === 0) {
				const entries = JSON.parse(r.stdout);
				this.reviews = reviewRows(entries);
				this.cleanup = cleanupRows(entries);
				this.readNote = undefined;
			} else {
				this.readNote = { text: (r.stderr || r.stdout || `agent-review exited ${r.code}`).trim(), raw: { argv: [`${home()}/dotfiles/GenAI/scripts/agent-review`, ...argv], cwd: null, code: r.code, stdout: r.stdout, stderr: r.stderr } };
			}
		} catch (e) {
			// Keep the last rows; the next read tries again. The failure is still reported.
			this.readNote = { text: String(e?.message ?? e), raw: { argv: [`${home()}/dotfiles/GenAI/scripts/agent-review`, "list", "--global", "--json"], cwd: null, code: 1, stdout: "", stderr: String(e?.message ?? e) } };
		} finally {
			this.reviewBusy = false;
			cx.notify();
		}
	}

	// The clear key: the first press counts the finished or failed Pi runs and arms for 4 seconds;
	// a second press inside that kills the rows computed at that moment, one at a time.
	clearFinished(cx) {
		const armed = this.armed?.key === "clear";
		const count = clearableRows(terminals()).length;
		if (!armed && count === 0) {
			notify({ title: clearMessage(0), timeout: 3000 });
			return;
		}
		if (!armed) notify({ title: `Clear ${count} finished Pi runs? Press again`, timeout: 4000 });
		this.arm(cx, "clear", () => {
			cx.spawn(async (cx) => {
				const rows = clearableRows(terminals());
				const failed = [];
				for (const row of rows) {
					try {
						await run("terminal.kill", { terminal: row.address });
					} catch (e) {
						failed.push(String(e?.message ?? e));
					}
				}
				notify({ title: clearMessage(rows.length, failed), timeout: 4000 });
				this.sync(cx);
			});
		}, 4000);
	}

	// Two clicks: the first arms the button for 3 seconds, a second click inside that acts.
	arm(cx, key, onConfirm, ms = 3000) {
		if (this.armed?.key === key) {
			this.armed = undefined;
			onConfirm();
			return;
		}
		const token = {};
		this.armed = { key, token };
		cx.notify();
		cx.timer.after(ms, (cx) => {
			if (this.armed?.token !== token) return;
			this.armed = undefined;
			cx.notify();
		});
	}

	// Remove one agent-review record with `skip`. One removal at a time; the row leaves the
	// list at once. The caller reads the list again when the run of removals ends.
	async removeOne(cx, row) {
		this.removing = row.runId;
		this.removeNote = undefined;
		cx.notify();
		let text = "Remove failed";
		let raw = null;
		try {
			const argv = [`${home()}/dotfiles/GenAI/scripts/agent-review`, "skip", row.runId];
			const r = await exec(argv[0], argv.slice(1), { cwd: row.cwd, timeout: 15000 });
			text = removeMessage(r.code, r.stdout);
			raw = { argv, cwd: row.cwd, code: r.code, stdout: r.stdout, stderr: r.stderr };
		} catch (e) {
			// A program that cannot start, or a timeout: not removed.
			raw = { argv: [`${home()}/dotfiles/GenAI/scripts/agent-review`, "skip", row.runId], cwd: row.cwd, code: 1, stdout: "", stderr: String(e?.message ?? e) };
		}
		this.removing = undefined;
		if (text === null) {
			this.cleanup = this.cleanup.filter((r) => r.runId !== row.runId);
			return null;
		}
		return { text, raw };
	}

	// Remove one row, then re-read the list once.
	async removeRow(cx, row) {
		if (this.removing) return;
		const failed = await this.removeOne(cx, row);
		if (failed) this.showRemoveNote(cx, { runId: row.runId, text: failed.text, raw: failed.raw, name: row.name });
		await this.readReviews(cx);
	}

	// Remove every row oldest first. A refusal does not stop the rest; the note says how many went.
	async removeAll(cx) {
		if (this.removing) return;
		const rows = [...this.cleanup];
		let removed = 0;
		const failures = [];
		for (const row of rows) {
			const failed = await this.removeOne(cx, row);
			if (failed === null) removed += 1;
			else failures.push({ row, ...failed });
			cx.notify();
		}
		if (failures.length) this.showRemoveNote(cx, { runId: "all", text: `Removed ${removed} of ${rows.length}. ${failures[0].text}`, failures });
		await this.readReviews(cx);
	}

	// The Copy for a failed removal: one report per failed row (a batch lists them all).
	async copyRemove(note) {
		const parts = (note.failures ?? [{ text: note.text, raw: note.raw, row: { name: note.name } }]).map((f) =>
			failureReport("remove", f.row?.name ?? note.runId, f.raw, f.text, "Check the run in agent-review, then remove it again."));
		await copyReport(parts.join("\n---\n\n"), "remove");
	}

	async copyRead() {
		const n = this.readNote;
		if (!n) return;
		await copyReport(failureReport("review read", "agent-review list", n.raw, n.text, "Run agent-review list --global by hand to see the error."), "review-read");
	}

	showRemoveNote(cx, note) {
		this.removeNote = note;
		cx.timer.after(10000, (cx) => {
			if (this.removeNote !== note) return;
			this.removeNote = undefined;
			cx.notify();
		});
	}

	// Close a settled Pi run: Ctrl+D quits an idle Pi with an empty input, so a half-typed
	// message survives. Closing never approves anything.
	closePi(row) {
		hc(["keys", row.address, "ctrl+d"]).catch(() => {});
	}

	// One approve at a time. The macOS dialog it raises stays the person's last step.
	async copyApprove(note) {
		await copyReport(failureReport("approve", note.name ?? note.runId, note.raw, note.text, "Check the run in agent-review, then approve it again."), "approve");
	}

	async approve(cx, row) {
		if (this.approving) return;
		this.approving = row.runId;
		this.approveNote = undefined;
		cx.notify();
		let text = "Approve failed";
		let raw = null;
		try {
			const argv = [`${home()}/dotfiles/GenAI/scripts/agent-review`, "approve", row.runId];
			const r = await exec(argv[0], argv.slice(1), { cwd: row.owner, timeout: 35000 });
			text = approveMessage(r.code, r.stdout);
			raw = { argv, cwd: row.owner, code: r.code, stdout: r.stdout, stderr: r.stderr };
		} catch (e) {
			// A program that cannot start, or a timeout: not approved.
			raw = { argv: [`${home()}/dotfiles/GenAI/scripts/agent-review`, "approve", row.runId], cwd: row.owner, code: 1, stdout: "", stderr: String(e?.message ?? e) };
		}
		this.approving = undefined;
		const note = text ? { runId: row.runId, text, raw, name: row.name } : undefined;
		this.approveNote = note;
		if (note) {
			cx.timer.after(10000, (cx) => {
				if (this.approveNote !== note) return;
				this.approveNote = undefined;
				cx.notify();
			});
		}
		await this.readReviews(cx);
	}

	// A failure line with a Copy control beside it.
	noteLine(t, id, text, onCopy) {
		return h_flex().gap(6).items_center()
			.child(div().flex_1().min_w(0).text_size(11).text_color(t.blocked).child(text))
			.child(this.textButton(t, id, "Copy", true, (_e, cx) => { onCopy().catch(() => {}); cx.notify(); }));
	}

	textButton(t, id, label, enabled, onClick) {
		return div()
			.id(id)
			.flex_none()
			.text_size(11)
			.text_color(enabled ? t.accent : t.dim)
			.when(enabled, (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click(onClick))
			.child(label);
	}

	reviewRow(t, row, now) {
		const started = Date.parse(row.startedAt);
		const waiting = this.approving === row.runId;
		const note = this.approveNote?.runId === row.runId ? this.approveNote.text : null;
		return v_flex()
			.px(8)
			.py(4)
			.gap(2)
			.child(
				h_flex()
					.gap(8)
					.items_center()
					.child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(row.name))
					.when(!Number.isNaN(started), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(now - started))))
					.child(this.textButton(t, `pi-diff-${row.runId}`, "Diff", true, () => openRunChanges({ runId: row.runId, cwd: row.owner, name: row.name })))
					.child(this.textButton(t, `pi-approve-${row.runId}`, waiting ? "Confirm in dialog…" : "Approve", !this.approving, (_e, cx) => cx.spawn((cx) => this.approve(cx, row)))),
			)
			.when(Boolean(note), (el) => el.child(this.noteLine(t, `pi-approve-copy-${row.runId}`, note, () => this.copyApprove(this.approveNote))));
	}

	cleanRow(t, row, now) {
		const started = Date.parse(row.startedAt);
		const busy = this.removing === row.runId;
		const note = this.removeNote?.runId === row.runId ? this.removeNote.text : null;
		return v_flex()
			.px(8)
			.py(4)
			.gap(2)
			.child(
				h_flex()
					.gap(8)
					.items_center()
					.child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(row.name))
					.child(div().flex_none().text_size(11).text_color(t.dim).child(row.kind === "orphan" ? "No worktree" : "Landed"))
					.when(!Number.isNaN(started), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(now - started))))
					.child(
						this.textButton(
							t,
							`pi-remove-${row.runId}`,
							removeLabel(busy, this.armed?.key === `row:${row.runId}`),
							!this.removing,
							(_e, cx) => this.arm(cx, `row:${row.runId}`, () => cx.spawn((cx) => this.removeRow(cx, row))),
						),
					),
			)
			.when(Boolean(note), (el) => el.child(this.noteLine(t, `pi-remove-copy-${row.runId}`, note, () => this.copyRemove(this.removeNote))));
	}

	// A status mark drawn like the agents mod: a spinner, a ring for idle, a dot for done.
	// `compact` blocked is a "!" chip; otherwise the built-in "Needs you" text chip.
	mark(t, st) {
		if (st === "working") return svg(`${ICON}/spinner.svg`).size(12).mx(1).flex_none().text_color(t.working).spin(900);
		if (st === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
		return div().size(7).mx(3).flex_none().rounded(4).bg(t[st] ?? t.dim);
	}

	// A status chip: the "!" mark where a header already says "Needs you" (compact), else the text.
	status(t, a, compact = false) {
		if (a.status === "working") return this.mark(t, "working");
		if (a.status === "blocked" && compact) return div().size(14).flex_none().rounded(4).bg(`${t.blocked}26`).text_size(10.5).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!");
		if (a.status === "blocked") return div().flex_none().px(6).h(18).rounded(5).bg(`${t.blocked}26`).text_size(10.5).font_semibold().text_color(t.blocked).flex().items_center().child("Needs you");
		if (a.status === "idle") return this.mark(t, "idle");
		return div().size(7).mx(3).flex_none().rounded(4).bg(a.status === "done" ? t.done : `${t.dim}00`);
	}

	// The fold chevron on a row with sub-agents; folded, it carries the count coloured by the most
	// urgent one. Click folds the row's children without focusing the row.
	fold(t, a, subs) {
		const top = subs.reduce((m, s) => {
			const st = kidStatus(s.t, this.listed);
			return (RANK[st] ?? 0) > (RANK[m] ?? 0) ? st : m;
		}, null);
		const open = !this.folded.has(a.address);
		return div()
			.id(`fold-${a.address}`)
			.h(18)
			.px(3)
			.gap(3)
			.flex()
			.items_center()
			.rounded(4)
			.text_size(11)
			.text_color(open ? t.dim : (t[top] ?? t.dim))
			.cursor_pointer()
			.hover((s) => s.bg(t.hover).text_color(t.foreground))
			.on_click((_e, cx) => {
				cx.stop_propagation();
				if (open) this.folded.add(a.address);
				else this.folded.delete(a.address);
				cx.notify();
			})
			.child(svg(`${ICON}/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
			.when(!open, (el) => el.child(String(subs.length)));
	}

	// A pin button, shown on hover; a pinned row shows the unpin mark.
	pinButton(t, a, pinned) {
		return div()
			.id(`pin-${a.address}`)
			.flex_none()
			.p(2)
			.rounded(4)
			.text_color(t.dim)
			.cursor_pointer()
			.hover((s) => s.bg(t.hover).text_color(t.foreground))
			.tooltip(pinned ? "Unpin" : "Pin to the top")
			.on_click((_e, cx) => {
				cx.stop_propagation();
				this.togglePin(a.address, !pinned);
				// The row moves away from under the pointer, and no hover-out comes.
				this.hovered = null;
				cx.notify();
			})
			.child(svg(`${ICON}/${pinned ? "pin-off" : "pin"}.svg`).size(13));
	}

	// The sort menu: a popup copy of this mod. Picking a sort writes the shared key the list reads.
	sortMenu(t) {
		const on = sortOf().id;
		return v_flex()
			.w_full()
			.p(5)
			.bg(t.popover)
			.text_size(12.8)
			.child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("Sort agents"))
			.children(SORTS.map((s) => h_flex()
				.id(`sort-${s.id}`)
				.h(31)
				.px(8)
				.gap(9)
				.rounded(7)
				.items_center()
				.text_color(t.foreground)
				.hover((el) => el.bg(t.hover))
				.on_click(() => {
					setShared("agents.sort", s.id);
					closeOverlay(props().overlay);
				})
				.child(svg(`${ICON}/${s.icon}.svg`).size(14).flex_none().text_color(t.muted))
				.child(div().flex_1().child(s.label))
				.when(s.id === on, (el) => el.child(svg(`${ICON}/check.svg`).size(14).flex_none().text_color(t.foreground)))));
	}

	// One sub-agent row under its parent: tree lines, icon, name, status. Click focuses it.
	subRow(t, s) {
		const k = s.t;
		const st = kidStatus(k, this.listed);
		const pic = icon(k.program, 14, t.foreground);
		return h_flex()
			.id(`sub-${k.address}`)
			.pl(39)
			.pr(8)
			.rounded(8)
			.h(26)
			.flex_none()
			.gap(0)
			.items_center()
			.text_size(12.5)
			.hover((el) => el.bg(t.hover))
			.on_click(() => (this.listed.has(k.address) ? run("pane.focus", { terminal: k.address }) : run("terminal.peek", { terminal: k.address })))
			.children(s.lines.map((l) => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
				.when(Boolean(l), (el) => el.border_l(1.5).border_color(t.input))
				.when(l === "└" || l === "├", (el) => el.border_b(1.5).rounded_bl(6))))
			.when(Boolean(pic), (el) => el.child(div().mr(8).child(pic)))
			.child(div().flex_1().truncate().text_color(t.muted).child(k.name || k.template || k.program?.name || k.address))
			.child(this.status(t, { status: st }, true));
	}

	// Two lines for a Pi run: name (and machine) on top, model and elapsed time dim beneath.
	// A settled run shows Close at the right, which takes two clicks. Clicking the row
	// focuses the run's window (or its pane, when it is not a window).
	piRow(t, row, now, agent, extra) {
		const st = row.status ?? agent?.status ?? "idle";
		const since = row.createdMs === undefined ? null : duration(now - row.createdMs);
		const detail = since ? `${row.model} · ${since}` : row.model;
		const armed = this.armed?.key === `close:${row.address}`;
		return h_flex()
			.id(`pi-${row.address}`)
			.px(8)
			.py(4)
			.gap(9)
			.items_center()
			.rounded(8)
			.cursor_pointer()
			.hover((s) => s.bg(t.hover))
			.on_hover((on, cx) => {
				if (on) this.hovered = row.address;
				else if (this.hovered === row.address) this.hovered = null;
				cx.notify();
			})
			.on_click(() => this.focusRow(row))
			.child(h_flex().w(14).flex_none().items_center().justify_center().child(this.mark(t, st)))
			.child(
				v_flex()
					.flex_1()
					.min_w(0)
					.child(
						h_flex()
							.gap(5)
							.items_center()
							.child(div().min_w(0).truncate().text_color(st === "idle" ? t.muted : t.foreground).child(row.name || row.address))
							.when(row.machine !== "local", (el) => el.child(div().flex_none().text_size(10).text_color(t.dim).child(row.machine))),
					)
					.child(div().truncate().text_size(11).text_color(t.dim).child(detail)),
			)
			.when(extra.fold, (el) => el.child(extra.fold))
			.when(this.hovered === row.address, (el) => el.child(extra.pin))
			.when(st === "blocked", (el) => el.child(this.status(t, { status: st }, extra.compact)))
			.when(canClose(row), (el) =>
				el.child(
					div()
						.id(`pi-close-${row.address}`)
						.flex_none()
						.text_size(11)
						.text_color(t.dim)
						.cursor_pointer()
						.hover((s) => s.text_color(t.foreground))
						.on_click((_e, cx) => {
							// Keep the click from also focusing the row.
							cx.stop_propagation();
							this.arm(cx, `close:${row.address}`, () => this.closePi(row));
						})
						.child(armed ? "Close?" : "Close"),
				),
			);
	}

	// One non-Pi agent: its icon, name, status. Click focuses its pane.
	agentRow(t, a, extra) {
		const pic = icon(a.program, 16, t.foreground);
		const idle = a.status === "idle" && !a.focused;
		const name = a.title || a.program?.name || a.address;
		return h_flex()
			.id(`ag-${a.address}`)
			.px(8)
			.h(30)
			.flex_none()
			.rounded(8)
			.items_center()
			.gap(9)
			.when(a.focused, (el) => el.bg(t.selected))
			.cursor_pointer()
			.hover((s) => s.bg(t.hover))
			.on_hover((on, cx) => {
				if (on) this.hovered = a.address;
				else if (this.hovered === a.address) this.hovered = null;
				cx.notify();
			})
			.on_click(() => this.focusAgent(a))
			.when(Boolean(pic), (el) => el.child(pic))
			.child(div().flex_1().min_w(0).truncate().text_color(idle ? t.muted : t.foreground).child(name))
			.when(extra.fold, (el) => el.child(extra.fold))
			.when(this.hovered === a.address, (el) => el.child(extra.pin))
			.child(this.status(t, a, extra.compact));
	}

	// A group's header: its label and count; click folds the group.
	groupHeader(t, g) {
		const open = !this.folded.has(g.id);
		return h_flex()
			.id(`grp-${g.id}`)
			.px(8)
			.pt(8)
			.h(30)
			.flex_none()
			.gap(6)
			.items_center()
			.text_size(11)
			.font_medium()
			.cursor_pointer()
			.hover((s) => s.text_color(t.foreground))
			.on_click((_e, cx) => {
				if (open) this.folded.add(g.id);
				else this.folded.delete(g.id);
				cx.notify();
			})
			.child(div().truncate().text_color(t[g.status] ?? t.dim).child(g.label))
			.child(div().text_color(t.dim).child(String(g.members.length)));
	}

	// Nothing at all when no run is waiting or ready to clear.
	reviewSection(t, now) {
		const out = [];
		if (this.readNote) out.push(v_flex().px(8).pt(12).pb(4).child(this.noteLine(t, "pi-read-copy", `Review list failed: ${this.readNote.text}`, () => this.copyRead())));
		if (this.reviews.length === 0 && this.cleanup.length === 0) return out;
		if (this.reviews.length > 0) {
			out.push(
				h_flex()
					.px(8)
					.pt(12)
					.pb(4)
					.gap(6)
					.child(div().text_size(11.5).font_medium().text_color(t.dim).child("Needs review"))
					.child(div().text_size(11.5).text_color(t.blocked).child(String(this.reviews.length))),
				...this.reviews.map((row) => this.reviewRow(t, row, now)),
			);
		}
		if (this.cleanup.length > 0) {
			const toggle = this.cleaning ? "Done" : `Clean up ${this.cleanup.length}`;
			out.push(
				h_flex()
					.px(8)
					.pt(12)
					.pb(4)
					.gap(6)
					.items_center()
					.child(div().flex_1().text_size(11.5).font_medium().text_color(t.dim).when(this.reviews.length === 0, (el) => el.child("Clean up")))
					.child(
						this.textButton(t, "pi-cleanup", toggle, true, (_e, cx) => {
							this.cleaning = !this.cleaning;
							this.armed = undefined;
							cx.notify();
						}),
					),
			);
			if (this.cleaning) {
				out.push(
					v_flex()
						.px(8)
						.pb(4)
						.gap(2)
						.child(
							this.textButton(
								t,
								"pi-remove-all",
								this.armed?.key === "all" ? `Remove all ${this.cleanup.length}?` : `Remove all ${this.cleanup.length}`,
								!this.removing,
								(_e, cx) => this.arm(cx, "all", () => cx.spawn((cx) => this.removeAll(cx))),
							),
						)
						.when(this.removeNote?.runId === "all", (el) => el.child(this.noteLine(t, "pi-remove-all-copy", this.removeNote.text, () => this.copyRemove(this.removeNote)))),
					...this.cleanup.map((row) => this.cleanRow(t, row, now)),
				);
			}
		}
		return out;
	}

	render() {
		const t = theme();
		if (props()?.role === "new") return newDialog(this, t);
		if (props()?.sortMenu) return this.sortMenu(t);
		const now = Date.now();
		const sort = sortOf();
		const byPriority = sort.id === "priority";
		const all = terminals();
		const entries = mergeAgentRows(this.agentList, this.rows);
		// Pinned agents: the pin label on the agent or the Pi terminal.
		const pinLabel = new Map(all.map((k) => [k.address, Boolean(k.labels?.["herdr.pinned"])]));
		const withPin = entries.map((e) => ({ ...e, pinned: Boolean(e.agent?.pinned) || pinLabel.get(e.address) === true }));
		// A sub-agent with a pane is also in agents(); where a tree shows it, it has no row of its
		// own, unless it is pinned. Only live children of a listed row nest.
		const nested = new Set(withPin.flatMap((e) => subTree(all, e.address).map((s) => s.t.address)));
		const top = withPin.filter((e) => e.pinned || !nested.has(e.address));
		// Priority: the most urgent first, then the most recent change first (the built-in rule).
		// An entry's rank: its agent's status, or working/idle for a Pi run with no status yet;
		// a parent takes its most urgent sub-agent's place.
		const rankOf = (e) => {
			const own = RANK[e.agent?.status ?? e.pi?.status ?? "idle"] ?? 1;
			return Math.max(own, ...subTree(all, e.address).map((s) => RANK[kidStatus(s.t, this.listed)] ?? 0));
		};
		const stampOf = (e) => this.stamped(e);
		const ordered = pinnedFirst(byPriority ? [...top].sort(byUrgency(rankOf, stampOf)) : top);
		setAgentOrder(displayedOrder(ordered));

		// Each top entry with its sub-agents, folded or open.
		const withKids = (e) => {
			const subs = subTree(all, e.address);
			const extra = {
				fold: subs.length > 0 ? this.fold(t, e.agent ?? { address: e.address }, subs) : null,
				pin: this.pinButton(t, { address: e.address }, e.pinned),
				compact: byPriority && !e.pinned,
			};
			const row = e.pi ? this.piRow(t, e.pi, now, e.agent, extra) : this.agentRow(t, e.agent, extra);
			if (this.folded.has(e.address)) return [row];
			return [row, ...subs.map((s) => this.subRow(t, s))];
		};

		// Groups: a Pinned group at the top, then priority sections or spaces in list order.
		const pinned = ordered.filter((e) => e.pinned);
		const rest = ordered.filter((e) => !e.pinned);
		const groups = pinned.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinned }] : [];
		for (const e of rest) {
			const r = rankOf(e) || RANK.idle;
			const id = byPriority ? `sec-${r}` : `sp-${e.agent?.space ?? "pi"}`;
			const label = byPriority ? SECTION[r] : e.agent?.space_name ?? "Pi runs";
			const status = byPriority ? SECTION_STATUS[r] : null;
			if (groups.at(-1)?.id === id) groups.at(-1).members.push(e);
			else groups.push({ id, label, status, members: [e] });
		}
		const body = ordered.length
			? groups.flatMap((g) => [this.groupHeader(t, g), ...(this.folded.has(g.id) ? [] : g.members.flatMap(withKids))])
			: [div().px(12).text_size(12).text_color(t.dim).child("No agents yet. Agents show up here when they report their status.")];

		const header = h_flex()
			.px(16)
			.h(41)
			.pt(14)
			.pb(5)
			.flex_none()
			.items_center()
			.justify_between()
			.child(div().text_size(11.5).font_medium().text_color(t.dim).child("Agents"))
			.child(
				h_flex()
					.gap(10)
					.items_center()
					.child(
						div()
							.id("ag-sort")
							.text_size(11)
							.text_color(t.dim)
							.cursor_pointer()
							.hover((s) => s.text_color(t.foreground))
							.on_click(() => openOverlay({ mod: "pi-fleet", kind: "popup", width: 200, height: 140, props: { sortMenu: true } }))
							.tooltip(`Sort agents: ${sort.label}`)
							.child(svg(`${ICON}/${sort.icon}.svg`).size(14)),
					)
					.child(
						div()
							.id("pi-monitor")
							.text_size(11)
							.text_color(t.dim)
							.cursor_pointer()
							.hover((s) => s.text_color(t.foreground))
							.tooltip("Pi monitor")
							.on_click(() => this.openMonitor())
							.child(svg(`${ICON}/monitor.svg`).size(14)),
					)
					.child(
						div()
							.id("pi-new")
							.text_size(11)
							.text_color(t.dim)
							.cursor_pointer()
							.hover((s) => s.text_color(t.foreground))
							.tooltip("New Pi run")
							.on_click(() => this.openNew())
							.child(svg(`${ICON}/plus.svg`).size(14)),
					),
			);
		return v_flex()
			.id("pi-fleet")
			.size_full()
			.min_h(0)
			.bg(t.chrome)
			.border_t(1)
			.border_color(t.border)
			.text_size(13)
			.child(header)
			.child(v_flex().id("pi-list").flex_1().min_h(0).px(8).overflow_y_scrollbar().mode("always").children([...body, ...this.reviewSection(t, now)]));
	}

	// When an agent's status last changed (ms), 0 when not seen yet. A Pi terminal and an agent
	// share an address, so either reads the same stamp.
	stamped(e) {
		const key = e.agent?.address ?? e.pi?.address ?? e.address;
		return this.changed[key]?.at ?? 0;
	}
}
