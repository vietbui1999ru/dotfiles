--!nonstrict
-- OmniWM script config. Ported from aerospace/.aerospace.toml.
-- OmniWM reloads this file on save. Chords here override colliding
-- shortcuts in settings.luau. Option is the main modifier, as in AeroSpace.
local wm = omniwm
local cmd = wm.cmd
local key = wm.keymap.set

-- Workspaces. OmniWM keeps only workspaces whose name is a positive
-- integer, so settings.luau names them 1..13 and shows the letter as
-- displayName. Key -> workspace name (must match settings.luau).
local ws = {
    ["1"] = "1", ["2"] = "2", ["3"] = "3", B = "4", C = "5", M = "6", N = "7",
    O = "8", P = "9", R = "10", S = "11", T = "12", ["0"] = "13",
}

local function focusWorkspace(id: string)
    return function(_ctx)
        wm.dispatch("workspace", "focus-name", id)
    end
end

local function sendToWorkspace(id: string, follow: boolean)
    return function(ctx)
        if ctx.windowId == nil then
            return
        end
        wm.dispatch("window", "move-to-workspace", ctx.windowId, id)
        if follow then
            wm.dispatch("workspace", "focus-name", id)
        end
    end
end

for k, id in ws do
    key("Option+" .. k, focusWorkspace(id))
    key("Option+Shift+" .. k, sendToWorkspace(id, k == "T"))
end

-- Focus and move windows (vim keys).
for k, dir in { H = "left", J = "down", K = "up", L = "right" } do
    key("Option+" .. k, cmd.focus(dir))
    key("Option+Shift+" .. k, cmd.move(dir))
end

-- Workspace cycling and back-and-forth.
key("Option+Tab", cmd.switchWorkspace("back-and-forth"))
key("Option+Left Bracket", cmd.switchWorkspace("prev"))
key("Option+Right Bracket", cmd.switchWorkspace("next"))
key("Option+Shift+Left Bracket", function(_ctx)
    wm.dispatch(cmd.moveToWorkspace("up"))
    wm.dispatch(cmd.switchWorkspace("prev"))
end)
key("Option+Shift+Right Bracket", function(_ctx)
    wm.dispatch(cmd.moveToWorkspace("down"))
    wm.dispatch(cmd.switchWorkspace("next"))
end)

-- Monitors. focus.followsWindowToMonitor in settings.luau makes focus follow.
key("Option+Control+Shift+H", cmd.moveToMonitor("left"))
key("Option+Control+Shift+L", cmd.moveToMonitor("right"))
key("Option+Control+Shift+Tab", cmd.moveToMonitor("right"))
key("Option+Shift+Tab", function(ctx)
    if ctx.workspace ~= nil then
        wm.dispatch("workspace", "move-to-monitor", ctx.workspace, "right")
    end
end)

-- Layout and size.
key("Option+Minus", cmd.resizeFocused("shrink"))
key("Option+Equal", cmd.resizeFocused("grow"))
key("Option+Slash", cmd.toggleSplit())
key("Option+Comma", cmd.toggleWorkspaceLayout())
key("Command+Shift+F", cmd.toggleFullscreen())
key("Option+Space", cmd.toggleOverview())

-- Disable macOS "hide application" and "hide others".
key("Command+H", function(_ctx) end)
key("Command+Option+H", function(_ctx) end)

-- Service mode (AeroSpace "service"): Option+Shift+A, one key, then back.
local service = wm.keymap.mode("service", { oneShot = true })
key("Option+Shift+A", service)
local function svc(chord: string, action, reads)
    key(chord, action, { mode = "service", reads = reads })
end
svc("R", wm.act.notify("init.luau reloads on save"))
svc("T", cmd.balanceSizes())
svc("F", cmd.toggleFocusedWindowFloating())
svc("Delete", function(ctx)
    for _, w in ctx.workspaceWindows or {} do
        if w.id ~= ctx.windowId then
            wm.dispatch("window", "close", w.id)
        end
    end
end, { "workspaceWindows" })
-- Plain H/J/K/L: a mode key may not repeat a global chord of this script.
for k, dir in { H = "left", J = "down", K = "up", L = "right" } do
    svc(k, cmd.preselect(dir))
end
svc("Up Arrow", cmd.volumeUp())
svc("Down Arrow", cmd.volumeDown())
svc("Shift+Down Arrow", cmd.volumeMute())

-- App rules (AeroSpace on-window-detected): bundle id, layout, workspace.
local rules = {
    { "com.apple.UserNotificationCenter", "float" },
    { "dev.vendicated.vencordinstaller", "float" },
    { "com.apple.ScreenContinuity", "float" },
    { "com.gizmolabs.openwhispr", "float", "0" },
    { "com.herotools.openwispr", "float", "0" },
    { "com.bitwarden.desktop", "float", "0" },
    { "com.apple.LocalAuthentication.UIAgent", "float" },
    { "com.logi.cp-dev-mgr", "float", "1" },
    { "com.nextcloud.desktopclient", "float", "1" },
    { "com.apple.notificationcenterui", "float" },
    { "com.apple.wifi.WifiAgent", "float" },
    { "com.apple.finder", "float" },
    { "com.hnc.Discord", "float", "N" },
    { "com.apple.FaceTime", "float", "N" },
    { "com.apple.reminders", "float" },
    { "com.surteesstudios.Bartender", "float" },
    { "com.wireguard.macos", "float", "S" },
    { "io.tailscale.ipn.macsys", "float", "S" },
    { "ch.protonvpn.mac", "float", "S" },
    { "com.apple.mail", "float" },
    { "com.apple.Siri", "float" },
    { "com.apple.campo", "float" },
    { "com.apple.Notes", "float", "O" },
    { "com.apple.iBooksX", "float", "R" },
    { "com.apple.Preview", "float", "R" },
    { "com.microsoft.VSCode", "float" },
    { "org.gnu.Emacs", "float" },
    { "net.kovidgoyal.kitty", "tile", "T" },
    { "org.mozilla.firefox", "tile", "B" },
    { "app.zen-browser.zen", "tile", "B" },
    { "com.spotify.client", "tile", "M" },
    { "com.tinyspeck.slackmacgap", "tile", "N" },
    { "md.obsidian", "tile", "O" },
    { "com.electron.dockerdesktop", "tile", "S" },
    { "com.sunnysidesoft.virtualtablet.server", "tile", "0" },
    { "com.openai.codex", "tile", "C" },
    { "com.anthropicfordesktop", "tile", "C" },
    { "com.todesktop.230313mzl4w4u92", "tile", "P" },
    { "com.microsoft.Word", "tile", "1" },
}
for _, r in rules do
    -- No id: OmniWM accepts only UUID ids, and the id is optional.
    -- r[3] is the key letter; ws maps it to the numeric workspace name.
    wm.rule({ bundleId = r[1], layout = r[2], assignToWorkspace = r[3] and ws[r[3]] })
end
