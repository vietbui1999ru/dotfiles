#!/usr/bin/env node
/**
 * pi-checks — run a finished Pi run's spec checks, save the result, steer failures back.
 *
 *   pi-checks <worktree> <session-id> [--no-steer]
 *
 * Called by `GenAI/scripts/pi-view` when a run settles or exits. It runs
 * `spec check --record` and, unless every AC is manual, `floor-guard`, then saves one
 * record per dispatch under `~/.local/state/pi-checks/<session-id>.json`. The
 * `/pi` Monitor and `GenAI/scripts/pi-outcome` read that record through the rules in
 * `GenAI/session-band-plugin/hooks/outcome.ts`. When the sandbox or a check tool cannot
 * run, the record's phase is `blocked` with the reason, and the next settle tries again.
 *
 * A failed check on a `--tui` run is typed back into that run's own pane, at most
 * three rounds per dispatch; a round only counts when it actually steered. After
 * that it notifies instead. It never approves, merges or pushes anything.
 *
 * Exit code is 0 for every run outcome, so a caller's own exit code is never
 * changed by the checks. Missing arguments are a usage error (2); an internal
 * error writes nothing, reports on stderr, and still exits 0.
 *
 * Tests override the binaries and paths: SPEC_BIN, PI_SANDBOX_BIN, FLOOR_GUARD_BIN,
 * HERDR_BIN_PATH, PI_CHECKS_STATE, PI_VIEW_RUN_DIR.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { diffHash } from "../session-band-plugin/hooks/outcome.ts";

export const MAX_ROUNDS = 3;

const scriptDir = dirname(fileURLToPath(import.meta.url));
const stateDir = () => process.env.PI_CHECKS_STATE || join(homedir(), ".local", "state", "pi-checks");
const runDir = () => process.env.PI_VIEW_RUN_DIR || join(tmpdir(), "pi-view");
const specBin = () => process.env.SPEC_BIN || join(scriptDir, "spec");
const sandboxBin = () => process.env.PI_SANDBOX_BIN || join(scriptDir, "pi-sandbox");
const floorGuardBin = () => process.env.FLOOR_GUARD_BIN || join(scriptDir, "floor-guard");
const herdrBin = () => process.env.HERDR_BIN_PATH || "herdr";
const hcBin = () => process.env.HC_BIN_PATH || "hc";
/** The `.pane` prefix that marks an hc terminal rather than a herdr pane. */
const HC_PREFIX = "hc:";

/**
 * For git calls that only read refs. Pi can rewrite the worktree's git config, so any git
 * call that reads files or diffs could start a program Pi chose: use `sandboxed` for those.
 */
const git = (cwd, args) => {
	const result = spawnSync("git", args, { cwd });
	if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${(result.stderr ?? "").toString().trim()}`);
	return result.stdout.toString().trim();
};

/** Run a command under Pi's own sandbox: Pi controls the worktree it reads. */
const sandboxed = (cwd, command) => spawnSync(sandboxBin(), command, {
	cwd,
	encoding: "utf8",
	// spawnSync's 1 MB default would make a large uncommitted diff skip the checks.
	maxBuffer: 256 * 1024 * 1024,
});

/** Why a sandboxed command could not run: its last stderr line, else its exit code. */
const refusal = (result) => (result.error?.message ?? (result.stderr ?? "").trim().split("\n").at(-1)) || `exit ${result.status ?? result.signal}`;

const readJson = (path) => {
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return undefined;
	}
};

const writeRecord = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

/** The `branch:` value in a SPEC.md frontmatter block; undefined when there is none. */
export const frontmatterBranch = (text) => {
	const lines = text.split("\n");
	if (lines[0]?.trim() !== "---") return undefined;
	for (const line of lines.slice(1)) {
		if (line.trim() === "---") return undefined;
		const at = line.indexOf(":");
		if (at > 0 && line.slice(0, at).trim() === "branch") {
			const value = line.slice(at + 1).trim();
			return value || undefined;
		}
	}
	return undefined;
};

/** Each AC's `verify:` line, keyed `AC-n`, for the steer message. */
export const verifyLines = (text) => {
	const found = {};
	let ac;
	let fence = false;
	for (const line of text.split("\n")) {
		if (line.trimStart().startsWith("```")) fence = !fence;
		if (fence) continue;
		const heading = /^-\s+AC-(\d+)\s*:/.exec(line);
		if (heading) {
			ac = `AC-${heading[1]}`;
			continue;
		}
		const verify = /^\s*verify:\s*(.+)$/.exec(line);
		if (verify && ac) found[ac] = verify[1].trim();
	}
	return found;
};

const failingRows = (acs) => Object.entries(acs ?? {})
	.filter(([, row]) => row?.result === "fail");

