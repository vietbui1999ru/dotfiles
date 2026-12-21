# OmniWM

OmniWM replaces AeroSpace on macOS. The keys below come from the live `~/.aerospace.toml`. The repo copy `aerospace/.aerospace.toml` is older and uses other keys.

## Files

| File | Purpose |
|---|---|
| `init.luau` | Keymaps, the service mode and app rules. You edit it by hand. OmniWM reloads it on save. |
| `settings.luau` | Workspaces, gaps, borders and one shortcut for each action. The Settings window also writes this file. |
| `shell/shell.luau` | The bar: widget lanes, height and fill. |
| `shell/themes/sketchy.luau` | The bar palette, copied from the old sketchybar colors. |

A chord in `init.luau` wins over the same chord in `settings.luau`. If `init.luau` has an error, OmniWM shows a notice with the line number. An error rejects the whole file, so no key from it works.

OmniWM keeps only workspaces whose `name` is a positive integer. It drops other names without a notice. `settings.luau` therefore names the workspaces 1 to 13 and sets the letter as `displayName`. The `ws` table in `init.luau` maps each key to its number. If you add a workspace, update both files.

| Key | 1 | 2 | 3 | B | C | M | N | O | P | R | S | T | 0 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Name | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 |

The files are stow links into dotfiles. If an edit does not take effect, quit and start OmniWM again.

The bar is full width over the menu bar. In this mode, OmniWM hides the macOS menu bar, so only one bar shows.

## Keys from AeroSpace

Option is the main modifier, as in AeroSpace.

| Key | Action |
|---|---|
| Option+H/J/K/L | Focus the window to the left, down, up or right |
| Option+Shift+H/J/K/L | Move the window left, down, up or right |
| Option+0, 1, 2, 3, B, C, M, N, O, P, R, S, T | Go to that workspace |
| Option+Shift+(same keys) | Send the window to that workspace (T also follows it) |
| Option+Tab | Go to the previous workspace (back and forth) |
| Option+[ and Option+] | Go to the previous or next workspace |
| Option+Shift+[ and Option+Shift+] | Take the window to the previous or next workspace |
| Option+Control+H/L | Focus the previous or next monitor |
| Option+Control+Tab | Focus the next monitor |
| Option+Control+Shift+H/L | Move the window to the left or right monitor |
| Option+Control+Shift+Tab | Move the window to the next monitor |
| Option+Shift+Tab | Move the workspace to the next monitor |
| Option+Minus and Option+Equal | Shrink or grow the window |
| Option+/ | Toggle the split direction |
| Option+, | Toggle the workspace layout (Dwindle and Niri) |
| Command+Shift+F | Toggle fullscreen |
| Option+Space | Overview of all windows (new, not from AeroSpace) |
| Command+H, Command+Option+H | Disabled (macOS hide) |

## Service mode

Press Option+Shift+A, then press one key. The mode ends after that key. Press Escape to cancel.

| Key | Action |
|---|---|
| R | Show a reminder that `init.luau` reloads on save |
| T | Balance the window sizes |
| F | Toggle float for the window |
| Delete | Close all other windows on the workspace |
| H/J/K/L | Preselect the side for the next window |
| Up, Down | Volume up or down |
| Shift+Down | Mute |

## OmniWM keys to learn

| Key | Action |
|---|---|
| Control+Option+Space | Command palette: windows, apps, commands and files |
| Option+Grave | Quake terminal (kitty drops down) |
| Option+Return | Toggle OmniWM fullscreen |
| Control+Command+Tab | Focus the next monitor |
| Control+Command+Grave | Focus the last monitor |
| Control+Option+M | Open the app menu at the pointer |
| Option+Period | Cycle the window size presets |
| Option+Command+Z | Undo the last layout change |
| Option+Shift+Command+Z | Redo |

Your Option+Shift keys hide these defaults: Balance (B), Raise floating (R), Overview (O) and Toggle layout (L). Use Option+Space for Overview, service mode T for Balance, and the command palette for the others.

Your Option keys also hide these defaults: Focus previous window (Option+Tab), Tabbed column (Option+T), size presets back (Option+Comma) and the default resize keys (Option+Minus, Option+Equal). Option+letter no longer types special characters such as ø or †.

## Install

1. Quit AeroSpace. It no longer starts at login.
2. Back up `~/.config/omniwm/settings.luau` and `~/.config/omniwm/shell/shell.luau`.
3. Remove those two files.
4. Run `stow -d ~/dotfiles -t ~ omniwm`.
5. In OmniWM Settings, turn on Start at Login.
6. Give OmniWM the Input Monitoring permission. The service mode needs it.
7. Install the Vitreus style in OmniWM (Settings, Styles). `shell.luau` uses its `vitreus` profile. The style is not in dotfiles: OmniWM installs it from `github:OmniNull/OmniWM@v0.9.6` into `~/.config/omniwm/shell/vitreus/`.
