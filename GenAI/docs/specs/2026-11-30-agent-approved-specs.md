---
status: approved
branch: issue/335-agent-approved-specs
work_type: improvement
issue: 335
scope:
  - shared/skills/grill-me/SKILL.md
  - shared/skills/approval-workflow/SKILL.md
  - shared/skills/verify-spec/SKILL.md
  - shared/skills/vendor.json
  - shared/workflow.md
  - shared/AGENTS.md
  - docs/workflows/agent-review.md
  - docs/workflows/agent-review-cross-worktree-plan.md
  - pi/.pi/agent/extensions/gate-guard.ts
  - pi/.pi/agent/extensions/lib/gate-guard-core.ts
  - scripts/spec
  - README.md
  - docs/specs/2026-11-30-agent-approved-specs*
---
# SPEC: Shared rules and skills match the agent-approved spec model (issue #335)

## Objective

Since agent-harness #106 (2026-11-27), an Opus critic accepts a spec and the root session then records the approval. No human approves a spec. The user reviews and merges every PR, and a `tier:sensitive` PR gets a full human review. A worker never approves a spec, its own or another. `shared/workflow.md` already states this model. Several shared skills, docs and messages in dotfiles still name a human spec approver or a human commit gate.

The user also decided on 2026-11-30 that jj workspaces are how agents run colliding work on one repo. `shared/workflow.md` has no jj rules.

Success: no current shared rule, skill, doc or message in the scope says that a human approves a spec, `approval-workflow` is the PR review step before the user merges, and `shared/workflow.md` has short jj workspace rules. Companion of vietbui1999ru/agent-harness#140.

### Decisions (user, 2026-11-30)
- Rewrite `approval-workflow` as the PR review step. Do not delete it.
- The Pi gate guard stays, because workers never approve. Update only its comments and its block message.
- The jj rules go into `shared/workflow.md` after agent-harness #135 lands (it landed as PR #139).

## Design

1. `shared/skills/grill-me/SKILL.md`:
   - Line 3, description: replace "and stop for human approval" with "and stop for the spec critic".
   - Line 63: replace "Do not plan or write code until the user tells you the spec is approved. Only the human approves the spec." with "Do not plan or write code until the spec is approved. An Opus critic accepts the spec, and then the root session records the approval. A worker never approves a spec."
   - Line 61: replace "Stop and wait for the user." with "Stop. The root session sends the spec to the critic."
   - Line 65: replace "after the human approves" with "after the critic accepts the spec and the root session records the approval".
2. `shared/skills/vendor.json` line 37, the grill-me note: replace "stop for human approval" with "stop for the spec critic". The file stays valid JSON.
3. `shared/skills/verify-spec/SKILL.md` line 65: replace "report it and ask the user to fix and re-approve the spec." with "report it to the root session (or, in the root session, send the spec back to the critic). The root session records a new approval only after the critic accepts the spec."
4. `shared/skills/approval-workflow/SKILL.md`: rewrite the whole file. The `name:` stays `approval-workflow`, and `allowed-tools` stays `"Bash,Read"`. The skill is the PR review step that the root session runs before it asks the user to merge.
   - Description: "PR review step before the user merges. Checks the approval record against the spec at the PR head, the verified commit, the branch state and CI, then prints a review summary and asks the user to merge. Never merges. Use before asking the user to merge a PR."
   - Inputs: the PR number, the spec path, and the commit that the verification checkpoint read.
   - Step 1: read the PR with `gh pr view <n> --json headRefOid,baseRefName,labels,mergeStateStatus,url`.
   - Step 2: confirm the approval record matches the spec at the PR head. Run the command in a checkout of `headRefOid`, for example the verified detached worktree, because it reads the spec in the working tree. In agent-harness, run `bin/spec status <spec>`. In dotfiles, run `~/dotfiles/scripts/spec status <spec>`. A repo `docs/WORKFLOW.md` outranks these commands.
   - Step 3: confirm that `headRefOid` equals the verified commit.
   - Step 4: confirm that the branch is up to date with its base (`mergeStateStatus` is not `BEHIND` or `UNKNOWN`; re-read it while it is `UNKNOWN`).
   - Step 5: wait for CI with `gh pr checks <n> --watch --required`. Never hide stderr.
   - Step 6: print a summary block: PR URL, head commit, spec status line, CI result, tier label, and whether the PR needs a full human review (`tier:sensitive`).
   - Step 7: when every check passes, ask the user to review and merge the PR on GitHub. When a check fails, report it and stop.
   - Rules: never merge, never enable auto-merge, never approve a spec, and never write approval tokens.
