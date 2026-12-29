// Pure logic for the gate guard extension, with no Pi import, so `bun test` can
// load it outside a Pi session.
//
// Every Pi session is a worker, so Pi never edits the files that check or guard its
// work. Best effort: a path assembled at run time is not caught, and a bash command
// that rewrites a guard file in place (sed -i) is not judged.

import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export interface CallLike {
	toolName: string;
	input: Record<string, unknown>;
}

const EDIT_TOOLS = new Set(["write", "edit"]);

// Files that hold the checks and the guards, in any checkout of dotfiles.
const GUARDS = [
	/\/\.claude\/settings(?:\.local)?\.json$/,
	/\/\.claude\/hooks\//,
	/\/dotfiles\/(?:.+\/)?scripts\/spec$/,
	/\/dotfiles\/(?:.+\/)?pi\/\.pi\/agent\/extensions\/(?:.+\/)?(?:secrets|gate)-guard[^/]*$/,
	/\/dotfiles\/(?:.+\/)?codex-guardrails-plugin\/hooks\//,
];

function candidates(raw: string, home: string, cwd: string): string[] {
	const expanded = raw === "~" || raw.startsWith("~/") ? join(home, raw.slice(1)) : raw;
	const out = [resolve(cwd, expanded)];
	try {
		out.push(realpathSync(out[0]));
	} catch {
		// Not there yet: the resolved form is all there is to judge.
	}
	return out;
}

/** True when a write or edit targets a guard file. */
export function protectedTarget(raw: string, home: string = homedir(), cwd: string = process.cwd()): boolean {
	return candidates(raw, home, cwd).some((p) => GUARDS.some((re) => re.test(p)));
}

/** True when the call must be refused. */
export function gateBlocked(call: CallLike, home: string = homedir(), cwd: string = process.cwd()): boolean {
	const { path } = call.input;
	return EDIT_TOOLS.has(call.toolName) && typeof path === "string" && protectedTarget(path, home, cwd);
}
