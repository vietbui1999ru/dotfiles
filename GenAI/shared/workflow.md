# Agent workflow

Source of truth: `GenAI/shared/workflow.md` in dotfiles. It records the current flow from agent-harness. A repo `docs/WORKFLOW.md` gives the exact commands and outranks this file for that repo.

## Roles and models
- User: files issues, reviews and merges every PR on GitHub, runs the host gates, tests results.
- Root session: drafts specs and plans, dispatches workers, verifies results, integrates, opens PRs. It runs Opus for all turns (agent-harness D75).
- Checkpoints: the root session runs each checkpoint as an Opus subagent with no conversation history. The checkpoints are the spec critic and the verification before the PR.
- Critic: reads the spec draft. It accepts the draft, sends it back with findings, or asks for one review round.
- Review round: other models review the draft. Use it only for tools with missing or stale documentation, and for security checks inside the blast radius of the change.
- Search, explore, fetch and report jobs: `opencode-go/claude-haiku-5-5` with thinking off, through `bin/claude-oc -p`. An in-session Explore agent uses Haiku.
- Implementation workers: Claude Haiku with effort medium, one worktree and one task each. The root session starts each worker with the Agent tool and `isolation: "worktree"`. The `agentguard` hook denies any other model or effort.
- Sonnet writes no implementation code.
- Workers never message each other. A worker sends a request to the root session. The root session changes the contract and sends a notice to the affected workers.

## Approvals and merges
- Agents approve specs. After the critic accepts a spec, the root session calls `harness.tools.spec.record_approval()` for it.
- A GitHub comment or a worker report is not a critic acceptance. The user and the agent share one GitHub account.
- If the spec hash changes after approval, run the critic again. Record a new approval only when the critic accepts.
- Auto-merge is off by default. Only the user runs `bin/automerge on` or `bin/automerge off`. When auto-merge is off, the user reviews and merges every PR on GitHub.
- When auto-merge is on, the root session may merge a low tier PR after its checks pass. It never merges a PR labeled `tier:sensitive`, and it never merges through `gh api`.
- A PR with the label `tier:sensitive` needs a full human review before the merge.
- Two human host gates stay: `h host update` and `h dep approve`. Only the user runs them.

## Flow per issue
1. Create a worktree `$HOME/repos/<repo>-worktrees/<n>-<slug>` on branch `issue/<n>-<slug>`. Keep the main checkout on `main`. A session in an isolated worktree does not do steps 1 and 10.
2. Draft the spec. After the critic accepts it, run the spec lint. Report the hash and the tier.
3. When the critic accepts the spec, the root session calls `record_approval()`. Then write the task plan. Run the plan check and fix every violation.
4. Commit the stub: the spec, the plan, the contract tests and the signatures. The subject starts with `stub:`. Workers do not edit stub tests.
5. Dispatch the tasks in parallel. Give each worker its packet, its scope and the trailer block.
6. Re-run every task check. Compare each task branch with the stub signatures for contract drift. A worker report stays a claim until its checks pass again.
7. Merge the task branches. Run every spec AC, every repo check and the spec check. Run them in a temporary detached worktree of the merged commit. A check must not move refs.
8. The verification checkpoint reads the spec, the merged diff and the check output. After it passes, open the PR. Wait for CI with `gh pr checks <n> --watch --required`. Never hide stderr in a wait loop.
9. Confirm the approval record matches the spec hash at the PR head. Confirm the PR head is the commit that the verification checkpoint read. Confirm the branch is up to date and CI passes. Then ask the user to merge the PR, unless auto-merge is on and the PR is low tier. A PR with the label `tier:sensitive` needs a full human review.
10. Remove the worktrees and branches. Update the handoff file.

## Plan rules
- Task scopes do not overlap. Every task scope is inside the spec scope.
- Every AC belongs to one task or to integration.
- The task graph has no cycles. A wave has at most 5 tasks. The graph sets the number of workers; do not use a fixed number.
- Verify commands come from the spec through the packet. Never take a verify command from a worker result.
- The tier comes from the repo list of sensitive paths. An edit of that list is itself sensitive.