/** One line per failing AC with its output tail, then the floor-guard findings. */
export const steerMessage = (acs, verify, floorGuard) => {
	const lines = [];
	for (const [name, row] of failingRows(acs)) {
		lines.push(`${name} failed: ${verify[name] ?? "verify"}`);
		const tail = String(row?.tail ?? "").trim();
		if (tail) lines.push(...tail.split("\n"));
	}
	if (floorGuard && !floorGuard.passed && floorGuard.output) lines.push(...floorGuard.output.split("\n"));
	lines.push("Fix these, commit, and stop.");
	return lines.join("\n");
};

/**
 * The id of a pane herdr still knows; a closed pane (Pi quit) answers nothing.
 * An `hc:` address is an hc terminal: live only while hc reports its state as `live`.
 */
const livePane = (sessionId) => {
	const file = join(runDir(), `${sessionId}.pane`);
	if (!existsSync(file)) return undefined;
	const pane = readFileSync(file, "utf8").trim().split("\n")[0];
	if (!pane) return undefined;
	if (pane.startsWith(HC_PREFIX)) {
		const address = pane.slice(HC_PREFIX.length);
		const got = spawnSync(hcBin(), ["get", "--json", address], { encoding: "utf8" });
		if (got.status !== 0) return undefined;
		try {
			return JSON.parse(got.stdout)?.state === "live" ? pane : undefined;
		} catch {
			return undefined;
		}
	}
	const got = spawnSync(herdrBin(), ["pane", "get", pane], { encoding: "utf8" });
	return got.status === 0 ? pane : undefined;
};

/** The same two calls the mod's Continue makes for a `--tui` run; an hc terminal takes one `send`. */
const steer = (pane, message) => {
	if (pane.startsWith(HC_PREFIX)) {
		const sent = spawnSync(hcBin(), ["send", pane.slice(HC_PREFIX.length), message], { encoding: "utf8" });
		return sent.status === 0;
	}
	const sent = spawnSync(herdrBin(), ["pane", "send-text", pane, message], { encoding: "utf8" });
	if (sent.status !== 0) return false;
	const entered = spawnSync(herdrBin(), ["pane", "send-keys", pane, "Enter"], { encoding: "utf8" });
	return entered.status === 0;
};

const notifyFailed = () => {
	const task = process.env.PUEUE_TASK_ID;
	if (!task) return;
	spawnSync(herdrBin(), ["notification", "show", `pi#${task} checks failed, needs you`], { encoding: "utf8" });
};

/** A lock outlives a check only when its process is gone or it is ten minutes old. */
const LOCK_STALE_MS = 600_000;

const pidAlive = (pid) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		// EPERM means the process exists but belongs to another user.
		return error?.code === "EPERM";
	}
};

const staleLock = (lockPath) => {
	let age;
	try {
		age = Date.now() - statSync(lockPath).mtimeMs;
	} catch {
		return true;
	}
	if (age > LOCK_STALE_MS) return true;
	let pid;
	try {
		pid = Number(readFileSync(join(lockPath, "pid"), "utf8").trim());
	} catch {
		// No pid yet: a lock another check just made is respected.
		return false;
	}
	return Number.isInteger(pid) && pid > 0 ? !pidAlive(pid) : false;
};

/** Take the per-dispatch lock; false means another check holds it. */
const takeLock = (lockPath) => {
	try {
		mkdirSync(lockPath);
	} catch (error) {
		if (error.code !== "EEXIST") throw error;
		if (!staleLock(lockPath)) return false;
		// A killed run's leftover must not block this dispatch for ever.
		rmSync(lockPath, { recursive: true, force: true });
		try {
			mkdirSync(lockPath);
		} catch (race) {
			if (race.code === "EEXIST") return false;
			throw race;
		}
	}
	writeFileSync(join(lockPath, "pid"), `${process.pid}\n`);
	return true;
};

