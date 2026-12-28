# Agent Review — Work Order

Status: ready, 2026-09-16. Human-in-the-loop review of Pi's changes, once per run, in Neovim.
Depends on nothing blocking; integrates with `agent-flow.md` (pill state, slice 4 guard).

## Decisions (from design interview)

1. **Toggle:** each work-order phase declares `Review: on|off` at planning time. A one-key
   override flips it for the next run. **The mode is set only by a human** (or, later, the
   agent-flow bridge acting on a phase you approved) — never by the agent under review.
2. **Timing:** one review per Pi run, covering everything that run changed.
3. **Surface:** Neovim, using tools already installed — `diffview.nvim` for the diff,
   `gitsigns.nvim` for hunk navigation and reset, real buffers for editing.
4. **Feedback:** decisions plus optional per-line notes go into a record file; Pi is told the
   file's path in a single message. No pasted text.
5. **Scope:** Pi only. Claude Code keeps its built-in edit approval.

## Relationship to existing review tools

- **DiffViewer `pi-diff-review`** has real measured use (249 decisions) but reviews per edit,
  in its own tmux pane, and cannot open Neovim. This work order builds its replacement **as a
  trial**, not a deletion: while `agent-review` is in trial, `pi-diff-review` must be disabled
  by default without uninstalling (if no persistent disable exists, remove its package entry —
  reversible with `pi install ~/repos/DiffViewer/pi-extension` — and note that in the trial
  manifest). **Two review gates must never be active at once**; every edit would be reviewed
  twice. At trial expiry, `scripts/trial-usage.sh` decides which one stays.
- **`pi-review-gate.ts`** and `lib/nvim-rpc.ts` remain slated for deletion (consolidation
  Phase 5). Nothing here reuses them.
- DiffViewer's herdr pane-spawn bug does not need fixing for this work, since its pane is not
  used. Do not fix it as part of this order.

## What a "run" is

