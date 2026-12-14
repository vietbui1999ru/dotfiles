// Smart C-hjkl: one key moves between nvim splits and Herdr panes, the way vim-tmux-navigator
// does with tmux. keys.json sends ctrl-h/j/k/l to this mod, which reads the focused pane and
// either forwards the key (nvim, vim, fzf, tmux) or moves pane focus.
//
// This copy renders nothing. A layout block hosts it (layouts/herdr.json and herdr-pi.json):
// Herdr delivers "<mod>.<command>" to shown copies only, so a mod with no block never hears a key.

import { View, div } from "gpui-kit";
import { checking, nextCommand, panes, run } from "herdr";
import { decide, directionOf } from "./logic.js";

export default class Nav extends View {
	init(_p, cx) {
		// A check has no panes and no keys to serve.
		if (checking()) return;
		// Spawned with cx so a reload ends the loop: the old copy's tasks stop at its next cx use.
		cx.spawn(async (cx) => {
			for (;;) {
				const direction = directionOf(await nextCommand());
				if (direction) {
					const pane = panes().find((p) => p.focused);
					const action = decide(pane, direction);
					if (action) run(action.command, action.args);
				}
				cx.notify();
			}
		});
	}

	render() {
		return div().id("nav").size_full();
	}
}
