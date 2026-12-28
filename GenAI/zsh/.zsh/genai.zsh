# AI aliases and functions. .zshrc sources this after aliases.zsh and functions.zsh
# and before headroom.zsh, which redefines codex().

# Pi workflows
alias picp='pi -e "$HOME/.pi/agent/extensions-available/pi-control-plane.ts"'
alias pi-cp='pi -e "$HOME/.pi/agent/extensions-available/pi-control-plane.ts"'

# Spec loop (alias, not PATH: GenAI/scripts/ also holds a firecrawl wrapper that would shadow the real CLI)
alias spec="$HOME/dotfiles/GenAI/scripts/spec"
alias ac-run="$HOME/dotfiles/GenAI/scripts/ac-run"
alias floor-guard="$HOME/dotfiles/GenAI/scripts/floor-guard"
alias agent-review="$HOME/dotfiles/GenAI/scripts/agent-review"
alias focus="$HOME/dotfiles/GenAI/scripts/focus"

# Clients whose MCP entries read ${CONTEXT7_API_KEY}/${EXCALIDRAW_API_KEY} get those two keys
# from ~/secrets/.env through with-secrets, and no other key. Both are optional: a key the file
# does not hold leaves that one MCP server unauthenticated, and a client that cannot start is a
# worse failure than a server that cannot. Without a secrets file the client also starts, without
# those MCP keys.
_with_mcp_keys() {
  local client=$1
  shift
  if [[ -r ${SECRETS_ENV:-$HOME/secrets/.env} ]]; then
    "$HOME/dotfiles/scripts/with-secrets" --optional CONTEXT7_API_KEY EXCALIDRAW_API_KEY -- "$client" "$@"
  else
    command "$client" "$@"
  fi
}
claude() { _with_mcp_keys claude "$@"; }
opencode() { _with_mcp_keys opencode "$@"; }
codex() { _with_mcp_keys codex "$@"; }

# jj workspaces (GenAI/docs/workflows/jj-workspaces-plan.md). jw creates a colocated
# workspace under .claude/worktrees/ on a real branch. jwc launches claude there
# through the wrapper above, so MCP keys are still injected; jwb calls `jw bg`,
# which injects the same two keys itself (agents call jw bg directly).
_jw_dir() {
  local branch=$1 name=${1#*/} common
  common=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || return 1
  print -r -- "${common:h}/.claude/worktrees/$name"
}
_jw_ensure() {
  local dir
  dir=$(_jw_dir "$1") || return 1
  [[ -d $dir ]] || "$HOME/dotfiles/GenAI/scripts/jw" new "$1" >/dev/null || return 1
  print -r -- "$dir"
}
jwc() {
  if [[ $# -ne 1 ]]; then
    print -u2 'usage: jwc <branch>'
    return 2
  fi
  local dir
  dir=$(_jw_ensure "$1") || return
  cd "$dir" && claude
}
jwb() {
  if [[ $# -ne 2 ]]; then
    print -u2 'usage: jwb <branch> <prompt>'
    return 2
  fi
  "$HOME/dotfiles/GenAI/scripts/jw" bg "$1" "$2"
}

alias jw="$HOME/dotfiles/GenAI/scripts/jw"

# Claude Code, Codex and Pi through the opt-in Headroom proxy launchers (only
# where Headroom is installed). Normal `claude`, `codex` and `pi` stay direct;
# the workflow script probes proxy identity and readiness before routing any
# traffic. Each launch first runs headroom-prune (keeps ~/.headroom private);
# Claude and Codex also get the two MCP keys through with-secrets.
# ~/.local/bin may not be on PATH yet when .zshrc sources this file, so test
# the default uv tool location too.
if command -v headroom >/dev/null || [[ -x $HOME/.local/bin/headroom ]]; then
  alias hclaude="$HOME/dotfiles/GenAI/scripts/headroom-prune; HEADROOM_TELEMETRY=off $HOME/dotfiles/scripts/with-secrets --optional CONTEXT7_API_KEY EXCALIDRAW_API_KEY -- $HOME/dotfiles/GenAI/scripts/headroom-workflow claude"
  alias hcodex="$HOME/dotfiles/GenAI/scripts/headroom-prune; HEADROOM_TELEMETRY=off $HOME/dotfiles/scripts/with-secrets --optional CONTEXT7_API_KEY EXCALIDRAW_API_KEY -- $HOME/dotfiles/GenAI/scripts/headroom-workflow codex"
  alias hpi="$HOME/dotfiles/GenAI/scripts/headroom-prune; HEADROOM_TELEMETRY=off $HOME/dotfiles/GenAI/scripts/headroom-workflow pi"
fi

# LLM council — voices: claude-sonnet-5-5 + gpt-6.1-sol | chairman: claude-opus-5-5
council() {
  source ~/repos/llm-wiki/templates/env-model-routing.sh
  uv run ~/repos/llm-wiki/templates/council.py "$@"
}

# Tab completion for agent-review: subcommands, then run ids for approve and skip.
# Type a prefix (edaf) and Tab completes it; Tab again cycles the other matches.
# Ids come from every registered repo; --offline keeps gh off the keypress path.
_agent_review() {
  if (( CURRENT == 2 )); then
    local -a subs=(mode status approve list register skip)
    _describe 'subcommand' subs
    return
  fi
  [[ $words[2] == (approve|skip) ]] || return 1
  local -a ids
  ids=(${(f)"$("$HOME/dotfiles/GenAI/scripts/agent-review" list --global --offline --json 2>/dev/null \
    | jq -r '.[] | "\(.runId):\(if .orphan then "[orphan]" else "\(.name) \(.branch)\(if .decided then " [decided]" else "" end)" end)"' 2>/dev/null)"})
  _describe 'run id' ids
}
compdef _agent_review agent-review "$HOME/dotfiles/GenAI/scripts/agent-review"