A run starts at a human-sourced `input` event (`event.source !== "extension"`) and ends at the
`agent_settled` that follows **after `post-run-verifier` has finished**, including its repair
cycles. Verifier repair turns are extension-sourced inputs and belong to the same run. If
review snapshotted before verification settles, you would review a diff the verifier then
changes. Ensure `agent-review`'s `agent_settled` handler runs after the verifier's (check how
Pi orders handlers across extensions; if order is not guaranteed, have `agent-review` wait for
the verifier's completion signal or re-check that no verifier cycle is pending).

## Components

### Review history

- First review (of `edbcff8`): "Review findings this revision fixes" below.
- Re-review (of the rebuild, `93b18c8`): `agent-review-rereview-2026-09-17.md`. **Read it before
  implementing**; its N1–N8 findings are the known defects the contract tests target.

### Scope and contract for v1 — 2026-09-17

Two implementation rounds failed review the same way: "done" was reported, the tests did not
exercise the extension, and the Verification list was never run. v1 therefore changes two things:

**1. Scope is cut to the core gate.** Deferred to v2, and not to be built now:
- the override shortcut (`agent-review mode on|off` between runs covers toggling);
- the 7-day ref prune on `session_start`;
- multi-session guarantees beyond the claim-by-rename already specified.

Everything else in components 2 and 3 is v1.

**2. Tests come first, written by the planner, not the implementer.**
`pi/.pi/agent/extensions-available/agent-review/agent-review.integration.test.ts` drives the real
extension through a fake Pi against temporary git repos. **Pi implements until it passes, and must
not edit that file.** If a test looks wrong, stop and report it. The test is the contract: a change
that passes by weakening it does not count. Run it with
`node --test agent-review.integration.test.ts` from that directory, and show the full output.

**3. Develop outside the loaded extensions directory.** Pi loads every top-level `*.ts`/`*.js` in
`~/.pi/agent/extensions/` as an extension (`loader.js:528`), and the `pi` stow package links those
files individually. So any restow would put `agent-review.ts` live next to `pi-diff-review` (two
gates at once, against this spec), and would also load `agent-review.test.ts` as an extension that
runs its tests on every Pi start. Therefore:
- Move the extension to `pi/.pi/agent/extensions-available/agent-review/index.ts`, and all its
  tests into that directory. `extensions-available/` is not loaded by Pi.
- Delete `pi/.pi/agent/extensions/agent-review.ts` and `agent-review.test.ts` from the loaded
  directory.
- Enabling it is a deliberate step during verification: `git mv` the directory to
  `pi/.pi/agent/extensions/agent-review/` and restow, in the same step that disables
  `pi-diff-review`. Pi loads only a subdirectory's `index.ts`, so the tests inside it are never
  loaded as extensions. Disabling it again is the reverse move plus restow.
- **Until then, do not run `scripts/restow.sh` or `stow -R pi`** while `agent-review.ts` sits in the
  loaded directory.

### Input-cancellation check — 2026-09-17

Verified from Pi’s extension API: an `input` handler returning
`{ action: "handled" }` skips agent processing. Extension commands dispatch
before `input`, so `/review skip <run-id>` remains an explicit escape while a
review is pending. Component 2 implements that blocking behavior.

Build as three separate commits, in this order.

### 1. Mode CLI — `scripts/agent-review`

- `agent-review mode on|off` writes `.pi/agent-review/mode.json`:
  `{"mode": "on"|"off", "setBy": "<human|bridge>", "at": <iso>}`. Write atomically (tmp + rename).
- `agent-review status` prints mode, pending runs, last decision.
- **No mode file means `on`.** Fail closed: forgetting to declare a phase costs one extra
  review, never a skipped one.
- Add `.pi/agent-review/` to the repo `.gitignore` template that `scripts/agent-workflow attach`
  manages.
- `agent-review approve <runId>` approves one pending run whose working tree is unchanged since
  the run ended. A `pi -p` run has already exited, so nothing else would consume a decision.
  It prints exactly one JSON line on stdout and nothing on stderr; exit 0 on success, 2 on a
  refusal. Success is `{"ok": true, "runId": "<id>"}`; a refusal is
  `{"ok": false, "reason": "<reason>", "message": "<text>"}`.
  - Reasons: `invalid-id`, `no-pending`, `processing`, `invalid-pending`, `snapshot-failed`,
    `tampered`, `already-decided`, `tree-changed`, `not-confirmed`, `error`.
  - It recomputes the working-tree snapshot the same way Pi does and refuses unless it equals the
    record's `endTree`. It never overwrites an existing decision (a Neovim decision with notes or
    a skip must survive).
  - Since 2026-10-20, a quiet Neovim decision (every file `accepted`, no notes, empty patch, not
    skipped, `endTree == finalTree ==` the record's `endTree`) that no Pi consumed — the usual
    case for a `pi -p` run — is finished here: after the same dialog it removes the pending record
    and refs and leaves the decision file as written. Any other existing decision still refuses
    with `already-decided`, because Pi has to read it.
  - Before writing anything it shows a macOS confirmation dialog (`osascript`, default button
    Cancel, gives up after 25 s). There is no environment variable or flag that skips it; an
    agent cannot click it. Claude's settings also deny running `agent-review approve`.
    The dialog names the run, its worktree and branch, and the programs that asked for it
    ("Asked by: Herdr < launchd"), so an unexpected dialog is recognisable. An "Approve" that
    arrives in under 1 s is refused with the reason `too-fast`: it is a click or keystroke
    that was already on its way when the dialog took the focus. It has its own reason because
    the UIs show `not-confirmed` as a plain "Cancelled", without the message.
  - The decision it writes records who approved: `decidedAt` (UTC), `caller` (program names
    of the calling processes, nearest first, never their arguments), `cwd`, and
    `dialogSeconds` (how long the dialog was open; `null` on Linux). Pi ignores these fields.
    On Linux there is no dialog, so the gate is off: approval goes through without asking, and
    only the written rules and the settings deny stop an agent. `scripts/spec approve` has no
    dialog on any platform. The root session runs it after the critic accepts a spec.
  - On approval it consumes the run itself: claim `pending/<id>.json` as `.processing`, re-check
    the tree, write `decisions/<id>.json` (all files `accepted`, never `skipped`, so no follow-up
    message), remove the claim, delete the `refs/agent-review/<id>/*` refs. Any failure puts the
    pending record back.
  - Since 2026-10-19 it works from any worktree: it finds the worktree whose
    `.pi/agent-review/pending/` holds the run (the **owner**) and does all of the above there.

#### Cross-worktree commands — 2026-10-19

Reviews are still stored per worktree, so a Pi run dispatched into `.claude/worktrees/x` keeps
its review in that worktree. The CLI is the single place that looks across worktrees; Neovim
asks it. Plan and spec: `docs/workflows/agent-review-cross-worktree-plan.md`.

- `agent-review list [--all] [--json]` lists pending reviews in this checkout, or with `--all`
  in every worktree of the repo plus **orphans** (`refs/agent-review/<id>/*` with no pending
  record anywhere, for example after a worktree was removed). `--json` prints one array; each
  entry has `runId`, `owner`, `branch`, `name`, `startedAt`, `landed`, `orphan`, `processing`
  and `error`. Sorted oldest first, orphans last.
- **landed** means the last-fetched `origin/<default>` already contains the run: its
  `base..end` diff reverse-applies cleanly, checked in a throwaway index with no network.
  Binary patches and any git error count as not landed. A landed review is safe to skip.
- `agent-review approve <id>` from any worktree acts in the owner (see above).
- `agent-review skip <id>` dismisses one review without approving it, from any worktree, in
  one step. It claims the pending record before writing a `skipped` decision, so a live Pi
  watcher in the owner finds nothing pending and sends no follow-up turn. It refuses while
  `<id>.processing` exists. For an orphan it deletes the refs. Same one-line JSON output and
  exit codes as `approve`.
- `:AgentReview` asks `agent-review list --all --json`. One review that has not landed opens
  directly, with the tab directory switched to its owner; otherwise a picker lists every
  review, oldest first, tagged `[landed]`, `[processing]` or `[orphan: agent-review skip <id>]`.
  Orphans and processing reviews cannot be opened. If the CLI fails, it warns and reviews
  the current checkout only.

#### Cross-repo listing — 2026-10-20

The Neovim start-screen dashboard needs reviews from every repo, not only this one.

- **Registry:** `${XDG_STATE_HOME:-$HOME/.local/state}/agent-review/repos`, one absolute
  main-worktree path per line. Pi's extension adds the repo whenever it writes a pending record
  (normal or snapshot-failed), and a failure to write the registry never stops the pending
  record. Readers ignore blank lines, duplicates and paths that are missing or no longer git
  repositories. Nothing prunes it.
- `agent-review register` adds the current repo (its main worktree, also when run in a linked
  worktree) by hand. Use it once in each repo that had reviews before the registry existed.
- `agent-review list --global [--json]` scans every registered repo plus the current one (when
  run inside a repo) exactly as `list --all` does. **JSON contract:** one array on stdout, exit
  0 even when empty; each entry is a `list --all` entry plus `repo`, the repo's main-worktree
  path; ordered non-orphans first, then by `startedAt`, oldest first. Text output prefixes each
  `list --all` line with the repo's directory name. It only reads; act on a review with
  `approve <id>` or `skip <id>` from inside that repo.
- Tests never touch the real registry: `bunfig.toml` preloads `test-state.ts`, which points
  `XDG_STATE_HOME` at a temporary directory for every test file.

### 2. Pi extension — `pi/.pi/agent/extensions/agent-review.ts`

**Revision 2026-09-17.** The first implementation (`edbcff8`) failed review; see "Review findings
this revision fixes" below. Two of those failures came from contradictions in the earlier version
of this spec, which are corrected here.

**Shared rules for both components:**
- **Repo root.** Resolve once with `git rev-parse --show-toplevel` from the starting directory.
  Every path (`.pi/agent-review/…`) is relative to that root, in Pi, the CLI and Neovim alike.
- **Snapshot** = full working tree including untracked non-ignored files, **excluding all of
  `.pi/`**, without touching the real index or working tree:
  `GIT_INDEX_FILE=<tmp> git add -A -- .`, then
  `git rm -r --cached --quiet --ignore-unmatch -- .pi`, then `git write-tree` (the **tree**), then
  `git commit-tree <tree> -m <label>` (the **commit**, only so refs keep the object alive).

  Two rules here were learned the hard way, so do not simplify either:

  **Exclude by removing from the scratch index, never with an `:(exclude)` pathspec.** git fails
  the whole `git add` when an exclude pathspec names an ignored path that exists on disk, and this
  spec tells every repo to gitignore exactly those paths. The snapshot then throws, fails closed,
  and blocks every run. `--ignore-unmatch` keeps the removal quiet when nothing there is indexed.

  **Exclude all of `.pi/`, not just `.pi/agent-review/`.** The exclusion is mandatory even where
  the path is gitignored, because review state changes between snapshots and would otherwise
  change the tree. It must also cover the rest of `.pi/`: Pi writes session bookkeeping
  (`.pi/status/<id>.json`) there during every run, so a narrower exclusion produces a review of
  that file for runs where the agent changed nothing — and resolving one sends a follow-up, which
  is a new run, which writes it again.
- **Compare trees, never commits.** `commit-tree` output includes a timestamp, so two snapshots of
  identical content have different commit hashes. Every equality check below uses tree hashes.
- **Validate identifiers before use** in any path, git argument, Neovim command, or prompt text:
  `runId` must be a UUID and equal the file's basename; hashes must match `^[0-9a-f]{40}$`.
- **Record shapes** (use `file`, not `path`, everywhere):
  - pending: `{runId, base, baseTree, end, endTree, files: [{file}], startedAt, endedAt,
    modeMtimeMs, tamper?: true, error?: string}`
  - decision: `{runId, endTree, finalTree, files: [{file, status: "accepted"|"changed"}],
    notes: [{file, line, note}], patch, skipped?: true}`

**Run start** (mode `on`, and either a human-sourced `input` **or** agent-review's own review
follow-up message):
- Pi delivers agent-review's follow-up with `source: "extension"`. Mark that message (e.g. an
  in-memory token set just before `sendUserMessage`) so it starts a reviewed run. Otherwise the
  agent's response to your review, the edits it makes after reading your decision, would never be
  reviewed. Other extension-sourced inputs (verifier repairs) still belong to the current run.
