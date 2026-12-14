// Keymaps: one list of every key Herdr and nvim answer to, with fuzzy search, the way nvim's
// :Telescope keymaps plus which-key show them.
//
// This file is the pure half: the fuzzy score, the scope prefix, the chord prefix, the ranking,
// tab completion, the description order and the helper's own keys. No `herdr` or `gpui-*`
// imports, so Node tests it (scripts/keymaps-logic.test.mjs). sources.js reads the bindings and
// main.js draws them.

// A row: { scope, keys, desc, action, file, line, label?, command?, args?, actionName? }.
export const DEFAULT_CONFIG = {
	sources: ["herdr", "leader", "copy-mode", "clip", "nvim"],
	keys: {
		run: ["enter"],
		edit: ["ctrl-e"],
		reload: ["ctrl-r"],
		close: ["escape"],
		next: ["down", "ctrl-n"],
		previous: ["up", "ctrl-p"],
		nextMatch: ["tab"],
		previousMatch: ["shift-tab"],
	},
};

// The height of one row in the list, in px: the row's text line plus its vertical padding.
export const ROW_PX = 22;

// One wheel or trackpad event as whole rows. `carry` is the fraction of a row left from earlier
// events, so a slow trackpad scroll adds up instead of being dropped. `deltaLines` wins when the
// device reports lines; otherwise `deltaPx` is divided by the row height. GPUI's
// ScrollWheelEvent.delta is the scroll distance, positive y for a downward scroll, so a positive
// delta moves the selection to later rows.
export function wheelStep(carry, deltaLines, deltaPx, rowPx = ROW_PX) {
	const size = Number.isFinite(rowPx) && rowPx > 0 ? rowPx : ROW_PX;
	const base = Number.isFinite(carry) ? carry : 0;
	let lines = 0;
	if (Number.isFinite(deltaLines)) lines = deltaLines;
	else if (Number.isFinite(deltaPx)) lines = deltaPx / size;
	const total = base + lines;
	const rows = Math.trunc(total);
	return { rows, carry: total - rows };
}

// Scope names a query can name. "herdr" holds every keys.json section, so it is matched by kind.
export const PREFIXES = ["herdr", "leader", "copy", "clip", "nvim"];

const SEPARATORS = new Set(["-", " ", ".", ":", "/", "_"]);

// A match at the start of a word, or after a separator, is worth more than one inside a word.
const WORD_BONUS = 8;
const CONSECUTIVE_BONUS = 4;

// Splits "leader:cmd" into its scope prefix and the rest. No prefix: the whole query is the rest.
export function parseQuery(query) {
	const text = (query ?? "").trim();
	const match = /^(herdr|leader|copy|clip|nvim):(.*)$/i.exec(text);
	if (!match) return { group: null, rest: text };
	return { group: match[1].toLowerCase(), rest: match[2].trim() };
}

// Whether a row belongs to a scope prefix.
export function inGroup(row, group) {
	if (!group) return true;
	const scope = row.scope ?? "";
	if (group === "herdr") return scope === "global" || scope === "terminal" || scope.startsWith("layout:");
	if (group === "nvim") return scope.startsWith("nvim:");
	if (group === "copy") return scope === "copy-mode";
	return scope === group;
}

// A query that names a modifier is a chord: it matches the start of a key, not a fuzzy search.
export function isChord(rest) {
	return rest.includes("-") && /^(cmd|ctrl|alt|shift)/i.test(rest);
}

// The fzf-style score of one term against one field, or null when the term is not a subsequence.
export function scoreField(term, text) {
	const needle = (term ?? "").toLowerCase();
	const haystack = (text ?? "").toLowerCase();
	if (!needle) return 0;
	if (!haystack) return null;
	let score = 0;
	let matched = 0;
	let previous = -2;
	for (let i = 0; i < haystack.length && matched < needle.length; i++) {
		if (haystack[i] !== needle[matched]) continue;
		score += 1;
		if (i === 0 || SEPARATORS.has(haystack[i - 1])) score += WORD_BONUS;
		if (i === previous + 1) score += CONSECUTIVE_BONUS;
		previous = i;
		matched++;
	}
	return matched === needle.length ? score : null;
}

