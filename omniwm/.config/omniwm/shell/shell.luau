-- OmniShell bar, styled after the old sketchybar (items order and palette).
-- Built-in widgets only. Theme file: themes/sketchy.luau.
return {
    profiles = {
        default = {
            theme = "gruvbox",
            leading = { "workspaces", "active-window" },
            center = {},
            trailing = { "media", "volume", "wifi", "battery", "bluetooth", "control-center", "clock", },
            priority = { "workspaces", "clock", "battery", "bluetooth", "wifi", "active-window", "control-center", "volume", "media", "hidden-bar", },
            workspaceBar = {
                height = 40,
                barFill = "surface/0.88",
                barBorder = "border",
                showItemBackgrounds = true,
                showAccentHighlights = true,
                showLabels = true,
            },
            island = {
                displays = "main",
                fullscreen = "hide",
            },
            monitorBarOverrides = {
                {
                    fullWidth = true,
                    id = "8DC55F02-CE52-4F6A-B60C-27D73F3EB481",
                    monitorDisplayUUID = "37D8832A-2D66-02CA-B9F7-8F30A301B230",
                    monitorName = "Built-in Retina Display",
                    position = "overlappingMenuBar",
                    windowLevel = "floating",
                    fullWidthNotchMode = "splitAroundNotch",
                    height = 30,
                    backgroundOpacity = 0,
                    inactiveIconOpacity = 0.1,
                    showItemBackgrounds = true,
                    showAccentHighlights = true,
                    yOffset = -5,
                    showFloatingWindows = true,
                    hideEmptyWorkspaces = true,
                    notchActiveZoneWidth = 140,
                    notchMode = "splitActiveRight",
                    solidBlackBackground = false,
                    transparentBackground = true,
                    autoHide = false,
                },
            },
            widgets = {
                ["battery-details"] = {
                    percent = "inside",
                },
                workspaces = {
                    hideInactiveIcons = true,
                    indicator = "pills",
                    occupiedBackground = true,
                    showColumnGroups = true,
                    compact = false,
                },
                clock = {
                    icon = false,
                },
                ["active-window"] = {
                    maxWidth = 220.0,
                },
                volume = {
                    step = 5.5,
                },
            },
        },
        vitreus = {
            widgets = {
                vitreus = {
                    size = 0.7,
                    dockOverlap = false,
                    layout = "island",
                    bl = 0.5,
                },
            },
            island = {
                displays = "main",
            },
            workspaceBar = {
                fullWidth = true,
                windowLevel = "floating",
                fullWidthNotchMode = "splitAroundNotch",
                reserveLayoutSpace = true,
                inactiveIconOpacity = 0.2,
                height = 20,
                backgroundOpacity = 0,
                showAccentHighlights = false,
                solidBlackBackground = false,
                notificationBadges = "dot",
                showLabels = true,
                showFloatingWindows = true,
                hideEmptyWorkspaces = true,
                autoHide = false,
                hideInNativeFullscreen = true,
            },
            center = {},
            leading = {},
            trailing = {
            },
        },
    },
    profile = "default",
}
