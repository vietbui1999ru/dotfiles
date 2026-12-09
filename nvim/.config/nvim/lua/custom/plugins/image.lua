if vim.g.vscode then
	return
end
-- the kitty backend errors on load without a terminal (headless/piped runs),
-- which would abort the rest of init.lua
if vim.uv.guess_handle(1) ~= "tty" then
	return
end
require("image").setup({
	processor = "magick_cli",
	integrations = {
		markdown = { enabled = false },
	},
})

-- image.nvim writes to whatever get_pane_tty returns, and it does not check
-- the tmux exit code. A tmux error string ("can't find pane: ...") became a
-- file path in the cwd of nvim. Return nil for a non-device result, so the
-- clear goes to stdout.
local tmux = require("image/utils/tmux")
local get_pane_tty = tmux.get_pane_tty
tmux.get_pane_tty = function()
	local tty = get_pane_tty()
	if tty and tty:match("^/dev/") then
		return tty
	end
end