// The best score over the row's fields. Equal scores keep the earlier field, so a description
// beats an action and a key beats both.
const FIELD_ORDER = ["keys", "desc", "action", "scope"];

export function score(term, row) {
	let best = null;
	for (const field of FIELD_ORDER) {
		const value = field === "action" ? actionText(row) : row[field];
		const scored = scoreField(term, value);
		if (scored === null) continue;
		if (best === null || scored > best) best = scored;
	}
	return best;
}

// The action as one searchable string: "pane.split right" for {command, args}.
export function actionText(row) {
	if (typeof row.action === "string") return row.action;
	if (row.command) {
		const args = row.args && Object.keys(row.args).length ? ` ${Object.values(row.args).join(" ")}` : "";
		return `${row.command}${args}`;
	}
	return row.actionName ?? "";
}

// Every term must match, and the scores add up.
export function scoreRow(query, row) {
	const terms = (query ?? "").trim().split(/\s+/).filter(Boolean);
	if (!terms.length) return 0;
	let total = 0;
	for (const term of terms) {
		const scored = score(term, row);
		if (scored === null) return null;
		total += scored;
	}
	return total;
}

// The scope's place in the configured source order.
export function scopeIndex(scope, sources) {
	const list = Array.isArray(sources) && sources.length ? sources : DEFAULT_CONFIG.sources;
	const name = String(scope ?? "");
	let owner = "herdr";
	if (name.startsWith("nvim:")) owner = "nvim";
	else if (name === "copy-mode" || name === "clip" || name === "leader") owner = name;
	const index = list.indexOf(owner);
	return index < 0 ? list.length : index;
}

// The rows a query keeps, ranked: score first, then the configured source order, then the keys.
export function rank(rows, query, config = DEFAULT_CONFIG) {
	const { group, rest } = parseQuery(query);
	const sources = config?.sources ?? DEFAULT_CONFIG.sources;
	const scoped = rows.filter((row) => inGroup(row, group));
	if (isChord(rest)) {
		const needle = rest.toLowerCase();
		return scoped
			.filter((row) => String(row.keys ?? "").toLowerCase().startsWith(needle))
			.map((row) => ({ ...row, score: 0 }))
			.sort(byScopeThenKeys(sources));
	}
	const scored = [];
	for (const row of scoped) {
		const value = scoreRow(rest, row);
		if (value === null) continue;
		scored.push({ ...row, score: value });
	}
	return scored.sort((a, b) => b.score - a.score || byScopeThenKeys(sources)(a, b));
}

// The order every list falls back on: the configured source order, then the shorter key (the
// primary binding when two keys run the same command), then the keys.
function byScopeThenKeys(sources) {
	return (a, b) => scopeIndex(a.scope, sources) - scopeIndex(b.scope, sources)
		|| String(a.keys).length - String(b.keys).length
		|| String(a.keys).localeCompare(String(b.keys));
}

// The longest string every key starts with.
export function commonPrefix(strings) {
	if (!strings.length) return "";
	let prefix = strings[0];
	for (const text of strings.slice(1)) {
		let i = 0;
		while (i < prefix.length && i < text.length && prefix[i] === text[i]) i++;
		prefix = prefix.slice(0, i);
		if (!prefix) break;
	}
	return prefix;
}

// Tab: grow the query to the longest common prefix of the matches. When it cannot grow, or when
// the prefix does not start with what was typed, the caller moves to the next match instead.
export function complete(query, rows) {
	const { group, rest } = parseQuery(query);
	const prefix = commonPrefix(rows.map((row) => String(row.keys ?? "")));
	const grows = prefix.length > rest.length && prefix.toLowerCase().startsWith(rest.toLowerCase());
	if (!grows) return { query: query ?? "", advanced: false };
	const completed = group ? `${group}:${prefix}` : prefix;
	return { query: completed, advanced: true };
}

// The description, from the first place that has one: keymaps.desc.json, the mod's own label,
// the command's about, then the action itself.
export function describe(row, descs = {}, abouts = {}) {
	const fromFile = descs[`${row.scope}:${row.keys}`];
	if (typeof fromFile === "string" && fromFile.trim()) return fromFile;
	if (row.label) return row.label;
	if (row.desc) return row.desc;
	const about = abouts[row.command] ?? abouts[row.actionName] ?? abouts[row.action];
	if (about) return about;
	return actionText(row);
}

