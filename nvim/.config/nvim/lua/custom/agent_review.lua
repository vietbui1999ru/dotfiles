if vim.g.vscode then
	return
end

local M = { current = nil, notes = {}, verbose = false }

local function vlog(fmt, ...)
	if M.verbose then
		vim.notify("[agent-review] " .. fmt:format(...), vim.log.levels.DEBUG)
	end
end
-- UUID v4: 8-4-4-4-12 hex groups; version nibble 4; variant nibble 8/9/a/b.
local UUID = "^%x%x%x%x%x%x%x%x%-%x%x%x%x%-4%x%x%x%-[89aAbB]%x%x%x%-%x%x%x%x%x%x%x%x%x%x%x%x$"
-- 40-char lowercase-or-uppercase hex hash (git object id).
local HASH = "^%x+$"
local HASH_LEN = 40

local function root()
	local buf = vim.api.nvim_buf_get_name(0)
	local cwd = vim.fn.getcwd()
	if buf ~= "" then
		local dir = vim.fn.fnamemodify(buf, ":h")
		local real = vim.uv.fs_realpath(dir)
		if real then
			cwd = real
		end
	end
	local result = vim.system({ "git", "rev-parse", "--show-toplevel" }, { cwd = cwd, text = true }):wait()
	assert(result.code == 0, result.stderr)
	return vim.trim(result.stdout)
end

local function valid_id(value)
	return type(value) == "string" and value:match(UUID) ~= nil
end
local function valid_hash(value)
	return type(value) == "string" and #value == HASH_LEN and value:match(HASH) ~= nil
end

local function review_dir(repo)
	return repo .. "/.pi/agent-review"
end

local function git(repo, args, opts)
	opts = opts or {}
	opts.cwd = repo
	opts.text = true
	local result = vim.system(vim.list_extend({ "git" }, args), opts):wait()
	assert(result.code == 0, result.stderr ~= "" and result.stderr or "git failed")
	return vim.trim(result.stdout)
end

-- Like git(), but preserves trailing newlines (patch output must keep its
-- final newline; trimming it corrupts the record).
local function git_raw(repo, args, opts)
	opts = opts or {}
	opts.cwd = repo
	opts.text = true
	local result = vim.system(vim.list_extend({ "git" }, args), opts):wait()
	assert(result.code == 0, result.stderr ~= "" and result.stderr or "git failed")
	return result.stdout
end

local function snapshot(repo, label)
	-- Absolute in a linked worktree. Joined onto `repo` it named no file, the seed
	-- copy was skipped, and an empty index dropped unpopulated submodule gitlinks,
	-- so the final tree never matched Pi's and Pi rejected the decision.
	local index = git(repo, { "rev-parse", "--git-path", "index" })
	if index:sub(1, 1) ~= "/" then
		index = vim.fs.joinpath(repo, index)
	end
	index = vim.fs.normalize(index)
	local temp = vim.fn.tempname() .. ".index"
	if vim.uv.fs_stat(index) then
		assert(vim.uv.fs_copyfile(index, temp))
	end
	local env = vim.tbl_extend("force", vim.fn.environ(), { GIT_INDEX_FILE = temp })
	local ok, result = pcall(function()
		-- Add everything, then drop Pi's own state from the scratch index. The
		-- whole of `.pi/` goes, not just the review's directory: Pi rewrites
		-- session bookkeeping there during every run, and a narrower exclusion
		-- makes the reviewer's final snapshot disagree with the extension's.
		--
		-- The obvious `:(exclude)` pathspec cannot be used: git fails the whole
		-- `add` when an exclude pathspec names an ignored path that exists on
		-- disk, and the spec tells every repo to ignore exactly these paths.
		git(repo, { "add", "-A", "--", "." }, { env = env })
		git(repo, { "rm", "-r", "--cached", "--quiet", "--ignore-unmatch", "--", ".pi" }, { env = env })
		local tree = git(repo, { "write-tree" }, { env = env })
		local commit = git(repo, { "commit-tree", tree, "-m", label }, { env = env })
		return { commit = commit, tree = tree }
	end)
	vim.fn.delete(temp)
	if not ok then
		error(result)
	end
	return result
