// Where the keymaps mod gets its rows: keys.json's bindings, the leader's map, the copy-mode
// and clip key tables, and nvim's dumped maps. The scoring, the ranking and the description
// order are in ./logic.js, which Node tests.
//
// The mod loader refuses a module path outside a mod's own folder, so a mod's key table cannot
// be imported here. Each mod publishes its table under shared state instead, from the one place
// the table is written, so the helper and the overlay cannot drift apart. A table that has not
// been published yet (that mod has not run since the app started) is simply absent.
//
// config.json names the sources that are on and their order. It is read rather than imported:
// the loader compiles JSON as JavaScript, so `import config from "./config.json"` fails.

import { keys as bindings, commands as appCommands, exec, home, appHome, readTextFile, shared } from "herdr";
import { DEFAULT_CONFIG, describeAll, herdrRows, keyLines } from "./logic.js";

const NVIM_MODES = ["n", "v", "x", "i", "t", "o"];

export function configPath() {
	return `${appHome()}/mods/keymaps/config.json`;
}

export function descPath() {
	return `${appHome()}/keymaps.desc.json`;
}

export function keysPath() {
	return `${appHome()}/keys.json`;
}

// The nvim maps the dump script writes.
export function nvimPath() {
	return `${home()}/.local/state/herdr-keymaps/nvim.json`;
}

// The dump itself, in the dotfiles that install it.
export function dumpScript() {
	return `${home()}/dotfiles/scripts/keymaps-dump-nvim`;
}

// The config, over the built-in defaults, so a partial or missing file still works.
export async function loadConfig() {
	const raw = await readTextFile(configPath()).catch(() => null);
	if (!raw) return DEFAULT_CONFIG;
	try {
		const parsed = JSON.parse(raw);
		return {
			sources: Array.isArray(parsed.sources) && parsed.sources.length ? parsed.sources : DEFAULT_CONFIG.sources,
			keys: { ...DEFAULT_CONFIG.keys, ...(parsed.keys ?? {}) },
		};
	} catch {
		return DEFAULT_CONFIG;
	}
}

// keymaps.desc.json: { "<scope>:<keys>": "description" }. The person edits it.
export async function loadDescs() {
	const raw = await readTextFile(descPath()).catch(() => null);
	if (!raw) return {};
	try {
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
	} catch {
		return {};
	}
}

// The app's own one-line descriptions, by command name, and each command's first argument name.
export function commandTable() {
	const abouts = {};
	const firstArgs = {};
	for (const command of appCommands() ?? []) {
		abouts[command.name] = String(command.about ?? "").split("\n")[0].trim();
		firstArgs[command.name] = command.args?.[0]?.name ?? null;
	}
	return { abouts, firstArgs };
}

// Every keys.json binding, with the file and the line it sits on.
export async function herdrSource(firstArgs) {
	const text = await readTextFile(keysPath()).catch(() => null);
	const lines = keyLines(text ?? "");
	const file = keysPath();
	return herdrRows(bindings() ?? [], (name) => firstArgs[name] ?? null).map((row) => ({
		...row,
		file,
		line: lines[`${row.scope}:${row.keys}`] ?? null,
	}));
}

// A key table another mod published, as rows of this mod's shape.
export function tableSource(scope, key) {
	const table = shared(key);
	if (!Array.isArray(table)) return [];
	return table
		.filter((entry) => entry && typeof entry.keys === "string")
		.map((entry) => ({
			scope,
			keys: entry.keys,
			desc: entry.desc ?? null,
			action: entry.desc ?? entry.command ?? "",
			command: entry.command ?? null,
			args: entry.args ?? null,
		}));
}

// The nvim maps from the dump's cache file. A missing cache is no rows.
export async function nvimSource() {
	const raw = await readTextFile(nvimPath()).catch(() => null);
	if (!raw) return [];
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return [];
	}
	if (!Array.isArray(parsed)) return [];
	return parsed
		.filter((map) => map && NVIM_MODES.includes(map.mode) && typeof map.lhs === "string")
		.map((map) => ({
			scope: `nvim:${map.mode}`,
			keys: map.lhs,
			desc: map.desc || null,
			action: map.rhs ?? "",
			file: map.file || null,
			line: map.line ?? null,
		}));
}

// The cache file's age in ms, or null when there is none.
export async function cacheAge() {
	const path = nvimPath();
	const seconds = await exec("stat", ["-f", "%m", path])
		.catch(() => exec("stat", ["-c", "%Y", path]))
		.catch(() => null);
	const stamp = Number(seconds?.stdout?.trim());
	if (!Number.isFinite(stamp) || stamp <= 0) return null;
	return Date.now() - stamp * 1000;
}

// Runs the dump. Errors are the caller's to show: nvim may be missing, or a plugin may fail.
export async function dumpNvim() {
	return exec(dumpScript(), [], { timeout: 120000 });
}

// Which configured sources had nothing to publish yet, for the overlay's note.
export function missingSources(config = DEFAULT_CONFIG) {
	return (config.sources ?? DEFAULT_CONFIG.sources).filter((source) => {
		if (source === "copy-mode") return tableSource("copy-mode", "keys.copy-mode").length === 0;
		if (source === "clip") return tableSource("clip", "keys.clip").length === 0;
		if (source === "leader") return tableSource("leader", "keys.leader").length === 0;
		return false;
	});
}

// Every row the configured sources give, with descriptions filled in.
export async function loadRows(config = DEFAULT_CONFIG) {
	const { abouts, firstArgs } = commandTable();
	const descs = await loadDescs();
	const rows = [];
	for (const source of config.sources ?? DEFAULT_CONFIG.sources) {
		if (source === "herdr") rows.push(...(await herdrSource(firstArgs)));
		else if (source === "leader") rows.push(...tableSource("leader", "keys.leader"));
		else if (source === "copy-mode") rows.push(...tableSource("copy-mode", "keys.copy-mode"));
		else if (source === "clip") rows.push(...tableSource("clip", "keys.clip"));
		else if (source === "nvim") rows.push(...(await nvimSource()));
	}
	return { rows: describeAll(rows, descs, abouts), descs, abouts };
}