async function main(argv) {
	const [worktreeArg, sessionId, ...rest] = argv;
	if (!worktreeArg || !sessionId) {
		process.stderr.write("usage: pi-checks <worktree> <session-id> [--no-steer]\n");
		return 2;
	}
	const worktree = resolve(worktreeArg);
	const noSteer = rest.includes("--no-steer");
	const state = stateDir();
	const recordPath = join(state, `${sessionId}.json`);
	const lockPath = join(state, `${sessionId}.lock`);

	mkdirSync(state, { recursive: true });
	// A check is already running for this dispatch; the settle that finds it does nothing.
	if (!takeLock(lockPath)) return 0;

	try {
		const commit = git(worktree, ["rev-parse", "HEAD"]);
		const previous = readJson(recordPath);
		// The commit last really checked, so a blocked check does not use up the commit's steer.
		const checkedCommit = previous?.phase === "blocked" ? previous.checkedCommit : previous?.commit;
		const now = () => new Date().toISOString();
		const diff = sandboxed(worktree, ["git", "diff", "HEAD"]);
		const hash = diff.status === 0 ? diffHash(diff.stdout) : "";
		const writeBlocked = (result) => writeRecord(recordPath, {
			worktree, phase: "blocked", commit, diffHash: hash, specStatus: "none", reason: refusal(result),
			round: previous?.round ?? 0, steered: false, time: now(), ...(checkedCommit ? { checkedCommit } : {}),
		});
		if (diff.status !== 0) {
			writeBlocked(diff);
			return 0;
		}
		// A settle with no new commit and no new uncommitted change spends nothing.
		if (previous?.phase === "done" && previous.commit === commit && previous.diffHash === hash) return 0;

		writeRecord(recordPath, {
			worktree, phase: "checking", commit, diffHash: hash, time: now(),
			round: previous?.round ?? 0, steered: false,
		});

		try {
			const branch = git(worktree, ["branch", "--show-current"]);
			const specFile = join(worktree, "SPEC.md");
			const specText = existsSync(specFile) ? readFileSync(specFile, "utf8") : undefined;
			const forBranch = specText !== undefined && frontmatterBranch(specText) === branch;

			let specStatus = "none";
			let passed;
			let acs = {};
			let floorGuard;
			let spec;
			if (forBranch) {
				spec = "SPEC.md";
				const tmp = mkdtempSync(join(tmpdir(), "pi-checks-"));
				const saved = join(tmp, "check.json");
				try {
					// Pi can edit SPEC.md, so its verify commands run under Pi's own sandbox, never outside it.
					// Caches in HOME are read-only there, so they get an empty folder, removed with this check.
					// Set by env inside the sandbox: pi-sandbox is a zsh script, and a ~/.zshenv may set XDG_CACHE_HOME.
					const cache = join(tmp, "cache");
					mkdirSync(cache);
					const result = sandboxed(worktree, [
						"/usr/bin/env", `XDG_CACHE_HOME=${cache}`, `GOCACHE=${join(cache, "go-build")}`,
						specBin(), "check", "--record", saved, "SPEC.md",
					]);
					const exit = result.status;
					const check = readJson(saved);
					// spec exits 2 for a spec it rejects; anything else without a record means it never ran.
					if (!check && exit !== 2) {
						writeBlocked(result);
						return 0;
					}
					if (!check) {
						// spec could not run this spec (for example a lint failure), so pass/fail does not apply.
						process.stderr.write(`pi-checks: spec check exited ${exit ?? "?"} without a record\n`);
						specStatus = "none";
					} else {
						acs = check.acs ?? {};
						const rows = Object.values(acs);
						specStatus = rows.length > 0 && rows.every((row) => row?.result === "manual") ? "manual-only" : "approved";
					}
					if (specStatus === "approved") {
						const guard = sandboxed(worktree, [floorGuardBin()]);
						// floor-guard exits 0 or 2, or 1 with its findings on stdout; the rest is a refusal.
						if (guard.status !== 0 && guard.status !== 2 && !(guard.status === 1 && guard.stdout)) {
							writeBlocked(guard);
							return 0;
						}
						floorGuard = { passed: guard.status === 0, output: `${guard.stdout ?? ""}${guard.stderr ?? ""}`.trim() };
						passed = exit === 0 && floorGuard.passed;
					}
				} finally {
					try {
						rmSync(tmp, { recursive: true, force: true });
					} catch {
						// A cache a tool left read-only must not lose the result.
					}
				}
			}

			// A round is spent only on a new commit, and only when the steer reaches a live Pi.
			// A diff-only change records its result but must not spend a round or steer again.
			const previousRound = previous?.round ?? 0;
			const candidate = commit !== checkedCommit ? previousRound + 1 : previousRound;
			const advanced = candidate > previousRound;
			let round = previousRound;
			let steered = false;
			if (passed === false) {
				const pane = noSteer || !advanced ? undefined : livePane(sessionId);
				if (pane && candidate <= MAX_ROUNDS) {
					const verify = specText === undefined ? {} : verifyLines(specText);
					if (steer(pane, steerMessage(acs, verify, floorGuard))) {
						steered = true;
						round = candidate;
					}
				}
				if (advanced && !steered && candidate >= MAX_ROUNDS) notifyFailed();
			}

			writeRecord(recordPath, {
				worktree,
				phase: "done",
				commit,
				diffHash: hash,
				specStatus,
				...(passed !== undefined ? { passed } : {}),
				round,
				steered,
				...(spec ? { spec } : {}),
				branch,
				time: now(),
				acs,
				...(floorGuard ? { floorGuard } : {}),
			});
			return 0;
		} catch (error) {
			// A run that dies mid-check must not leave the row on `checking` for ever.
			if (previous?.phase === "done" || previous?.phase === "blocked") writeRecord(recordPath, previous);
			else rmSync(recordPath, { force: true });
			throw error;
		}
	} finally {
		rmSync(lockPath, { recursive: true, force: true });
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	try {
		process.exitCode = await main(process.argv.slice(2));
	} catch (error) {
		// Nothing is written for a failed run, so the Monitor never shows a made-up result.
		process.stderr.write(`pi-checks: ${error instanceof Error ? error.message : String(error)}\n`);
		process.exitCode = 0;
	}
}