end

local function read_json(path)
	local ok, lines = pcall(vim.fn.readfile, path)
	if not ok then
		return nil
	end
	local decoded, value = pcall(vim.json.decode, table.concat(lines, "\n"))
	return decoded and value or nil
end

local function atomic_json(path, value)
	vim.fn.mkdir(vim.fn.fnamemodify(path, ":h"), "p")
	local temp = path .. "." .. vim.fn.sha256(tostring(vim.uv.hrtime())):sub(1, 8) .. ".tmp"
	vim.fn.writefile({ vim.json.encode(value) }, temp)
	assert(vim.uv.fs_rename(temp, path))
end

local function pending(repo)
	local files = vim.fn.globpath(review_dir(repo) .. "/pending", "*.json", false, true)
	local valid = {}
	for _, file in ipairs(files) do
		local id = vim.fn.fnamemodify(file, ":t:r")
		local record = valid_id(id) and read_json(file) or nil
		if
			record
			and record.runId == id
			and valid_hash(record.base)
			and valid_hash(record["end"])
			and valid_hash(record.baseTree)
			and valid_hash(record.endTree)
		then
			table.insert(valid, { path = file, record = record })
		end
	end
	table.sort(valid, function(a, b)
		return a.record.startedAt < b.record.startedAt
	end)
	return valid
end

-- Reviews are stored per worktree (<worktree>/.pi/agent-review), so from the main
-- checkout, or a sibling worktree, the current repo can have none while an agent's
-- worktree has one waiting. Pick the oldest pending review across all of this
-- repo's worktrees, as pending() already does within one, and make its worktree
-- this tab's directory so diffview, gitsigns and root() all resolve there.
local function locate(repo)
	if #pending(repo) > 0 then
		return repo
	end
	local best, best_at = nil, nil
	local out = vim.system({ "git", "worktree", "list", "--porcelain" }, { cwd = repo, text = true }):wait()
	local trees = { repo }
	for path in (out.stdout or ""):gmatch("worktree ([^\n]+)") do
		if path ~= repo then
			table.insert(trees, path)
		end
	end
	for _, tree in ipairs(trees) do
		local first = pending(tree)[1]
		if first and (not best_at or first.record.startedAt < best_at) then
			best, best_at = tree, first.record.startedAt
		end
	end
	if not best then
		return repo
	end
	vim.cmd.tcd(vim.fn.fnameescape(best))
	vim.notify("Agent review is in worktree " .. best .. "; switched this tab's directory there")
	return best
end

