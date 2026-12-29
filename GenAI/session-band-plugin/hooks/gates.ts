import type { Worktree } from './worktrees'

// Defined in the plugin's types contract, which must stay self-contained; re-exported for the hooks.
import type { SpecRow, SpecState } from '../types'
export type { SpecRow, SpecState }

export const specArgv = (home: string, sub: 'status' | 'show' | 'approve' | 'reject' | 'check', spec: string): string[] => [`${home}/dotfiles/GenAI/scripts/spec`, sub, spec]
// $.process.run rejects a timeout over ten minutes, so cap it there.
export const approveTimeoutMs = (runnable: number): number => Math.min((75 + 120 * runnable + 30) * 1000, 600_000)
export const editRemoteArgv = (socket: string, path: string): string[] => ['nvim', '--server', socket, '--remote-send', `<C-\\><C-N>:edit ${path.replace(/[ \\%#|"<>\r\n]/g, char => char === '<' ? '<LT>' : `\\${char}`)}<CR>`]

export const matchingSocket = (repo: string, sockets: readonly { path: string; cwd: string }[]): string | undefined =>
  sockets.find(socket => socket.cwd === repo || socket.cwd.startsWith(`${repo}/`))?.path
export const splitArgv = (repo: string): string[] => ['herdr', 'pane', 'split', '--current', '--direction', 'right', '--cwd', repo]
export const paneRunArgv = (pane: string, socket: string): string[] => ['herdr', 'pane', 'run', pane, 'nvim', '--listen', socket]
export const needsRejectConfirm = (current: string | undefined, key: string): boolean => current !== key

export const specBranch = (text: string): string | undefined => {
  const lines = text.split(/\r?\n/)
  if (lines[0]?.trim() !== '---') return undefined
  const end = lines.findIndex((line, i) => i > 0 && line.trim() === '---')
  if (end < 0) return undefined
  return lines.slice(1, end).find(line => /^branch\s*:/.test(line))?.split(':').slice(1).join(':').trim() || undefined
}

export const specRows = (tree: Worktree, files: readonly { rel: string; text: string }[]): SpecRow[] =>
  tree.detached || !tree.branch ? [] : files.filter(file => specBranch(file.text) === tree.branch).map(file => {
    const path = `${tree.path.replace(/\/$/, '')}/${file.rel}`
    return { key: path, path, rel: file.rel, branch: tree.branch!, worktree: tree.path }
  })

export const parseSpecStatus = (r: { exitCode: number; stdout: string; stderr: string }): { state: SpecState; error?: string } => {
  if (r.exitCode === 0) return { state: 'approved' }
  if (r.exitCode === 3) return { state: r.stdout.startsWith('stale') ? 'stale' : 'draft' }
  return { state: 'invalid', error: r.stderr.split('\n').find(line => line.trim())?.trim() }
}
