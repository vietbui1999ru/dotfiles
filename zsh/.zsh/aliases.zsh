# Navigation
alias clr="clear"
unalias mkcd lp 2>/dev/null
mkcd() {
  mkdir -p "$@" && cd "$_"
}

lp() {
  awk 'BEGIN{RS=":"}{printf "Path %d: %s\n",++i,$0}' <<<"$PATH"
}

# Modern CLI replacements
# eza needs a path when there is no keyboard, or it waits for input or shows nothing
ezals() {
  local arg
  for arg; do [[ $arg != -* ]] && { eza --icons --group-directories-first "$@"; return }; done
  eza --icons --group-directories-first "$@" .
}
alias ls="ezals"
alias ll="ezals -la --git"
alias lt="ezals --tree --level=2"
alias cat="bat --paging=never"
alias grep="rg"
alias find="fd"

# Git
unalias acp 2>/dev/null
acp() {
  git add . && git commit -a -s -m "$1" && git push
}

# Editors
alias nv="nvimvenv"
alias luavim='cd ~/.config/nvim && nvim'
unalias vimacp 2>/dev/null
vimacp() {
  cd ~/.config/nvim/ && git add . && git commit -a -m "$1" && git push
}

# Dotfiles
alias zc="nvim ~/.zshrc"
alias zf="cd ~/.zsh/ && nvim aliases.zsh"
alias zp="nvim ~/.zprofile"
# Restart rather than re-source: a second `source ~/.zshrc` makes
# fast-syntax-highlighting re-wrap deja's zle-line-init, and deja then chains to
# the wrapper as its "original", recursing until FUNCNEST on every prompt.
alias reload="exec zsh"

# Misc
alias python="python3"
alias obs='cd ~/repos/Obsidian/'
alias tpdf="termpdf.py"

alias inbox=' cd "/Volumes/100.100.100.100/buiquocviet99@gmail.com/proxmox/inbox" '

# macOS-specific
if [[ $OSTYPE == darwin* ]]; then
  alias xcode="open -a Xcode"
  alias studio="open -a 'Android Studio.app'"
  alias sbrld="brew services reload sketchybar"
  alias s="kitten ssh"
  alias syncth="open http://127.0.0.1:8384/"
fi

# typos tracker

command_not_found_handler() {
  echo "$(date +%F) $1" >> ~/.cnf_log
  print -u2 "zsh: command not found: $1"; return 127
}

# NAV
alias ..="cd .."
alias ...="cd ../.."
alias ....="cd ../../.."
alias .....="cd ../../../.."


# TYPOS

alias gti="git"
alias gi="git"
alias nvmi="nvim"
alias nivm="nvim"
alias vnim="nvim"
alias nvi="nvim"

alias cd..="cd .."

alias claer="clear"
alias clea="clear"
alias crl="clear"
alias sl="ls"
alias la="ll"
alias pyhton="python3"
alias pytohn="python3"
alias dokcer="docker"
alias kubctl="kubectl"
alias souce="exec zsh"

alias tailscale="/Applications/Tailscale.app/Contents/MacOS/Tailscale"

# Mesh to pve2 (Tailscale node pve-2-1). See docs/workflows/herdr-paseo-mesh.md.
# p2 reads the pve2 Paseo daemon password from the macOS Keychain (paseo-pve2)
# on every call and hands it over in PASEO_HOST, not argv, so it stays out of
# this file, the shell history and other users' `ps`.
alias hx2="hc exec --on pve2"
alias herdr2="herdr --machine pve2"
if [[ $OSTYPE == darwin* ]]; then
  p2() {
    local pw
    pw=$(security find-generic-password -a "$USER" -s paseo-pve2 -w) || return
    PASEO_HOST="tcp://100.116.136.75:6767?password=$pw" paseo "$@"
  }
fi