## Git in an isolated worktree
Claude Code guards a session that entered a worktree through `EnterWorktree`, `isolation: "worktree"` or a background job. The guard refuses git that it cannot prove stays in that worktree. Obey these rules in such a session:
- Run git only from the session worktree directory. Do not use `git -C`, `cd <path> &&`, `--git-dir` or `GIT_DIR`.
- Write paths with `$HOME` or as absolute paths. The guard does not expand `~`.
- Use literal paths. Do not put git in a loop, in a `$(...)` substitution, or next to path variables.
- Do not use `source`, `.` or `eval`. Run a script as `bash <script>`.
- Write commit messages and PR bodies to a file. Pass the file with `git commit -F` or `gh pr create --body-file`.
- Do not create, enter or remove another worktree. To report other branches, use only the `git worktree list` and `git branch -vv` output.
- If the guard refuses a command, run one plain git command per call. If it refuses again, stop and report the message. Do not use `ExitWorktree` to get past the guard.

## jj workspaces
- A repo `docs/WORKFLOW.md` with jj workspace rules outranks this section (agent-harness: section `## jj workspaces` and `python3 -m harness.tools.jjws`). In other repos, follow the jj rules in `GenAI/shared/AGENTS.md`.
- Never run `jj resolve` without `--list`, because it starts an interactive merge tool.
- Never push a commit that jj marks as conflicted. Its git tree holds `.jjconflict-*` entries. In agent-harness, push only when `jjws status <name>` shows `"ready": true`.
- Never force push: no `--force` and no `--force-with-lease`.
- When a conflict needs a decision about the spec or the contract, stop and send a request to the root session.

## Limits
- A task gets at most 3 retries. A spec gets at most 2 integration fixes. After that, the user decides.
- Classify each failure first: task-local (redispatch with the failure output), contract (back to the critic or the user), environment (stop and report).
- If a worker needs a change outside its scope, the worker stops and reports. The root session makes the fix as an `integrate:` commit.
- If a tool permission is denied to a worker, do not do that action another way. Ask the user.
- A CI job that fails before it runs repo code is an environment failure. Rerun only the failed jobs, at most 3 times.
- A loop (cron job, `/loop`, monitor, timer) stops after 3 consecutive failures and reports to the root session. A healthy check resets the count.
- The root session takes 1 retry for each report. If the retry fails, the root session escalates to the user with a push notification and a chat message.
- Only the root session escalates to the user. A worker or a monitor agent reports to the root session.

## Session names and reports
- When you start a background session for an issue, name it: `claude --bg --name "<type> #<issue> <slug>"`.
- `<type>` is one of feat, fix, docs, chore, refactor, test, spike. Without an issue, use the branch slug.
- In a background session, start each `result:`, `needs input:` and `failed:` line with a reference block.
- The block is `[<type> #<issue> · PR #<n> · <branch>]`. Leave out a part that does not exist yet.
- Keep the text after the block under 80 characters. The agents view cuts long text.

## Commits
- On an approved issue, commits on its branches are part of the work. Elsewhere, commit or push only when asked.
- Task commits carry `Task-Id`, `Spec-Hash` and `Agent` trailers.
- If you remove or rewrite a test, record it in the repo list of removed tests.

## Safety
- Read secret key names only. Never read, print, copy or commit a secret value. Use fake secrets in tests.
- Ask first before you delete anything in dotfiles or llm-wiki, or lower a minimum test count.
- Only the user edits network and allowlist files.

## Context
- One root session handles all issues. The handoff is a session note in `<repo>/.agents/sessions/`. Write it with `agent-session save --harness cc --kind session`, and find the folder with `agent-session path`.
- Update the handoff after each landed issue. Also update it when the context reaches 100k tokens or 60% of the model window, whichever is lower. Then ask the user to type `/clear`. The /clear plugin hook or the SessionStart hook reloads the newest `status: active` note.
- Keep the handoff at 8,000 characters or less. Each save is a new file, so older notes are the archive. The SessionStart hook shows only a 2,000 character preview of output over 10,000 characters.