- Snapshot → store `refs/agent-review/<run-id>/base`; keep `baseTree`. Record the mode file's mtime.
- **If the start snapshot fails, fail closed:** do not let the input proceed. Return
  `{ action: "handled" }`, show the error, and write a pending record with `error` so the block is
  visible and skippable. A run that cannot be snapshotted must not run unreviewed.

**Run end** — the run ends only after `post-run-verifier` has finished, including any repair
cycle it dispatches:
- `post-run-verifier` emits its settled signal only when that settle dispatched **no** repair
  follow-up, and resets the flag on every `agent_start`. A settle that dispatches a repair is not
  the end of the run.
- If `post-run-verifier` is not loaded, or sends no settled signal within 30 s of `agent_settled`,
  agent-review finishes anyway. A missing verifier must not leave the run open. **Cancel that
  timer on every `agent_start` and every extension-sourced input during the active run**, and
  re-arm it only at the next `agent_settled`. A repair turn that takes longer than 30 s must never
  be snapshotted mid-repair.
- The 30 s default can be overridden with `AGENT_REVIEW_FALLBACK_MS` (a positive integer). Read it
  **each time the timer is armed**, not once at module load, so tests can shorten it after
  importing the extension. Ignore missing or invalid values.
- Snapshot → `refs/agent-review/<run-id>/end`; keep `endTree`.
- If `endTree === baseTree`: the run changed nothing. Delete both refs, no review.
- Otherwise write the pending record atomically. **Clear the active run only after that write
  succeeds.**