// Every row with its description filled in.
export function describeAll(rows, descs, abouts) {
	return rows.map((row) => ({ ...row, desc: describe(row, descs, abouts) }));
}

// The helper's own keys come from config.json, so the person can rebind them.
export function keyAction(key, keymap) {
	const map = keymap ?? DEFAULT_CONFIG.keys;
	for (const [action, keys] of Object.entries(map)) {
		if (Array.isArray(keys) && keys.includes(key)) return action;
	}
	return null;
}

// Whether the dialog steps out of the way: a leader prefix has started (its overlay is open), or
// a sticky leader mode is active (resize, space). Either one owns the next key presses.
export function shouldYield({ overlay, mode } = {}) {
	return Boolean(overlay) || Boolean(mode);
}

// The preview line: what the row runs, and where it is written.
export function preview(row) {
	if (!row) return "";
	const action = actionText(row);
	if (!row.file) return action;
	const place = row.line ? `${row.file}:${row.line}` : row.file;
	return `${action}  ${place}`;
}

// keys.json bindings, as `herdr`'s keys() reports them, as rows. A string action fills the
// command's first argument, the way the app does; firstArg names that argument.
export function herdrRows(bindings, firstArg = () => null) {
	return (bindings ?? []).map((binding) => {
		const action = binding.action;
		const row = { scope: binding.section, keys: binding.keys, action };
		const object = action && typeof action === "object" ? action : asBindingObject(action);
		if (object) {
			row.command = object.command ?? null;
			row.args = object.args ?? null;
			return row;
		}
		const text = String(action ?? "");
		if (text.startsWith("send:") || text === "terminal" || !text) return row;
		const [name, value] = splitAction(text);
		row.command = name;
		row.actionName = name;
		const argument = value === null ? null : firstArg(name);
		row.args = argument ? { [argument]: value } : null;
		return row;
	});
}

// keys() may hand an object binding back as its JSON text, so read that shape too.
function asBindingObject(action) {
	if (typeof action !== "string" || !action.startsWith("{")) return null;
	try {
		const parsed = JSON.parse(action);
		return parsed && typeof parsed === "object" ? parsed : null;
	} catch {
		return null;
	}
}

// "pane.split:right" is pane.split with "right"; "space.new:{work}" keeps the braces.
function splitAction(text) {
	const at = text.indexOf(":");
	if (at < 0) return [text, null];
	return [text.slice(0, at), text.slice(at + 1)];
}

// The line each binding sits on in keys.json, keyed "<section>:<keys>", so a key that appears
// in two sections still names the right line.
export function keyLines(text) {
	const lines = {};
	const sectionPattern = /^ {2}"([^"]+)": \{$/;
	const keyPattern = /^ {4}"([^"]+)":/;
	let section = null;
	text.split("\n").forEach((line, index) => {
		const start = sectionPattern.exec(line);
		if (start) {
			section = start[1];
			return;
		}
		const key = keyPattern.exec(line);
		if (!key || !section) return;
		const id = `${section}:${key[1]}`;
		if (lines[id] === undefined) lines[id] = index + 1;
	});
	return lines;
}

// keymaps.desc.json with an entry for `id`, as { text, line, changed }. The whole file is parsed
// and written back, so a missing final comma or a quote in a key cannot leave it unparseable.
export function descWith(text, id) {
	let descs = {};
	if (text && text.trim()) {
		try {
			const parsed = JSON.parse(text);
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) descs = parsed;
		} catch {
			return { text, line: 1, changed: false, invalid: true };
		}
	}
	const present = Object.prototype.hasOwnProperty.call(descs, id);
	if (!present) descs[id] = "";
	const next = present ? (text ?? "") : `${JSON.stringify(descs, null, 2)}\n`;
	const needle = `${JSON.stringify(id)}:`;
	const index = next.split("\n").findIndex((line) => line.trimStart().startsWith(needle));
	return { text: next, line: index < 0 ? 1 : index + 1, changed: !present };
}
