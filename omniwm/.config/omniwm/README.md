# OmniWM

OmniWM replaces AeroSpace on macOS. The keys below keep the AeroSpace layout.

## Files

| File | Purpose |
|---|---|
| `init.luau` | Keymaps, the service mode and app rules. You edit it by hand. OmniWM reloads it on save. |
| `settings.luau` | Workspaces, gaps, borders and one shortcut for each action. The Settings window also writes this file. |
| `shell/shell.luau` | The bar: widget lanes, height and fill. |
| `shell/themes/sketchy.luau` | The bar palette, copied from the old sketchybar colors. |

A chord in `init.luau` wins over the same chord in `settings.luau`. If `init.luau` has an error, OmniWM shows a notice with the line number.

## Keys from AeroSpace

`Hyper` is Control+Option+Shift+Command.

| Key | Action |
|---|---|
| Hyper+H/J/K/L | Focus the window to the left, down, up or right |
| Option+Shift+H/J/K/L | Move the window left, down, up or right |
| Hyper+0, 1, 2, 3, B, C, M, N, O, P, R, S, T | Go to that workspace |
| Option+Shift+(same keys) | Send the window to that workspace (T also follows it) |
| Hyper+Tab | Go to the previous workspace (back and forth) |
| Hyper+[ and Hyper+] | Go to the previous or next workspace |
| Option+Shift+[ and Option+Shift+] | Take the window to the previous or next workspace |
| Option+Control+Shift+H/L | Move the window to the left or right monitor |
| Option+Control+Shift+Tab | Move the window to the next monitor |
| Option+Shift+Tab | Move the workspace to the next monitor |
| Hyper+Minus and Hyper+Equal | Shrink or grow the window |
| Hyper+/ | Toggle the split direction |
| Hyper+, | Toggle the workspace layout (Dwindle and Niri) |
| Command+Shift+F | Toggle fullscreen |
| Hyper+Space | Overview of all windows |
| Command+H, Command+Option+H | Disabled (macOS hide) |

## Service mode

Press Option+Shift+A, then press one key. The mode ends after that key. Press Escape to cancel.

| Key | Action |
|---|---|
| R | Show a reminder that `init.luau` reloads on save |
| T | Balance the window sizes |
| F | Toggle float for the window |
| Delete | Close all other windows on the workspace |
| Option+Shift+H/J/K/L | Preselect the side for the next window |
| Up, Down | Volume up or down |
| Shift+Down | Mute |

## OmniWM keys to learn

| Key | Action |
|---|---|
| Control+Option+Space | Command palette: windows, apps, commands and files |
| Option+Grave | Quake terminal (kitty drops down) |
| Option+Return | Toggle OmniWM fullscreen |
| Option+Tab | Focus the previous window |
| Control+Command+Tab | Focus the next monitor |
| Control+Command+Grave | Focus the last monitor |
| Control+Option+M | Open the app menu at the pointer |
| Option+Period, Option+Comma | Cycle the window size presets |
| Option+Command+Z | Undo the last layout change |
| Option+Shift+Command+Z | Redo |
| Option+T | Tabbed column (Niri layout only) |

Your Option+Shift keys hide these defaults: Balance (B), Raise floating (R), Overview (O) and Toggle layout (L). Use Hyper+Space for Overview, service mode T for Balance, and the command palette for the others.

## Install

1. Quit AeroSpace. It no longer starts at login.
2. Back up `~/.config/omniwm/settings.luau` and `~/.config/omniwm/shell/shell.luau`.
3. Remove those two files.
4. Run `stow -d ~/dotfiles -t ~ omniwm`.
5. In OmniWM Settings, turn on Start at Login.
6. Give OmniWM the Input Monitoring permission. The service mode needs it.