- **Fail closed on errors.** If a snapshot, ref update, or write fails, write a pending record
  with `error` set (it blocks like any pending review and can be skipped). Never drop the run
  silently: a lost review means an unreviewed run.
- **A failing UI must never lose a review.** Pi replaces the extension context on a new session,
  fork, switch, or print-mode run, after which a captured `ctx`'s `ui.notify`/`ui.setStatus` throw.
  Treat status and notification as best-effort: a UI error must not prevent writing the pending
  record, validating a decision, or sending the follow-up. Review state lives on disk, and
  `session_start` restores the status indicator from it.
- **Tamper check:** if the mode file's mtime changed during the run, set `tamper: true`, force mode
  back to `on`, and keep the review. Take the mtime reading **before** writing any queued human
  mode change (see Override shortcut).
- Performance: seed the temp index by copying the real index before `git add -A`, so a snapshot
  doesn't rehash the whole repo. Locate it with `git rev-parse --git-path index`, since `.git` is
  a file inside worktrees.

**While a review is pending:**
- Pi's `input` handler returning `{ action: "handled" }` skips agent processing (verified
  2026-09-17). Block **all** inputs, human- and extension-sourced alike, while any pending record
  exists. `/review …` commands dispatch before `input` and stay available.
- `/review skip <run-id>` writes a decision with `skipped: true`, the current `endTree` and a
  fresh `finalTree`, which then flows through normal validation. Since 2026-11-05 it sends no
  follow-up message, the same as `agent-review skip`: the skip has no files, notes or patch, and
  a follow-up made Pi treat the empty review as its new task and stop the plan it was running.
- **Review names (2026-10-11).** Each pending record also carries a `name`: the last segment of
  the branch it was written on (`feat/session-band-pi-handoff` becomes `session-band-pi-handoff`),
  lowercased, with `-2`, `-3` appended when another pending review already holds that name, and
  `review` on a detached HEAD. `/review skip` accepts the name, the full run id, or a run-id
  prefix of at least four characters; an ambiguous reference lists the matches and skips
  nothing. `/review skip <Tab>` completes names. The run id stays the canonical key: file names,
  decisions, git refs, `:AgentReview` and `agent-review approve` still use it, and the refusal
  messages show both. Records written before names existed have no `name` and are matched by id.