5. `shared/workflow.md`: add a section `## jj workspaces` after `## Git in an isolated worktree`, with these 5 bullets, in STE style. The detailed jj rules stay in `shared/AGENTS.md` (jj as default VCS, `commit-funnel`, `jw`) and in each repo `docs/WORKFLOW.md`.
   - A repo `docs/WORKFLOW.md` with jj workspace rules outranks this section (agent-harness: section `## jj workspaces` and `python3 -m harness.tools.jjws`). In other repos, follow the jj rules in `shared/AGENTS.md`.
   - Never run `jj resolve` without `--list`, because it starts an interactive merge tool.
   - Never push a commit that jj marks as conflicted. Its git tree holds `.jjconflict-*` entries. In agent-harness, push only when `jjws status <name>` shows `"ready": true`.
   - Never force push: no `--force` and no `--force-with-lease`.
   - When a conflict needs a decision about the spec or the contract, stop and send a request to the root session.
6. `shared/AGENTS.md`:
   - Line 78: replace "approval words" with "approvals and merges".
   - Line 489: replace "Merge only with explicit user approval via `gh stack merge --yes`." with "Never merge. The user merges every PR on GitHub."
7. `docs/workflows/agent-review.md`:
   - Line 129 to 130: replace "`scripts/spec approve` behaves the same way." with "`scripts/spec approve` has no dialog on any platform. The root session runs it after the critic accepts a spec."
   - Line 488: replace "(the session-band spec Approve and Deny buttons)" with "(run by the root session, or by the session-band spec Approve and Deny buttons)".
8. `docs/workflows/agent-review-cross-worktree-plan.md` line 102: replace "SPEC.md → human approval → implement" with "SPEC.md → critic acceptance and recorded approval → implement".
9. `pi/.pi/agent/extensions/gate-guard.ts`:
   - Line 1 comment: replace "approving a spec or a Pi run is the person's decision." with "a worker never approves a spec or a Pi run."
   - `BLOCK_REASON`: replace "are the person's to change" with "are never a worker's to change".
10. `pi/.pi/agent/extensions/lib/gate-guard-core.ts` lines 4 to 5: replace "The approval gates (scripts/spec approve, scripts/agent-review approve) are the person's decision." with "A worker never runs the approval gates (scripts/spec approve, scripts/agent-review approve)." The code does not change.
11. `scripts/spec` line 383: replace "a human must run: ~/dotfiles/scripts/spec approve SPEC.md" with "the root session records it after the critic accepts: ~/dotfiles/scripts/spec approve SPEC.md". No other code changes.
12. `README.md`, section "Spec loop":
    - Prerequisites: remove "; approval also needs a macOS GUI session".
    - Step 2: replace the title "**Approve (human only).**" with "**Approve (critic, then root session).**". Replace "Select a spec to read every AC and its full verify command, then press Approve. Alternatively, run `~/dotfiles/scripts/spec approve SPEC.md` yourself in its worktree." with "Select a spec to read every AC and its full verify command." Replace "Both paths require a person to click Approve in a macOS dialog; Cancel is the default, and timeout or dialog failure refuses approval. There is no stdin or terminal fallback: piping `y` cannot approve." with "An Opus critic reads the spec first. After the critic accepts it, the root session runs `~/dotfiles/scripts/spec approve SPEC.md` in its worktree. The pane Approve button runs the same command. The command shows no dialog." Replace "Agents never run `approve`." with "A worker never runs `approve`."
    - Step 4: replace "On exit 3 the agent stops and asks the human for approval;" with "On exit 3 the agent stops and reports that the spec has no approval record;".

## Acceptance Criteria
- AC-1: The gate guard tests and the spec loop tests pass with no edit to a test.
  verify: `(cd pi/.pi/agent/extensions && bun test lib/gate-guard.test.ts) && python3 scripts/tests/test_spec_loop.py`
  guard: true
  baseline: pass
