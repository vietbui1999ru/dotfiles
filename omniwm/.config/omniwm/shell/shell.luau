-- OmniShell bar, styled after the old sketchybar (items order and palette).
-- Built-in widgets only. Theme file: themes/sketchy.luau.
return {
    profiles = {
        default = {
            theme = "sketchy",
            leading = { "workspaces", "active-window" },
            center = {},
            trailing = { "media", "volume", "wifi", "battery", "clock" },
            priority = { "workspaces", "clock", "battery", "active-window", "volume", "wifi", "media" },
            workspaceBar = {
                height = 40,
                barFill = "surface/0.88",
                barBorder = "border",
                showItemBackgrounds = true,
                showAccentHighlights = true,
                showLabels = true,
            },
        },
    },
}