-- Resolve the repo-root-relative path of the file under the cursor.
-- Diffview buffer names look like diffview:///abs/.git/<rev>/path or
-- diffview:///abs/.git/<rev>/WORKTREE/path; the revision marker separates
-- the git directory from the repo-relative file path.
local function real_file(repo)
	local name = vim.api.nvim_buf_get_name(0)
	if name:match("^diffview://") then
		local path = name:gsub("^diffview://", "")
		local hash_marker = "/" .. string.rep("%x", 40) .. "/(.+)$"
		local rel = path:match(hash_marker)
		if rel then
			return rel
		end
		for _, marker in ipairs({ "/LOCAL/", "/WORKTREE/", "/local/" }) do
			local i = path:find(marker, 1, true)
			if i then
				return path:sub(i + #marker)
			end
		end
		error("Could not resolve repo-relative path from diffview buffer: " .. name)
	end
	local absolute = vim.fs.normalize(name)
	local real_abs = vim.uv.fs_realpath(absolute) or absolute
	local real_repo = vim.uv.fs_realpath(repo) or repo
	local prefix = real_repo .. "/"
	if real_abs:sub(1, #prefix) ~= prefix then
		error("Buffer path " .. real_abs .. " is not inside repo " .. real_repo)
	end
	return real_abs:sub(#prefix + 1)
end

local function in_panel(name)
	return name:match("^diffview://") ~= nil and name:match("DiffviewFilePanel$") ~= nil
end

-- The repo-relative path of the file the reviewer is pointing at, whether the
-- cursor is in a real buffer, a diffview diff pane, or the file panel.
--
-- In the panel, ask the panel: get_item_at_cursor() reads the cursor out of the
-- panel's own window id, so it holds however focus is reported. The two obvious
-- alternatives are both wrong. panel.cur_file is whichever file is *open* in the
-- diff, updated only by set_file, next_file, prev_file and the staging actions.
-- view:infer_cur_file() means well, but falls back to that same open file
-- whenever panel:is_focused() is false — observed live, and it silently names
-- the wrong path.
function M.cursor_file(repo)
	local name = vim.api.nvim_buf_get_name(0)
	if in_panel(name) then
		local ok, lib = pcall(require, "diffview.lib")
		local view = ok and lib.get_current_view() or nil
		local panel = view and view.panel
		local item = panel and panel.get_item_at_cursor and panel:get_item_at_cursor()
		-- Directory nodes carry `collapsed`; they name no single file.
		if item and type(item.collapsed) == "boolean" then
			return nil
		end
		return item and item.path or nil
	end
	local resolved, path = pcall(real_file, repo)
	return resolved and path or nil
end

-- The repo-relative paths the run touched, in record order.
function M.paths(record)
	local paths = {}
	for _, item in ipairs(record.files or {}) do
		if type(item.file) == "string" then
			table.insert(paths, item.file)
		end
	end
	return paths
end

-- Files in the run that cannot be rejected with reset_hunk, because the base
-- tree has no version of them to revert to.
function M.unrejectable(repo, record)
	local in_base = {}
	for _, path in
		ipairs(vim.split(git(repo, { "ls-tree", "-r", "--name-only", record.base }), "\n", { trimempty = true }))
	do
		in_base[path] = true
	end
	local added = {}
	for _, item in ipairs(record.files or {}) do
		if type(item.file) == "string" and not in_base[item.file] then
			table.insert(added, item.file)
		end
	end
	return added
end

-- The CLI lives in the same dotfiles checkout as this module (stow links it in).
local here = vim.uv.fs_realpath(debug.getinfo(1, "S").source:sub(2)) or ""
M.cli = (here:gsub("nvim/%.config/nvim/lua/custom/agent_review%.lua$", "GenAI/scripts/agent-review"))

-- Every pending review in this repo's worktrees, from `agent-review list --all --json`
-- (the single source of cross-worktree discovery), or nil when the CLI fails.
local function list_all(repo)
	local ok, r = pcall(function()
		return vim.system({ M.cli, "list", "--all", "--json" }, { cwd = repo, text = true }):wait()
	end)
	if not ok or r.code ~= 0 then
		return nil
	end
	local decoded, entries = pcall(vim.json.decode, r.stdout)
	return decoded and type(entries) == "table" and entries or nil
end

local function label(e)
	local name = (e.name ~= "" and e.name) or "-"
	local where = e.orphan and "(no worktree)" or ("%s [%s]"):format(e.owner, e.branch ~= "" and e.branch or "detached")
	local tags = (e.landed and "  [landed]" or "") .. (e.processing and "  [processing]" or "")
		.. (e.orphan and ("  [orphan: agent-review skip %s]"):format(e.runId) or "")
	return ("%s  %s  %s  %s%s"):format(name, e.runId:sub(1, 8), where, e.startedAt, tags)
end

-- Pick the review to open and call done(repo, runId). One review that has not
-- landed opens directly; anything else goes through a picker, oldest first.
-- Orphans and reviews Pi is processing are listed but cannot be opened.
local function choose(repo, done)
	local entries = list_all(repo)
	if not entries then
		vim.notify("agent-review CLI unavailable; checking this checkout only", vim.log.levels.WARN)
		return done(locate(repo), nil)
	end
	local openable = vim.tbl_filter(function(e) return not e.orphan and not e.processing end, entries)
	local fresh = vim.tbl_filter(function(e) return not e.landed end, openable)
	local function go(e)
		if e.owner ~= repo then
			vim.cmd.tcd(vim.fn.fnameescape(e.owner))
			vim.notify("Agent review is in worktree " .. e.owner .. "; switched this tab's directory there")
		end
		done(e.owner, e.runId)
	end
	if #openable == 0 then
		return done(repo, nil)
	elseif #fresh == 1 then
		return go(fresh[1])
	elseif #openable == 1 then
		return go(openable[1])
	end
	vim.ui.select(entries, { prompt = "Agent review", format_item = label }, function(e)
		if not e then
			return
		elseif e.orphan or e.processing then
			return vim.notify("That review cannot be opened: " .. label(e), vim.log.levels.WARN)
		end
		go(e)
	end)
end

function M.open()
	local ok, err = pcall(choose, root(), function(repo, run_id)
		M.open_in(repo, run_id)
	end)
	if not ok then
		vim.notify("AgentReview failed: " .. tostring(err), vim.log.levels.ERROR)
	end
end

function M.open_in(repo, run_id)
	local ok, err = pcall(function()
		local entry = pending(repo)[1]
		for _, candidate in ipairs(pending(repo)) do
			if candidate.record.runId == run_id then
				entry = candidate
			end
		end
		if not entry then
			return vim.notify("No pending agent review", vim.log.levels.INFO)
		end
		local record = entry.record
		assert(valid_hash(record.base), "invalid base in pending record")
		M.current, M.notes = record, {}
		M.reset_layout()
		vlog("opened review %s with base %s", record.runId, record.base)
		-- Scope the view to the files this run touched. Unscoped, diffview shows
		-- every difference between the base and the working tree, so the panel
		-- lists files the agent never touched — and a reviewer can spend the whole
		-- review working on one of them, rejecting somebody else's work.
		local paths = M.paths(record)
		local args = { record.base }
		if #paths > 0 then
			table.insert(args, "--")
			vim.list_extend(args, paths)
		end
		require("diffview").open(args)
		require("gitsigns").change_base(record.base, true)
		vim.notify(
			("Reviewing %d file(s): %s. Accept: leave the hunk. Reject: :AgentReviewReject. Edit normally."):format(
				#paths,
				table.concat(paths, ", ")
			)
		)
		-- A file the run created has no version in the base, so gitsigns has no
		-- hunk to reset — and on an untracked file it does not attach at all
		-- (attach_to_untracked defaults to false), so reset_hunk returns silently.
		-- Deleting the file is the rejection: the base has no such path, so the
		-- final snapshot records its absence.
		local added = M.unrejectable(repo, record)
		if #added > 0 then
			vim.notify(
				("Agent review: %s %s new. Reject by deleting the file; :Gitsigns reset_hunk cannot revert a file with no base version."):format(
					table.concat(added, ", "),
					#added == 1 and "is" or "are"
				),
				vim.log.levels.WARN
			)
		end
	end)
	if not ok then
		vim.notify("AgentReview failed: " .. tostring(err), vim.log.levels.ERROR)
	end
end

-- Reject a whole file: restore the base version, or delete the file if the base
-- has none. This is deliberately independent of gitsigns, which attaches to
-- neither untracked files nor diffview's virtual buffers, and whose reset_hunk
-- returns silently when it cannot act. `path` defaults to the file under the
-- cursor, in a real buffer or in the diffview panel.
-- Has `path` changed since the run ended? Compare object ids rather than using
-- `git diff`, which ignores untracked files and would call a new file unchanged.
-- A missing file on either side counts as a difference.
local function changed_since(repo, tree, path)
	local recorded = vim.system({ "git", "rev-parse", "--verify", "--quiet", tree .. ":" .. path }, { cwd = repo, text = true }):wait()
	local on_disk = vim.uv.fs_stat(repo .. "/" .. path)
		and vim.system({ "git", "hash-object", "--", repo .. "/" .. path }, { cwd = repo, text = true }):wait()
	if recorded.code ~= 0 or not on_disk or on_disk.code ~= 0 then
		return not (recorded.code ~= 0 and not on_disk)
	end
	return vim.trim(recorded.stdout) ~= vim.trim(on_disk.stdout)
end

-- Restore one reviewed file to its base version (or delete it if the base has
-- none). Raises on failure and returns the message to show; M.reject and
-- M.reject_all both build on it.
local function reject_file(repo, record, path, force)
	local reviewed = false
	for _, item in ipairs(M.paths(record)) do
		if item == path then
			reviewed = true
		end
	end
	assert(reviewed, path .. " is not part of this review")
	-- Rejecting restores the whole file, so anything written into it since the
	-- run ended goes too — and that is usually the reviewer's own work, not
	-- the agent's. Refuse rather than discard it silently.
	assert(
		force or not changed_since(repo, record.endTree, path),
		path .. " changed after the run ended; rejecting would discard those edits. :AgentReviewReject! " .. path .. " to override"
	)
	local absolute = repo .. "/" .. path
	local in_base = vim.system({ "git", "cat-file", "-e", record.base .. ":" .. path }, { cwd = repo }):wait()
	if in_base.code == 0 then
		local content = git_raw(repo, { "show", record.base .. ":" .. path })
		vim.fn.mkdir(vim.fn.fnamemodify(absolute, ":h"), "p")
		assert(
			vim.fn.writefile(vim.split(content, "\n", { plain = true }), absolute, "b") == 0,
			"could not write " .. path
		)
		return "Rejected " .. path .. ": restored the base version."
	end
	assert(vim.fn.delete(absolute) == 0, "could not delete " .. path)
	return "Rejected " .. path .. ": the run created it, so it was deleted."
end

function M.reject(path, force)
	local ok, err = pcall(function()
		assert(M.current, "Open :AgentReview first")
		local repo, record = root(), M.current
		path = path and path ~= "" and path or M.cursor_file(repo)
		assert(path, "No file under the cursor. Pass a path: :AgentReviewReject <file>")
		vim.notify(reject_file(repo, record, path, force))
		vim.cmd.checktime()
	end)
	if not ok then
		vim.notify("AgentReviewReject failed: " .. tostring(err), vim.log.levels.ERROR)
	end
end

function M.note()
	if not M.current then
		return vim.notify("Open :AgentReview first", vim.log.levels.WARN)
	end
	local repo = root()
	vim.ui.input({ prompt = "Agent review note: " }, function(note)
		local ok, err = pcall(function()
			if not note or note == "" then
				return
			end
			local name = vim.api.nvim_buf_get_name(0)
			local file, line
			if in_panel(name) then
				file = M.cursor_file(repo)
				-- A panel entry names a file, not a position in it.
				line = 0
			else
				file = real_file(repo)
				line = vim.fn.line(".")
			end
			if not file then
				error("Could not determine the file for the note. Move the cursor to a file diff pane.")
			end
			table.insert(M.notes, { file = file, line = line, note = note })
			vlog("note added to %s:%d", file, line)
		end)
		if not ok then
			vim.notify("AgentReviewNote failed: " .. tostring(err), vim.log.levels.ERROR)
		end
	end)
end

function M.done()
	local ok, err = pcall(function()
		assert(M.current, "Open :AgentReview first")
		local repo, record = root(), M.current
		assert(
			valid_id(record.runId) and valid_hash(record.endTree) and valid_hash(record.base),
			"invalid pending record"
		)
		local final = snapshot(repo, "agent-review-final")
		-- Scope the diff to the files this run touched. The working tree is shared:
		-- another session, or you in a second window, may have edited something
		-- unrelated since the run ended, and that work is not part of this decision.
		-- Without the pathspec it lands in the patch the agent is told to read,
		-- while every reviewed file still reports "accepted".
		local paths = {}
		for _, item in ipairs(record.files or {}) do
			if type(item.file) == "string" then
				table.insert(paths, item.file)
			end
		end
		local patch, changed = "", {}
		if #paths > 0 then
			patch = git_raw(repo, vim.list_extend({ "diff", record.endTree, final.tree, "--" }, vim.deepcopy(paths)))
			vlog("computed patch: %d bytes across %d paths", #patch, #paths)
			local names = git(
				repo,
				vim.list_extend({ "diff", "--name-only", record.endTree, final.tree, "--" }, vim.deepcopy(paths))
			)
			for _, file in ipairs(vim.split(names, "\n", { trimempty = true })) do
				changed[file] = true
			end
		end
		local files = {}
		for _, item in ipairs(record.files or {}) do
			table.insert(files, { file = item.file, status = changed[item.file] and "changed" or "accepted" })
		end
		atomic_json(review_dir(repo) .. "/decisions/" .. record.runId .. ".json", {
			runId = record.runId,
			endTree = record.endTree,
			finalTree = final.tree,
			files = files,
			notes = M.notes,
			patch = patch,
		})
		M.reset_layout()
		require("diffview").close()
		require("gitsigns").reset_base(true)
		M.current, M.notes = nil, {}
		-- An all-accepted decision is legitimate, but it is also what a rejection
		-- that never landed looks like: :Gitsigns reset_hunk is a silent no-op on
		-- any buffer gitsigns is not attached to, which includes the file panel and
		-- the base side of the diff. Say so, rather than reporting plain success
		-- and letting the agent keep changes you meant to throw away.
		if patch == "" then
			vim.notify(
				"Agent review: nothing was rejected or edited; recorded an all-accepted decision. "
					.. "To reject a hunk, run :Gitsigns reset_hunk from the working-tree side of the diff.",
				vim.log.levels.WARN
			)
		else
			vim.notify("Agent review decision recorded; Pi will validate and clear pending")
		end
	end)
	if not ok then
		vim.notify("AgentReviewDone failed: " .. tostring(err), vim.log.levels.ERROR)
	end
end

-- Put `path` back to its version in the run's end tree: write it back, or
-- delete it if the run's end tree has none.
local function restore_end(repo, record, path)
	local absolute = repo .. "/" .. path
	local in_end = vim.system({ "git", "cat-file", "-e", record.endTree .. ":" .. path }, { cwd = repo }):wait()
	if in_end.code == 0 then
		local content = git_raw(repo, { "show", record.endTree .. ":" .. path })
		vim.fn.mkdir(vim.fn.fnamemodify(absolute, ":h"), "p")
		assert(
			vim.fn.writefile(vim.split(content, "\n", { plain = true }), absolute, "b") == 0,
			"could not write " .. path
		)
	else
		assert(vim.fn.delete(absolute) == 0, "could not delete " .. path)
	end
end

-- Is a loaded buffer holding unsaved edits to repo/path? Compare real paths
-- over nvim_list_bufs; bufnr() would treat its argument as a pattern.
local function has_unsaved(repo, path)
	local target = vim.fs.normalize((vim.uv.fs_realpath(repo) or repo) .. "/" .. path)
	for _, buf in ipairs(vim.api.nvim_list_bufs()) do
		if vim.api.nvim_buf_is_loaded(buf) and vim.bo[buf].modified then
			local name = vim.api.nvim_buf_get_name(buf)
			if name ~= "" and (vim.uv.fs_realpath(name) or vim.fs.normalize(name)) == target then
				return true
			end
		end
	end
	return false
end

-- Reject every file of the review at once and record the decision. All or
-- nothing, and it fails closed: if no decision lands, Pi stays blocked.
-- `force` is never used: edits made after the run are usually the reviewer's
-- own, and :AgentReviewReject! <file> is the deliberate per-file override.
--
-- Known limits (not fixed here): mode bits and symlinks are not restored;
-- renames lose the old path (a separate fix in the Pi extension); behaviour of
-- a remote-send while a prompt is showing is unverified.
function M.reject_all(run_id)
	local ok, err = pcall(function()
		if run_id == "" then
			run_id = nil
		end
		assert(run_id == nil or valid_id(run_id), "invalid run id: " .. tostring(run_id))
		local function mismatch()
			return ("review %s is open, not %s; nothing was rejected"):format(M.current.runId, run_id)
		end
		if M.current then
			assert(run_id == nil or M.current.runId == run_id, run_id and mismatch())
		else
			M.open()
			assert(M.current, "No pending agent review")
			assert(run_id == nil or M.current.runId == run_id, run_id and mismatch())
		end
		local record = M.current
		local repo = root()
		local found = false
		for _, entry in ipairs(pending(repo)) do
			if entry.record.runId == record.runId then
				found = true
			end
		end
		assert(found, ("the current buffer is not in review %s's repo; nothing was rejected"):format(record.runId))
		local paths = M.paths(record)
		assert(#paths > 0, "nothing to reject")
		local blocked = {}
		for _, p in ipairs(paths) do
			if changed_since(repo, record.endTree, p) or has_unsaved(repo, p) then
				table.insert(blocked, p)
			end
		end
		assert(
			#blocked == 0,
			table.concat(blocked, ", ")
				.. " changed after the run ended or have unsaved edits; nothing was rejected. "
				.. "Reject them one at a time with :AgentReviewReject! <file>"
		)
		local done = {}
		for _, p in ipairs(paths) do
			local rejected, e = pcall(reject_file, repo, record, p, true)
			if not rejected then
				-- p itself may be half-written; roll it back too unless it still
				-- matches the run's end version. A comparison error counts as "differs".
				local rollback = vim.list_slice(done)
				local ok_cmp, differs = pcall(changed_since, repo, record.endTree, p)
				if not ok_cmp or differs then
					table.insert(rollback, p)
				end
				local stuck = {}
				for _, d in ipairs(rollback) do
					local restored, re = pcall(restore_end, repo, record, d)
					if not restored then
						table.insert(stuck, d .. " (" .. tostring(re) .. ")")
					end
				end
				if #stuck > 0 then
					error(
						("rejecting %s failed: %s. Could not restore: %s; review left open, no decision recorded"):format(
							p,
							tostring(e),
							table.concat(stuck, ", ")
						)
					)
				end
				error(
					("rejecting %s failed: %s. Restored the run's version of %d file(s) already rejected; no decision recorded"):format(
						p,
						tostring(e),
						#rollback
					)
				)
			end
			table.insert(done, p)
		end
		vim.cmd.checktime()
		M.done()
		assert(not M.current, "files were rejected but the decision was not recorded; run :AgentReviewDone")
	end)
	if not ok then
		vim.notify("AgentReviewRejectAll failed: " .. tostring(err), vim.log.levels.ERROR)
	end
end

-- Report the state the review actually depends on. Everything goes through one
-- vim.notify so it survives in :messages and in noice's log, unlike a bare
-- print() in the cmdline, which a redraw can wipe before you read it.
function M.debug()
	local lines = {}
	local function add(label, value)
		table.insert(lines, label .. ": " .. tostring(value))
	end
	add("buffer", vim.api.nvim_buf_get_name(0))
	local ok_gs, gs = pcall(require, "gitsigns")
	local hunks = ok_gs and gs.get_hunks() or nil
	add("gitsigns attached", hunks ~= nil)
	if hunks then
		add("hunks in this buffer", #hunks)
	end
	local ok_dv, lib = pcall(require, "diffview.lib")
	local view = ok_dv and lib.get_current_view() or nil
	if view and view.panel then
		local item = view.panel.get_item_at_cursor and view.panel:get_item_at_cursor()
		add("panel cursor", item and item.path or "none")
		add("open in diff", view.panel.cur_file and view.panel.cur_file.path or "none")
	end
	add("verbose", M.verbose)
	if M.current then
		add("review", M.current.runId)
		add("notes taken", #M.notes)
		local ok_root, repo = pcall(root)
		if ok_root then
			local added = M.unrejectable(repo, M.current)
			add("reject by deleting", #added > 0 and table.concat(added, ", ") or "none")
		end
	else
		add("review", "none open")
	end
	vim.notify(table.concat(lines, "\n"), vim.log.levels.INFO)
end

-- Compact one-line status for scripts and statuslines.
function M.status()
	if not M.current then
		return "no review open"
	end
	return ("review %s, %d note(s)"):format(M.current.runId:sub(1, 8), #M.notes)
end

-- Drop all notes without closing the review.
function M.clear_notes()
	if not M.current then
		return vim.notify("Open :AgentReview first", vim.log.levels.WARN)
	end
	M.notes = {}
	vim.notify("Agent review notes cleared")
end

-- Review layouts, cycled by :AgentReviewLayout. Unified is diffview's one-pane
-- layout on the working file, with gitsigns (already based on the run's base)
-- drawing deleted lines and changed words inline. That pane is the real file,
-- so rejecting with :Gitsigns reset_hunk or :AgentReviewReject works in all three.
local LAYOUTS = {
	{ name = "side by side", module = "diffview.scene.layouts.diff_2_hor", class = "Diff2Hor" },
	{ name = "stacked", module = "diffview.scene.layouts.diff_2_ver", class = "Diff2Ver" },
	{ name = "unified", module = "diffview.scene.layouts.diff_1", class = "Diff1", inline = true },
}
M.layout = 1

local function set_inline(on)
	local gitsigns = require("gitsigns")
	gitsigns.toggle_deleted(on)
	gitsigns.toggle_linehl(on)
	gitsigns.toggle_word_diff(on)
end

-- Back to side by side with no inline overlay, for a review opening or closing.
function M.reset_layout()
	if LAYOUTS[M.layout].inline then
		set_inline(false)
	end
	M.layout = 1
end

function M.cycle_layout()
	if not M.current then
		return vim.notify("Open :AgentReview first", vim.log.levels.WARN)
	end
	local view = require("diffview.lib").get_current_view()
	local entry = view and view.cur_entry
	if not entry then
		return vim.notify("Agent review: go to the review's diff tab first", vim.log.levels.WARN)
	end
	local next_index = M.layout % #LAYOUTS + 1
	local next_layout = LAYOUTS[next_index]
	local class = require(next_layout.module)[next_layout.class]
	-- As diffview's own cycle_layout: convert every entry, then reopen the
	-- current one with the cursor where it was.
	local main = view.cur_layout:get_main_win()
	local pos = vim.api.nvim_win_get_cursor(main.id)
	for _, file in ipairs(vim.list_extend(vim.list_extend({}, view.panel.files.working), view.panel.files.staged)) do
		file:convert_layout(class)
	end
	entry.layout.emitter:once("files_opened", function()
		pcall(vim.api.nvim_win_set_cursor, view.cur_layout:get_main_win().id, pos)
	end)
	view:set_file(entry, false)
	M.layout = next_index
	set_inline(next_layout.inline == true)
	vim.notify("Agent review layout: " .. next_layout.name)
end

vim.api.nvim_create_user_command("AgentReviewDebug", M.debug, {})
vim.api.nvim_create_user_command("AgentReviewStatus", function()
	vim.notify(M.status())
end, {})
vim.api.nvim_create_user_command("AgentReview", M.open, {})
vim.api.nvim_create_user_command("AgentReviewNote", M.note, {})
vim.api.nvim_create_user_command("AgentReviewReject", function(opts)
	M.reject(opts.args, opts.bang)
end, { nargs = "?", bang = true })
vim.api.nvim_create_user_command("AgentReviewDone", M.done, {})
vim.api.nvim_create_user_command("AgentReviewRejectAll", function(opts)
	M.reject_all(opts.args)
end, { nargs = "?" })
vim.api.nvim_create_user_command("AgentReviewClearNotes", M.clear_notes, {})
vim.api.nvim_create_user_command("AgentReviewLayout", M.cycle_layout, {})
vim.api.nvim_create_user_command("AgentReviewVerbose", function()
	M.verbose = not M.verbose
	vim.notify("Agent review verbose " .. (M.verbose and "on" or "off"))
end, {})
vim.keymap.set("n", "<leader>ar", M.open, { desc = "Agent: review run" })
vim.keymap.set("n", "<leader>an", M.note, { desc = "Agent: review note" })
vim.keymap.set("n", "<leader>aD", M.done, { desc = "Agent: review done" })
vim.keymap.set("n", "<leader>al", M.cycle_layout, { desc = "Agent: cycle review layout" })
vim.keymap.set("n", "<leader>aR", function()
	M.reject()
end, { desc = "Agent: reject file under cursor" })
return M
