# GenAI

The AI part of the dotfiles: agent configs, scripts, rules, skills and docs. The folder mirrors the old repo root, so it can become its own repo later. Paths below are relative to this folder. The switch from the old layout is in [MIGRATION.md](MIGRATION.md).

The agent workflow is moving to `vietbui1999ru/agent-harness`. See `docs/harness-migration.md` for the stages and the steps on each machine.

```mermaid
flowchart LR
  repo["GenAI/"] --> stow["stow packages"]
  stow --> home["$HOME configs"]
  subgraph agents["Agent loop"]
    claude["Claude Code: plan"] --> pueue["pueue queue"]
    pueue --> pi["Pi: build"]
    pi --> commit["commit-funnel"]
  end
  home -. "claude/, pi/" .-> agents
```

## What's inside

- Agents: Claude Code (`claude/`), Codex (`codex/`), OpenCode (`opencode/`), Pi coding agent (`pi/`)
- Workflow scripts in `scripts/`: `pueue-safe`, `pi-queue` and `pi-view` for dispatching Pi through pueue, `agent-review` as the optional review gate (see agent-harness #105), `commit-funnel` for agent commits, and `ac-run` and `floor-guard` for the spec loop
- Shared agent rules, skills and MCP server list in `shared/`, synced out by `scripts/sync-agent-rules.sh`
- Plugins: `session-band-plugin/`, `codex-guardrails-plugin/`, `llm-wiki-plugin/`, listed in `.agents/plugins/marketplace.json`
- `headroom/`: the Headroom extension and dashboard
- `herdr-app/`: the AI mods (`ai-spend`, `attention`, `pi-*`) and the `herdr-pi` layout
- `zsh/`: `genai.zsh` (AI aliases and functions) and `headroom.zsh`
- `launchd/` and `systemd/`: the background jobs
- Docs: workflows in `docs/workflows/`, specs in `docs/specs/` and `specs/`, known gaps in `weaknesses/`
- Submodule: `repos/llm-wiki`, the shared knowledge base and Claude rules/skills

The root `scripts/restow.sh` stows `zsh claude opencode pi codex herdr-app` from here. `scripts/bootstrap-dirs.sh` calls `scripts/bootstrap-genai.sh` here. `launchd` is stowed by hand and `systemd` by Ansible.

## What GenAI uses from the system part

Paths here and in the next section start at the repo root.

- `~/dotfiles/scripts/`: `secret-get`, `with-secrets`, `redact` and `secret-scan`
- `scripts/restow.sh`, `scripts/bootstrap-dirs.sh` and the Ansible `dotfiles` role install it
- `zsh/.zshrc` sources `genai.zsh` and `headroom.zsh`
- Some tests read root files: `herdr-app/`, `nvim/`, `zsh/` and `ansible/`

## AI parts still outside

These mix AI lines with system config, or sit in a package that stays whole:

- `zsh/.zshrc`: the ai-gateway block and the lines that source the two files above
- `nvim/`: `agent_review.lua`, `agent_review_dashboard.lua`, `agent_workflow.lua`, and the `commandr-board`, `evidence` and `pi-status` plugins
- `sketchybar/`: the agents and Claude usage items, `rc_profiles`
- `herdr/.config/herdr/config.toml`, and in `herdr-app/`: `keys.json`, `keymaps.desc.json`, `layouts/herdr.json` and the `leader` and `workspaces` mods
- `omniwm/`, `aerospace/` and `jj/`: single rules and comments
- `ansible/`: the `agents` role, `agent_linux` variables, inventory and Molecule checks
- `scripts/hooks/post-commit` and `reference-transaction`, `scripts/herdr-sketchybar-*`, `scripts/tests/linux-check.sh` and `scripts/tests/test_agent_ref_guard.py`
- `docs/workflows/`: `secrets.md`, `multi-machine.md`, `linux-box.md`, `linux-check.md`, `herdr-paseo-mesh.md`
- `PLAN.md` (focus slots) and `stop-count` (a git link with no `.gitmodules` entry)

### Spec loop

The spec loop is the seven numbered rules between the `<!-- spec-loop:start -->` and `<!-- spec-loop:end -->` markers in `shared/AGENTS.md`. The same block is mirrored in `shared/research-tool-routing.md`; the two copies must stay identical. The rules themselves are canonical in that block; this section describes the workflow they govern.

Prerequisites: `python3` and `git`. The scripts are not on PATH, so call them as `~/dotfiles/GenAI/scripts/spec` and `~/dotfiles/GenAI/scripts/floor-guard`. `ac-run` remains as a compatibility name for `spec`, and approval records stay in `~/.local/state/ac-run/`. Those paths point at the primary checkout, which may be on another branch; when developing the scripts in a feature worktree, call that worktree's `scripts/` copy instead. The session-band `/gates` pane always uses the canonical `~/dotfiles/GenAI/scripts/` copies.

1. **Grill.** The `grill-me` skill interviews you and writes `SPEC.md` at the repo root. `shared/templates/spec.md` is the starting template: copy it to the repo root as `SPEC.md` and set `branch:` to the current branch. Lint must pass: the sections Objective, Acceptance Criteria, Boundaries (Always / Ask first / Never) and Open Questions are required. The draft is committed on its feature branch only; rule 3 forbids merging a spec-only PR into `main`, because a root `SPEC.md` merged that way is never removed by the rule 7 archive.
2. **Approve (critic, then root session).** Open the session-band `/gates` pane to find matching specs (`SPEC.md` and `specs/*.md`) and pending Pi reviews across the current repo's worktrees. Select a spec to read every AC and its full verify command. An Opus critic reads the spec first. After the critic accepts it, the root session runs `~/dotfiles/GenAI/scripts/spec approve SPEC.md` in its worktree. The pane Approve button runs the same command. The command shows no dialog. To read the same complete summary without running commands or changing anything, use `spec show SPEC.md`. Approval runs the non-manual commands once for a baseline only when three things hold: a merge-base against `origin/HEAD`, `main` or `master` exists, no non-spec changes have been committed since that merge-base, and the working tree is clean apart from `SPEC.md`. Otherwise the baseline is recorded as unknown, and `check` later reports a passing command as `PASS (no baseline)`. It stores a record under `~/.local/state/ac-run/`, named by a hash of normalized values: the spec path relative to the repo, the branch, the AC ids, and each AC's `verify:` and `baseline:` values with leading and trailing whitespace stripped. Changing one of those values voids the approval (`check` exits 3), but these are limits of the record: leading or trailing whitespace changes keep it, edits to the Objective, Boundaries or AC prose do not void it, and an identical relative spec on the same branch in another repo on the same machine can reuse it. It then writes `status: approved` into `SPEC.md`, but `check` never reads the status line, so the record alone authorizes execution. If `SPEC.md` is read-only, `approve` prints a warning and still exits 0 after writing the record. A worker never runs `approve`. `spec reject SPEC.md` removes the record for the current verify lines and sets `status: draft`; it runs no command and exits 0 whether or not a record existed. `spec status SPEC.md` prints `approved (record matches)`, `draft (no record)` or `stale (spec changed since approval; approve again)`, and exits 0 only when approved.
3. **Implement.** An agent reads `SPEC.md` when its `branch:` matches the current branch, works only toward its AC ids, and obeys its Boundaries.
4. **Verify.** The `verify-spec` skill runs `~/dotfiles/GenAI/scripts/spec check SPEC.md` and `~/dotfiles/GenAI/scripts/floor-guard`. `check` exits 0 when every AC is PASS or MANUAL, 1 on FAIL, TIMEOUT or PRE-SATISFIED (an AC that was already true before the change), 2 on a lint or branch error, and 3 when no approval record exists. `floor-guard` is advisory: exit 0 clean, 1 findings, 2 error. It diffs against the merge-base with `origin/HEAD`, `main` or `master`; when none exists it exits 2 with `no base; pass --base <ref>`, so pass `--base <ref>` (a repo with no commits exits 2 even then). It flags added suppressions, skipped or deleted tests, removed assertions, and stubs or swallowed errors, and scans untracked files too. On exit 3 the agent stops and reports that the spec has no approval record; on FAIL, TIMEOUT or PRE-SATISFIED it fixes the code and reruns, and it reports `floor-guard` findings as they are, without rewording code to dodge them. Rule 6 says stop after 3 tries, while `verify-spec` allows 3 fix-and-rerun cycles after the first run; this README does not reconcile the two, and where they differ the rule governs. Rule 4 forbids editing a `verify:` line or a test to make a check pass, and `verify-spec` also forbids editing `baseline:` lines. `verify-spec` permits one narrower edit that rule 4 does not mention: replacing the placeholder body of a test stub the agent wrote for this spec with real assertions.
5. **PR.** Review is optional, see agent-harness #105. The agent-review gate in `docs/workflows/agent-review.md` is not part of the agent loop. Its Pi extension is in `pi/.pi/agent/extensions-available/agent-review/`, so Pi does not load it by default. Push the branch and open a draft PR. Before the PR is marked ready or merged, rule 7 archives the spec as the branch's last commit (`git mv SPEC.md docs/specs/<YYYY-MM-DD>-<slug>.md`, `verify-spec` Step 5), so `main` never keeps a root `SPEC.md` and the next spec cannot collide with it. Run `check` and `floor-guard` before the archive; both expect `SPEC.md` at the root. The approval record is keyed outside the repo and is not touched.

In `/gates`, `j`/`k` select a row, `a` approves, `x` rejects (press twice to confirm), `e` edits a spec in Neovim, `o` opens a Pi review, and `r` refreshes. Spec state comes from `spec status`: draft, approved, stale, or invalid (with the error and approval disabled). Review rows show landed, processing, error and orphan tags; rejecting an orphan skips its leftover refs. `b`/`f` cycle open mod panes, `w` opens Worktrees, and `q` closes Gates. Review approval still uses agent-review's own macOS dialog; detailed diff review stays in Neovim.

Tests for both scripts: `python3 scripts/tests/test_spec_loop.py`. Pane tests: `cd session-band-plugin && claude plugin test .`.

### Stacked pull requests

Use GitHub's `gh stack` extension for a single feature split into dependent,
reviewable layers. Plan layer boundaries before coding; review and approve each
layer through the existing review gate before committing it. Keep unrelated work
in separate stacks.

```sh
ansible-playbook ansible/site.yml --limit dev_debian -i ansible/inventory/hosts.yml
```

Agent invocations must use named `init`/`add` branches, `submit --auto`, and
`view --json`; see `docs/workflows/stacked-prs.md` for recovery and review
rules.

### Pi-first workflow

Pi is the only supported agent harness. Commandr is the task service,
DiffView is the review service, and Obsidian is the human UI. Other vendors
are model providers or explicit CLI bridges, not parallel harnesses.

```sh
# Pi TUI
/sessions
/review
```
