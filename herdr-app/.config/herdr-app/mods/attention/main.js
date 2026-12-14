// Jump to attention (cmd-ctrl-a, leader A): show the agent that is blocked or finished while you
// were not looking, and close at once. Repeated presses cycle through every waiting agent; the
// last one shown is kept in shared state, because an overlay copy does not outlive the press.
//
// The pick is in ./logic.js (pure, tested in Node). The overlay is 1x1 and frameless, so nothing
// visible flashes.

import { View, div } from "gpui-kit";
import { props, run, closeOverlay, notify, shared, setShared, agents, checking } from "herdr";
import { pickAttention } from "./logic.js";

export default class Attention extends View {
  init(_p, cx) {
    this.handle = cx.focus_handle();
    // A check must not focus an agent or post a notice.
    if (checking()) {
      return;
    }
    const target = pickAttention(agents(), shared("attention.last"));
    if (target) {
      run("agent.focus", { terminal: target.address });
      setShared("attention.last", target.address);
    } else {
      notify({ title: "No agent needs you", level: "info", timeout: 2000 });
    }
    closeOverlay(props().overlay);
  }

  render() {
    return div().id("attention").size_full();
  }
}
