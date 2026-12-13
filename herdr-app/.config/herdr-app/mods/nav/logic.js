// Pure logic for the nav mod: what a C-hjkl press does in the focused pane. No imports from
// `herdr` or `gpui-*`, so Node can test it (scripts/nav-logic.test.mjs).
//
// A pane that owns C-hjkl itself gets the key. Everything else is a Herdr pane, so the press
// moves pane focus, as tmux's #{pane_current_command}-aware bindings did.

export const DIRECTIONS = { left: "h", down: "j", up: "k", right: "l" };

// Programs that read C-hjkl as their own motion: nvim and vim, and anything whose title is one
// of them, fzf or tmux. A shell pane and an unlisted program do not.
const PASS_KEYS = new Set(["nvim", "vim"]);
export const PASS_TITLE = /(^|\/)(n?vim|fzf|tmux)\b/;

// The command for one direction, from the focused pane as panes() reports it.
export function decide(pane, direction) {
	if (!DIRECTIONS[direction]) return null;
	if (ownsHJKL(pane)) return { command: "terminal.send_key", args: { keys: `ctrl-${DIRECTIONS[direction]}` } };
	return { command: "pane.go", args: { direction } };
}

// Whether the pane's program handles C-hjkl itself.
export function ownsHJKL(pane) {
	if (!pane) return false;
	if (PASS_KEYS.has(pane.program?.key)) return true;
	return PASS_TITLE.test(pane.title ?? "");
}

// The mod's commands, as the key table the keymaps mod reads.
export const KEY_TABLE = [
	{ keys: "ctrl-h", desc: "Focus the pane left, or send the key to nvim, fzf or tmux" },
	{ keys: "ctrl-j", desc: "Focus the pane below, or send the key to nvim, fzf or tmux" },
	{ keys: "ctrl-k", desc: "Focus the pane above, or send the key to nvim, fzf or tmux" },
	{ keys: "ctrl-l", desc: "Focus the pane right, or send the key to nvim, fzf or tmux" },
];

// A keys.json "nav.<command>" action, cut to the direction. Anything else is not ours.
export function directionOf(command) {
	return Object.keys(DIRECTIONS).includes(command) ? command : null;
}
