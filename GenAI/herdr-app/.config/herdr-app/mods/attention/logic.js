// Pure logic for the attention mod: which waiting agent the key jumps to. No imports from
// `herdr` or `gpui-*`, so Node tests it (GenAI/scripts/attention-logic.test.mjs).
//
// An agent is AgentInfo ({ address, status, since, focused, ... }). Only `blocked` and `done`
// report that they need you: "done" means it finished while you were not looking, and it
// becomes "idle" once you look.

export const RANK = { blocked: 0, done: 1 };

// A missing `since` (a remote agent on an older core) goes after every known time.
function sinceKey(agent) {
  return Number.isFinite(agent?.since) ? agent.since : Infinity;
}

function order(a, b) {
  const rank = (RANK[a.status] ?? 9) - (RANK[b.status] ?? 9);
  if (rank) return rank;
  const x = sinceKey(a);
  const y = sinceKey(b);
  if (x === y) return 0;
  return x - y;
}

// The agent the key should show: blocked before done, oldest first inside a status, and the
// candidate after `lastAddress` so repeated presses cycle through every waiting agent. The
// focused agent is skipped unless it is the only candidate (it is already on screen). Null when
// no agent needs you.
export function pickAttention(agents, lastAddress) {
  const waiting = (agents ?? []).filter((a) => a && (a.status === "blocked" || a.status === "done"));
  const unfocused = waiting.filter((a) => !a.focused);
  const pool = unfocused.length ? unfocused : waiting;
  if (!pool.length) return null;
  const ordered = pool.slice().sort(order);
  const at = ordered.findIndex((a) => a.address === lastAddress);
  return ordered[(at + 1) % ordered.length];
}