- AC-2: No file in the scope names a human spec approver or a human commit gate.
  verify: `! git grep -n -i -E 'stop for human approval|only the human approves|after the human approves|re-approve the spec|human approval|human only\)|asks the human for approval|a human must run|person.s decision|person.s to change|approval words|explicit user approval|press Approve\. Alternatively|Stop and wait for the user' -- shared/skills/grill-me shared/skills/approval-workflow shared/skills/verify-spec shared/skills/vendor.json shared/AGENTS.md docs/workflows/agent-review.md docs/workflows/agent-review-cross-worktree-plan.md pi/.pi/agent/extensions/gate-guard.ts pi/.pi/agent/extensions/lib/gate-guard-core.ts scripts/spec README.md && tr -s '\n ' '  ' < docs/workflows/agent-review.md | grep -q 'has no dialog on any platform' && tr -s '\n ' '  ' < docs/workflows/agent-review.md | grep -q 'run by the root session, or by the session-band'`
- AC-3: `approval-workflow` is the PR review step.
  verify: `f=shared/skills/approval-workflow/SKILL.md; grep -q '^name: approval-workflow$' $f && grep -q 'gh pr checks' $f && grep -q 'headRefOid' $f && grep -q 'Never merge' $f && ! grep -q '.agents/approvals/' $f && ! grep -q -i 'y/n' $f`
- AC-4: `vendor.json` stays valid JSON, and the grill-me note names the critic.
  verify: `python3 -c 'import json,sys; d=json.load(open("shared/skills/vendor.json")); n=[s for s in d["skills"] if s["name"]=="grill-me"][0]["notes"]; sys.exit(0 if "spec critic" in n else 1)'`
- AC-5: `shared/workflow.md` has the jj workspace rules.
  verify: `f=shared/workflow.md; grep -q '^## jj workspaces' $f && grep -q 'jj resolve' $f && grep -q 'force-with-lease' $f && grep -q 'jjconflict' $f && grep -q 'jjws' $f`
- AC-6: The other repo checks still pass.
  verify: `bash scripts/tests/skill-vendor.test.sh check && bash scripts/tests/skill-vendor.test.sh audit`
  baseline: pass

## Boundaries
### Always
- Keep the code of the gate guard and of `scripts/spec` unchanged, except the two strings in the design.
- Keep the skill name `approval-workflow`.
### Ask first
- Edits of historical plans, specs and reviews under `docs/plans/`, `docs/specs/` and `docs/superpowers/`.
- Changes to the `gh stack` rules in `shared/AGENTS.md` other than line 489.
### Never
- Delete a skill or a file.
- Edit an existing test.
- Edit agent-harness (that is agent-harness #140).

## Open Questions
- `shared/AGENTS.md` still tells agents to use `gh stack submit --auto`, while agent-harness `docs/WORKFLOW.md` forbids `gh stack submit` for its layered PRs. This spec keeps the line, because the repo `docs/WORKFLOW.md` outranks it. The user decides whether a later issue changes it.
- The README "Spec loop" section names markers `<!-- spec-loop:start -->` that `shared/AGENTS.md` no longer has. This spec does not fix that.
- The session-band spec Approve and Deny buttons, the `/gates` Approve key and `session-band-plugin/hooks/spec-ready.tsx` still let a person approve a spec. The `HUMAN` lint message in `scripts/spec:25` names them, and `scripts/tests/test_spec_loop.py:29` locks it. This spec keeps them as a human override. The user decides whether a later issue removes them.
- Stacked PR text still names a human or review gate before a commit or merge: `shared/AGENTS.md:474-475`, `docs/workflows/stacked-prs.md:29` and `:82-84` (which conflicts with the new line 489, "Never merge"), and `README.md:64-65`. "Ask first" covers the `gh stack` rules, so this spec leaves them. The user decides.
- `claude/.claude/settings.json` pre-authorizes only `harness.tools.spec.record_approval()` in auto mode. The auto-mode classifier can refuse `~/dotfiles/scripts/spec approve` in the root session. Only the user edits that file.
- The jj rules point at agent-harness `jjws status` and `jjws conflicts`, which land with agent-harness #140.
