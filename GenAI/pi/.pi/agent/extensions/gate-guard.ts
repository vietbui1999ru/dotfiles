// Gate guard for Pi: a worker never edits the files holding the checks and guards.
// Refuses a write or edit that targets one of them. Logic and limits:
// lib/gate-guard-core.ts.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { gateBlocked } from "./lib/gate-guard-core.ts";

const BLOCK_REASON =
	"Blocked by the gate guard: the guard files are never a worker's to change. Report what needs editing and stop.";

export default function (pi: ExtensionAPI) {
	pi.on("tool_call", async (event) => {
		if (!gateBlocked({ toolName: event.toolName, input: event.input })) return;
		return { block: true, reason: BLOCK_REASON };
	});
}