- **Exception for `error` records:** `/review skip <run-id>` on a pending record with `error` set
  removes it directly, without snapshot validation. The error may be a snapshot that keeps
  failing, and requiring one to clear it would lock input permanently. `/review` is a slash
  command rather than a file the agent can forge, but see Known limits: an agent inside herdr can
  still type it. Show the error text when skipping, and suggest `agent-review mode off` if
  snapshots keep failing.
- Show `review pending — :AgentReview in nvim` in Pi, and restore that status on `session_start`
  from any pending records already on disk.

**Decision arrives** (watch `.pi/agent-review/decisions/`):
- **Pi owns the pending record.** Neovim never deletes it.
- Ignore `*.tmp` names. Keep an in-flight set per `runId`, and claim a decision by renaming its
  pending record to `<run-id>.processing` before validating, so duplicate filesystem events or a
  second Pi session cannot process it twice.
- Validate: identifiers as above, `decision.endTree === pending.endTree`, and
  `decision.finalTree ===` the tree of a fresh snapshot. **On any failure:** rename `.processing`
  back to pending, warn, and stop. The review stays pending.
- On success: delete the `.processing` record and both refs.
  - Decision has an empty `patch`, no notes and no changed files (a skip always qualifies): send nothing, so no new agent
    turn starts.
  - Otherwise send **exactly one** `pi.sendUserMessage(..., { deliverAs: "followUp" })` with fixed
    text. Only the validated `runId` and the fixed decision path may be interpolated:
    `Review of run <id> is complete. Decisions, notes and the reviewer's patch:
    .pi/agent-review/decisions/<id>.json. Re-read the listed files before further changes. Do not
    reintroduce rejected changes.`
- On `session_start`, prune `refs/agent-review/*` whose run has no pending record and is older
  than 7 days.

**Non-interactive Pi** (`pi -p`, no TUI) with mode `on`: never auto-accept. Leave the pending
record, print why, and exit non-zero. If a review is already pending when `pi -p` starts, print that
input is blocked by review `<id>` and exit non-zero. Never silently swallow the input.

Implemented 2026-09-21, and verified against a real `pi -p` run. Two details are load-bearing:

- **Report through `process.exitCode` and stderr, never `ui.notify`.** Print mode's notifications
  reach nobody a script can read, and Pi honours `process.exitCode` on exit. Writing to stderr is
  gated on print mode: doing it under the TUI would corrupt the display.
- **Capture the mode while the `ctx` is live, not at the point of failure.** By the time a run
  finishes, the ctx may have been replaced, and Pi's stale-ctx guard throws on *any* property
  access, `mode` included. Reading `ctx.mode` inside `finish` threw inside the snapshot's `try`,
  turned a good review into an error record, then threw again from the `catch` and killed Pi.

**Override shortcut:** `pi.registerShortcut` toggles mode for the next run with
`setBy: "human"`. Outside a run it writes the mode file immediately. During a run it queues the
change in memory and writes it only after run-end has read the tamper mtime and written the pending
record, so a human toggle never trips the tamper check. Change mode with the `agent-review` CLI only
between runs; a CLI write during a run is indistinguishable from the agent doing it.

**Tests** must include an integration test against a temporary git repo, not only pure predicates:
snapshot tree equality across two snapshots of unchanged content, a no-change run, a decision round
trip, a forged `endTree` rejected, a skip, duplicate watcher events yielding one follow-up, and a
repair cycle producing one review. Pure predicate tests passed while the first implementation
could never work end to end.

### 3. Neovim module — `nvim/.config/nvim/lua/custom/agent_review.lua`

Follows the shared rules in component 2: repo root, snapshot with the `.pi/agent-review`
exclusion, tree comparison, identifier validation, and record shapes.

