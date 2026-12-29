---
name: approval-workflow
description: PR review step before the user merges. Checks the verified commit, the branch state and CI, then prints a review summary and asks the user to merge. Never merges. Use before asking the user to merge a PR.
allowed-tools: "Bash,Read"
---

# Approval Workflow

The root session runs this PR review step before it asks the user to merge.

## Inputs

- The PR number.
- The commit that the verification checkpoint read.

## Steps

1. Read the PR: `gh pr view <n> --json headRefOid,baseRefName,labels,mergeStateStatus,url`.
2. Confirm that `headRefOid` equals the verified commit.
3. Confirm that the branch is up to date with its base. `mergeStateStatus` must not be `BEHIND` or `UNKNOWN`. Read it again while it is `UNKNOWN`.
4. Wait for CI: `gh pr checks <n> --watch --required`. Never hide stderr.
5. Print a summary block with these items:
   - the PR URL
   - the head commit
   - the CI result
   - the tier label
   - whether the PR needs a full human review (`tier:sensitive`)
6. When every check passes, ask the user to review and merge the PR on GitHub. When a check fails, report it and stop.

## Rules

- Never merge.
- Never enable auto-merge.
