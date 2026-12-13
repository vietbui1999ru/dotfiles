-- C-hjkl moves between nvim splits and Herdr panes, the way vim-tmux-navigator does with tmux:
-- move inside nvim first, and when nvim has no split in that direction move the Herdr pane.
--
-- This loads only where Herdr started the terminal: Herdr sets HC_TERMINAL_SOCKET, no TMUX is
-- set, and herdr-app is on PATH. Elsewhere the maps in init.lua and vim-tmux-navigator's own
-- maps stay as they are.
if vim.g.vscode then
	return
end

local socket = vim.env.HC_TERMINAL_SOCKET
if socket == nil or socket == "" then
	return
end
if vim.env.TMUX ~= nil and vim.env.TMUX ~= "" then
	return
end
if vim.fn.executable("herdr-app") ~= 1 then
	return
end

-- Move the window, then ask Herdr to move the pane when nvim had nowhere to go. herdr-app runs
-- without waiting: a key press must not block on a socket.
local function navigate(direction, wincmd)
	return function()
		local before = vim.api.nvim_get_current_win()
		vim.cmd("wincmd " .. wincmd)
		if vim.api.nvim_get_current_win() ~= before then
			return
		end
		local ok, err = pcall(vim.system, { "herdr-app", "do", "pane.go", vim.json.encode({ direction = direction }) })
		if not ok then
			vim.notify("herdr-nav: " .. tostring(err), vim.log.levels.WARN)
		end
	end
end

vim.keymap.set("n", "<C-h>", navigate("left", "h"), { desc = "Go to the left split or Herdr pane" })
vim.keymap.set("n", "<C-j>", navigate("down", "j"), { desc = "Go to the split below or Herdr pane" })
vim.keymap.set("n", "<C-k>", navigate("up", "k"), { desc = "Go to the split above or Herdr pane" })
vim.keymap.set("n", "<C-l>", navigate("right", "l"), { desc = "Go to the right split or Herdr pane" })