- `:AgentReview` — open the oldest pending run for the repo root (skip `.processing` and records
  whose identifiers fail validation). Use the Lua APIs, never string-built commands:
  `require("diffview").open({ base })` or the equivalent argv form, and
  `require("gitsigns").change_base(base, true)`, so gitsigns navigates and resets hunks against
  the run's base.
  Open diffview **scoped to the run's files** (`open({ base, "--", paths })`). Unscoped it shows
  every difference between the base and the working tree, so the panel lists files the run never
  touched; a reviewer working one of those is rejecting somebody else's changes, and the decision
  will not reflect it. Observed live.
  - **Accept** a hunk: leave it.
  - **Reject a file**: `:AgentReviewReject [path]` — restores the base version, or deletes the file
    when the base has none. It defaults to the file under the cursor, works from the panel and from
    either diff pane, and refuses paths outside the run. Prefer it: it depends on the base tree
    alone, not on gitsigns' attachment.

    It also refuses a file whose content changed after the run ended, because restoring the base
    version would discard those edits — and edits made after the run are usually the reviewer's own
    work, not the agent's. `:AgentReviewReject!` overrides. The check compares object ids
    (`git hash-object` against `<endTree>:<path>`) rather than using `git diff`, which ignores
    untracked files and would report a newly created file as unchanged.
  - **Reject** a hunk: gitsigns `reset_hunk` (restores base content in the working tree). This
    works only in the **working-tree window** of the diff, and only for a file that already
    existed at the run's base. `reset_hunk` returns silently on any buffer gitsigns is not
    attached to (`gitsigns/actions.lua`: `if not bcache then return end`), which includes the file
    panel, the base side of the diff, and — since `attach_to_untracked` defaults to false — every
    untracked file. A rejection that lands on one of those does nothing and says nothing.
  - **Reject a file the run created**: delete it. A new file has no base version, so there is no
    hunk to reset; the base tree has no such path, so the final snapshot records the deletion as
    the rejection. `:AgentReview` warns which files these are when it opens.
  - **Edit** a hunk: edit the buffer normally.
- `:AgentReviewNote` — prompt for a note on the cursor line, appended as `{file, line, note}`.
  `file` is the repo-relative path of the real file. Inside diffview panes, resolve the underlying
  path, never store a `diffview://` buffer name.
- `:AgentReviewDone` — take a snapshot with the shared method and keep its **tree** as
  `finalTree`. Compute `git diff <endTree> <finalTree> -- <the run's files>` as the reviewer's
  patch: it encodes every rejection and edit relative to what the agent produced, and is empty if
  everything was accepted. The pathspec matters — the working tree is shared, and without it any
  unrelated edit made elsewhere since the run ended is handed to the agent as the reviewer's work.
  An empty patch warns, because it is also what a rejection that silently failed to land looks
  like.
  Write `.pi/agent-review/decisions/<run-id>.json` atomically (tmp name ending in `.tmp`, then
  rename) in the decision shape. Close diffview and restore gitsigns with its `reset_base`. **Do
  not delete the pending record** — Pi removes it after validating. Wrap the whole command in
  `pcall` and report failures instead of erroring half-way.
- `:AgentReviewDebug` — report what the review depends on: the current buffer, whether gitsigns is
  attached to it and how many hunks it sees, the file under the panel cursor versus the one open in
  the diff, the open review, and which of its files must be rejected by deletion. It reports
  through `vim.notify`, so the output survives in `:messages` and in noice's log; a bare `print()`
  in the cmdline can be wiped by a redraw before it is read.
- `:AgentReviewStatus` — compact one-line status for scripts and statuslines: the open review's
  short id and the number of notes taken, or `no review open`.
- `:AgentReviewClearNotes` — remove all notes collected so far. Useful when iterating on a review
  without closing it.
