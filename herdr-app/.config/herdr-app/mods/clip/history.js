// The clipboard history: the file it lives in, the caps it keeps, and the list operations.
// Every file read and write comes in as a function, so Node can test this file with no `herdr`
// import (scripts/clip-history.test.mjs).
//
// Entry: { text, at } with `at` in ms since the epoch, newest first.

export const LIMIT = 50;
export const MAX_BYTES = 64 * 1024;

// Where the list lives: ~/.local/state/herdr-clip/history.json.
export function stateDir(home) {
	return `${home}/.local/state/herdr-clip`;
}

export function statePath(home) {
	return `${stateDir(home)}/history.json`;
}

// UTF-8 bytes of a string, so the 64 KiB cap means the same as it does for a file. QuickJS has
// no Buffer and the byte order is irrelevant here.
export function byteLength(text) {
	let bytes = 0;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code < 0x80) bytes += 1;
		else if (code < 0x800) bytes += 2;
		else if (code >= 0xd800 && code <= 0xdbff) {
			bytes += 4;
			i++;
		} else bytes += 3;
	}
	return bytes;
}

// How the picker shows one entry: one line, the first 80 characters, newlines as ⏎.
export function rowText(entry, width = 80) {
	const text = entry?.text ?? "";
	return text.slice(0, width).replace(/\r?\n/g, "⏎").replace(/\t/g, " ");
}

// Adds a copy to the top of the list. Equal text moves up rather than repeating; empty text and
// text over the size cap are ignored; the list keeps LIMIT entries.
export function add(list, text, now) {
	const entries = Array.isArray(list) ? list : [];
	if (typeof text !== "string" || !text.trim()) return entries;
	if (byteLength(text) > MAX_BYTES) return entries;
	const rest = entries.filter((entry) => entry && typeof entry.text === "string" && entry.text !== text);
	return [{ text, at: now }, ...rest].slice(0, LIMIT);
}

// Drops one entry by position.
export function deleteAt(list, index) {
	const entries = Array.isArray(list) ? list : [];
	if (!Number.isInteger(index) || index < 0 || index >= entries.length) return entries;
	return entries.filter((_, i) => i !== index);
}

// The entries under a substring filter, ignoring case. An empty query keeps everything.
export function filter(list, query) {
	const entries = Array.isArray(list) ? list : [];
	const needle = (query ?? "").toLowerCase();
	if (!needle) return entries;
	return entries.filter((entry) => String(entry?.text ?? "").toLowerCase().includes(needle));
}

// Reads history.json as entries. A missing, unreadable or malformed file is an empty list, and
// entries that break the rules are dropped.
export function parse(raw) {
	if (typeof raw !== "string" || !raw.trim()) return [];
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return [];
	}
	if (!Array.isArray(parsed)) return [];
	return parsed
		.filter((entry) => entry && typeof entry.text === "string" && entry.text.trim())
		.filter((entry) => byteLength(entry.text) <= MAX_BYTES)
		.map((entry) => ({ text: entry.text, at: Number.isFinite(entry.at) ? entry.at : 0 }))
		.slice(0, LIMIT);
}

export function serialize(list) {
	return `${JSON.stringify(Array.isArray(list) ? list : [], null, 0)}\n`;
}

// io: { home, read(path), write(path, text, expected), ensureDir(dir) }.
// Answers the entries and the file text they came from, which writeList needs as its snapshot.
export async function readList(io) {
	const path = statePath(io.home);
	const raw = await io.read(path).catch(() => null);
	return { list: parse(raw), raw: typeof raw === "string" ? raw : null };
}

export async function writeList(list, io, expected) {
	const path = statePath(io.home);
	await io.ensureDir(stateDir(io.home));
	await io.write(path, serialize(list), expected ?? null);
	return list;
}

// Applies `change` to the stored list and writes it with the snapshot it was read from, so the
// read cannot age between building the list and writing it. A rejected snapshot means another
// writer came first: read again, apply the change to what is now stored, and write once more.
export async function updateList(change, io) {
	let { list, raw } = await readList(io);
	const next = change(list);
	if (next === list) return list;
	try {
		return await writeList(next, io, raw);
	} catch {
		({ list, raw } = await readList(io));
		const retry = change(list);
		return retry === list ? list : writeList(retry, io, raw);
	}
}

// Records one copy, as copy-mode's yank and the picker's open both do.
export async function record(text, io) {
	const { list, raw } = await readList(io);
	const next = add(list, text, Date.now());
	if (next === list) return next;
	return writeList(next, io, raw);
}

// The key table, in the order the helper lists it. T5's keymaps mod reads this.
export const KEY_TABLE = [
	{ keys: "j k", desc: "Move the selection" },
	{ keys: "arrows", desc: "Move the selection" },
	{ keys: "enter", desc: "Paste the entry" },
	{ keys: "d", desc: "Delete the entry" },
	{ keys: "/", desc: "Filter by substring" },
	{ keys: "escape", desc: "Close the picker" },
];