- `:AgentReviewLayout` — cycle the diff layout: side by side, stacked (base above working copy),
  unified (one pane on the working file, with gitsigns drawing deleted lines and changed words
  inline against the run's base). Every layout keeps the working file as a real buffer, so
  `:AgentReviewReject`, `:Gitsigns reset_hunk` and notes work in all three. A review opens side by
  side, and `:AgentReviewDone` turns the inline overlay off.
- `:AgentReviewVerbose` — toggle `M.verbose`, which emits `vim.notify` DEBUG messages for
  `:AgentReview`, `:AgentReviewNote`, `:AgentReviewReject`, and `:AgentReviewDone`.
- Keymaps: `<leader>ar` review, `<leader>an` note, **`<leader>aD`** done, **`<leader>aR`** reject,
  `<leader>al` cycle layout.
  `<leader>ad` is taken by Evidence's DAP snapshot (`lua/custom/plugins/evidence.lua:425`). Add all
  four to the which-key group in `init.lua` with accurate labels.

## Review findings this revision fixes (2026-09-17)

From the review of `edbcff8` and the staged Neovim module. Items marked **spec error** were caused
by the earlier text of this document.

1. Commit hashes were compared instead of trees, so no run was ever "unchanged" and every decision,
   including `/review skip`, failed validation. **Spec error in part:** the spec stored commits but
   asked for tree comparisons without saying so everywhere.
2. `.pi/agent-review/` was inside the snapshots, so writing review state changed the tree between
   `finalTree` and Pi's check. **Spec error:** the exclusion was only added to a gitignore template.
3. Neovim deleted the pending record, which Pi's watcher needs, and which a failed validation must
   keep. **Spec error:** the spec said both "remove the pending file" and "keep the review pending".
4. The run could stay open forever if the verifier never signalled, silently skipping review for
   the rest of the session, and a git error dropped the review. Now: timeout fallback, fail closed.
5. The verifier signalled settled even when it had just dispatched a repair, so repair edits
   appeared as reviewer edits.
6. Pi used its working directory while the CLI and Neovim used the repo root.
7. `<leader>ad` collided with Evidence.
8. Duplicate filesystem events could send duplicate follow-ups.
9. Identifiers from agent-writable files were used unvalidated in paths, Neovim commands, and the
   prompt.
10. Missing: shortcut, ref pruning, no-change ref cleanup, status restore on `session_start`,
    non-zero exit in print mode, blocking of extension-sourced input while pending.

## Integration with agent-flow.md

- **Pill:** add a `review` state for the `build` role, e.g. `build ⧗ review 3 files`, derived
  from `.pi/agent-review/pending/` via file-system events in the bridge daemon (fswatch/kqueue),
  not polling. Show `⚠ review mode changed` when a pending record carries the tamper flag.
- **Escalation (slice 3):** a pending review counts like `blocked` — escalate once if untouched
  for N minutes.
- **Slice 4 guard:** a pending review makes Pi not-idle for the bridge regardless of its herdr
  status. The bridge must not prompt Pi, or chain Pi's `NEXT:` to Claude, until the review is
  decided. Review-driven fix runs are human-initiated and do not count toward the 3 round-trip
  cap. When the bridge dispatches an approved phase, it sets review mode from that phase's
  `Review:` declaration with `setBy: "bridge"`.
- **Work orders:** every phase heading gains a `Review: on|off` line. Undeclared means `on`.

## Trial

Add to `~/.claude/trial/manifest.json` (consolidation Phase 7): name `agent-review`, competitor
`pi-diff-review`, expiry 30 days after the first decided review. Usage = count of files in
`.pi/agent-review/decisions/`, compared with `pi-diff-review`'s `decisions.jsonl` count over the
same window.

## tree-changed

`agent-review approve` refuses with `tree-changed` when the working tree no longer matches the
tree Pi's run ended with (`endTree`). The usual cause is a review fix made before approving,
committed or not: the check hashes the working tree, so a commit does not hide the change. An
agent that sees this refusal stops and reports it; these steps are the person's.

1. Save any uncommitted fix (commit it, or copy it aside). List what differs from the run's end:
   `git diff --name-status refs/agent-review/<id>/end` and `git status --short`.
2. Put the run's files back: `git checkout refs/agent-review/<id>/end -- <files>`, and remove
   any file you added that the run's end does not have. The `end` ref is the commit Pi
   snapshotted, so its tree is `endTree`.
3. Approve: `agent-review approve <id>`.
4. Reapply the fixes: `git checkout HEAD -- <files>` if they were committed, or restore the
   saved copy.

Or drop the review instead: `agent-review skip <id>`.

## Gate events

Every `agent-review approve` and `agent-review skip` appends one JSON line to
`${XDG_STATE_HOME:-~/.local/state}/herdr-mods/gate-events.jsonl`, whichever UI ran it
(pi-fleet, session-band, `:AgentReview`, a shell):

```json
{"ts": 1762790400000, "gate": "agent-review", "action": "approve", "outcome": "ok", "target": "<run name or short id>", "message": null, "caller": ["Herdr", "launchd"]}
```

`caller` is the same chain of calling program names as in the decision record, so a refused
or cancelled attempt can be traced to its UI too. `scripts/spec` events do not carry it.

`action` is `approve` or `skip`. `outcome` is `ok`, `cancelled` (the person declined the
dialog: `not-confirmed`) or `refused` (any other refusal; `message` holds the refusal text,
next step included). A Herdr mod turns new lines into toasts. The write is best-effort: when
it fails, the command's JSON reply, stdout, stderr and exit code are unchanged. The file is
append-only and not rotated.

`scripts/spec approve` and `scripts/spec reject` (run by the root session, or by the session-band
spec Approve and Deny buttons) write the same line with `gate: "spec"`, `action: "approve"` or `"deny"`, outcome
`ok` or `refused`, and `target` as `<folder>/SPEC.md`. Other `spec` commands write nothing.

## Known limits (document, don't solve)

- **Review is post-hoc.** Tests and the verifier execute the agent's unreviewed code during the
  run. Review controls what stays, not what runs.
- **Shared working tree.** Changes made by you or another session during a Pi run appear in that
  run's diff.
- **No sandbox.** The agent can technically write any file, including `.pi/agent-review/`. The
  tamper check and decision validation catch the obvious forgeries; they are not a security
  boundary.
- **The agent can type into its own pane.** Inside herdr, Pi can run
  `herdr agent prompt <own pane> "/review skip <id>"` and clear its own review. `agent-flow.md`
  forbids agents from calling `herdr agent prompt`, but that is a rule, not enforcement. The gate
  keeps honest-but-sloppy agents in check; it does not stop a deliberately adversarial one.

## Verification

- A run that changes nothing produces no pending review.
- A run with mode off produces no pending review; with no mode file, it does.
- Reject one hunk, edit one, accept one, add a note → the decision patch contains exactly the
  rejection and edit; Pi receives exactly one follow-up message referencing the file.
- Accept everything with no notes → no follow-up message, no new agent turn.
- A verifier repair cycle inside a run → a single pending review covering the final state.
- Changing the mode file from inside a Pi run → tamper flag set, mode forced on.
- A decision file whose `end` or `final` doesn't match → ignored, review stays pending.
- `pi -p` with mode on → no auto-accept, pending record left behind, non-zero exit.
- With `agent-review` enabled, `pi-diff-review` does not also open a review.
- `/review skip <id>` clears a pending review, and the next input runs.
- Pi started from a subdirectory → mode, pending, and decisions all land under the repo root, and
  `:AgentReview` finds them.
- Verifier extension not loaded → the run still ends and produces a pending review.
- A pending record whose `runId` is not a UUID, or doesn't match its filename → ignored by Pi and
  Neovim, never used in a path.
- A git failure during the end snapshot → pending record with `error`, input blocked.

### Coverage — 2026-09-18

Most of the list above is now checked automatically, which leaves a short manual list.

Run both suites from the repo root:

```sh
cd pi/.pi/agent/extensions/agent-review && bun test   # 25 tests: the extension and the CLI
nvim --clean --headless -l scripts/agent-review-nvim-test.lua   # 20 checks: the Neovim module
```

Automated: no-change runs, mode off and mode on via the real CLI, forged and malformed decisions,
one follow-up per decision, accept-everything sending nothing, `/review skip`, repair turns longer
than the fallback, a missing verifier signal, a failing start snapshot, two sessions on one repo,
decisions written while Pi was closed, a stale extension context, subdirectory root resolution, and
— on the Neovim side — the arguments handed to diffview and gitsigns, the decision record's shape
and statuses, the untrimmed patch, repo-relative note paths from diffview buffers, and rejection of
pending records whose id is not a UUID or does not match their filename.

Still manual, because nothing but a human at a real terminal can judge it:

1. The diff renders correctly in diffview against the run's base, and `:Gitsigns reset_hunk` reverts
   the hunk under the cursor rather than a neighbouring one. Use a **tracked** file that the run
   modified: on an untracked or newly created file gitsigns never attaches, and the reject gesture
   is a silent no-op (see the Reject notes above). `:AgentReviewDebug` reports the attach state.
2. A full round trip inside a live Pi session: reject one hunk, edit one, accept one, add a note,
   `:AgentReviewDone`, and confirm Pi receives exactly one follow-up naming the right file.
3. Pi started from a subdirectory: `:AgentReview` finds the pending record from a buffer anywhere in
   the tree.
4. *(Closed 2026-09-21.)* `pi -p` with mode on leaves a pending record and exits non-zero —
   verified live for both a changing run and an input blocked by an existing review.
5. With `agent-review` enabled, `pi-diff-review` does not also open a review. Currently trivially
   true — `pi-diff-review` is unstowed — but worth re-checking if it is ever re-enabled.
6. Editing the mode file from inside a live Pi run sets the tamper flag and forces the mode on.

**Stow order for verification.** Running two review gates at once would double every prompt, so
exactly one of `agent-review` and `pi-diff-review` lives in `pi/.pi/agent/extensions/`; the other
waits in `extensions-available/`. As of 2026-09-18 `agent-review` is the stowed one and
`pi-diff-review` is disabled, which is the state the manual list above expects. If verification
fails, swap them back and restow before stopping. Don't leave the repo with no review gate.
