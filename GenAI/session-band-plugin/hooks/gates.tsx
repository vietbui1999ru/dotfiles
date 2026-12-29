import { atom, read, update, type EngineInterface, type Register } from 'claude-code'

import { specArgv, approveTimeoutMs, editRemoteArgv, matchingSocket, needsRejectConfirm, paneRunArgv, parseSpecStatus, specRows, splitArgv, type SpecRow } from './gates'
import { askSpec } from './spec-ready.tsx'
import { FOCUS_ACTION, FOCUS_REFUSED, JUMP_KEYS, nextPane, PANE_TITLES, switchSteps } from './pane-nav'
import { PALETTE } from './palette'
import { parseWorktrees } from './worktrees'

// Defined in the plugin's types contract, which must stay self-contained; re-exported for the hooks.
import type { GatesState } from '../types'
export type { GatesState }
const view = atom({ plugin: 'session-band', key: 'gates' } as const, { rows: [], headers: {}, busy: [], last: {} } as GatesState)

const show = async ($: EngineInterface, row: SpecRow): Promise<string | undefined> => {
  const home = await $.env.get('HOME')
  if (!home) return undefined
  const result = await $.process.run(specArgv(home, 'show', row.path), { cwd: row.worktree }).catch(() => undefined)
  const detail = result?.exitCode === 0 ? result.stdout : undefined
  await update($, view, state => state.selected === row.key ? { ...state, detail } : state)
  return detail
}

// manual: the `r` key. It drops notes left by earlier actions and reports the outcome,
// so a refresh that changed nothing is distinguishable from one that failed.
const refresh = async ($: EngineInterface, manual = false) => {
  const cwd = await $.session.cwd()
  const home = await $.env.get('HOME')
  const result = await $.process.run(['git', 'worktree', 'list', '--porcelain'], { cwd }).catch(() => undefined)
  const trees = result?.exitCode === 0 ? parseWorktrees(result.stdout) : []
  const rows = (await Promise.all(trees.map(async tree => {
    if (tree.detached || !tree.branch) return []
    const nested = await $.fs.list(`${tree.path}/specs`).catch(() => [])
    const rels = ['SPEC.md', ...nested.filter(file => file.kind === 'file' && file.name.endsWith('.md')).map(file => `specs/${file.name}`)]
    const files = await Promise.all(rels.map(async rel => ({ rel, text: await $.fs.read(`${tree.path}/${rel}`).catch(() => '') })))
    return Promise.all(specRows(tree, files).map(async row => {
      const status = home ? await $.process.run(specArgv(home, 'status', row.path), { cwd: tree.path }).catch(() => undefined) : undefined
      return { ...row, ...parseSpecStatus(status ?? { exitCode: 2, stdout: '', stderr: 'spec unavailable' }) }
    }))
  }))).flat()
  const headers = Object.fromEntries(trees.map(tree => [tree.path, tree.branch ?? tree.path.split('/').filter(Boolean).pop() ?? tree.path]))
  await update($, view, state => ({ ...state, rows, headers, selected: rows.some(row => row.key === state.selected) ? state.selected : rows[0]?.key, detail: undefined, confirm: undefined, last: manual ? {} : state.last }))
  if (manual) await $.ui.toast(result?.exitCode === 0 ? `Refreshed: ${rows.length} rows.` : 'Refresh failed: git worktree list did not run.')
  const state = await read($, view)
  const pick = state.rows.find(row => row.key === state.selected)
  if (pick) await show($, pick)
}

const move = async ($: EngineInterface, step: 1 | -1) => {
  await update($, view, state => {
    const at = Math.max(0, state.rows.findIndex(row => row.key === state.selected))
    return { ...state, selected: state.rows[(at + step + state.rows.length) % state.rows.length]?.key, detail: undefined, confirm: undefined }
  })
  const state = await read($, view)
  const pick = state.rows.find(row => row.key === state.selected)
  if (pick) await show($, pick)
}

// Kept local because the engine cannot pass `$` across an import.
async function waitForSocket($: EngineInterface, socket: string): Promise<boolean> {
  if (await $.fs.exists(socket)) return true
  return new Promise(resolve => {
    let attempts = 0
    const timer = $.clock.every(100, async () => {
      const exists = await $.fs.exists(socket)
      attempts += 1
      if (exists || attempts >= 30) { timer.cancel(); resolve(exists) }
    })
  })
}

async function socketFor($: EngineInterface, repo: string): Promise<string> {
  const tmp = await $.env.get('TMPDIR') ?? '/tmp'
  const user = await $.env.get('USER') ?? 'user'
  const found = await $.process.run(['fd', '-HI', '--type', 's', '^nvim\\..*\\.0$', `${tmp.replace(/\/$/, '')}/nvim.${user}`]).catch(() => ({ stdout: '' }))
  const candidates: { path: string; cwd: string }[] = []
  for (const path of found.stdout.split('\n').filter(Boolean)) {
    const cwd = await $.process.run(['nvim', '--server', path, '--remote-expr', 'getcwd()'])
    if (cwd.exitCode === 0) candidates.push({ path, cwd: cwd.stdout.trim() })
  }
  const existing = matchingSocket(repo, candidates)
  if (existing) return existing
  const split = await $.process.run(splitArgv(repo))
  let pane: string | undefined
  try { pane = JSON.parse(split.stdout).result?.pane?.pane_id as string | undefined } catch { /* unavailable */ }
  if (!pane) throw new Error('could not open Neovim pane')
  const socket = `${tmp.replace(/\/$/, '')}/nvim.${user}/gates-${Date.now()}.sock`
  await $.process.run(paneRunArgv(pane, socket))
  if (await waitForSocket($, socket)) return socket
  throw new Error('Neovim did not start')
}

const edit = async ($: EngineInterface, row: SpecRow | undefined) => {
  if (!row) return
  try {
    const socket = await socketFor($, row.worktree)
    const result = await $.process.run(editRemoteArgv(socket, row.path))
    if (result.exitCode !== 0) throw new Error('remote edit failed')
  } catch { await $.ui.toast('Could not open the spec in Neovim.') }
}

const approve = async ($: EngineInterface, row: SpecRow | undefined) => {
  if (!row || row.state === 'invalid' || row.state === 'approved') return
  // Claim before any process or detail read; a second press sees the busy row.
  let claimed = false
  await update($, view, state => {
    if (state.busy.includes(row.key)) return state
    claimed = true
    return { ...state, busy: [...state.busy, row.key], confirm: undefined }
  })
  if (!claimed) return
  let message = 'spec unavailable'
  try {
    const home = await $.env.get('HOME')
    const detail = await show($, row)
    if (home && detail !== undefined) {
      const count = detail.split('\n').filter(line => line.trimStart().startsWith('runs:')).length
      let answer: string
      try {
        answer = await askSpec($, row.rel, detail)
      } catch {
        // Dismissed: nothing runs, and the row stays as it was.
        message = 'not approved'
        return
      }
      const argv = answer === 'Approve' ? specArgv(home, 'approve', row.path) : specArgv(home, 'reject', row.path)
      const result = await $.process.run(argv, answer === 'Approve' ? { cwd: row.worktree, timeoutMs: approveTimeoutMs(count) } : { cwd: row.worktree })
      message = (result.stdout.trim() || result.stderr.trim()).split('\n').filter(Boolean).pop() ?? 'not approved'
    }
  } catch { message = 'Approval process unavailable or timed out.' }
  finally {
    await update($, view, state => ({ ...state, busy: state.busy.filter(key => key !== row.key), last: { ...state.last, [row.key]: message } }))
    await refresh($)
  }
}

const reject = async ($: EngineInterface, row: SpecRow | undefined) => {
  if (!row) return
  const state = await read($, view)
  if (state.busy.includes(row.key)) return
  if (needsRejectConfirm(state.confirm, row.key)) {
    await update($, view, value => ({ ...value, confirm: row.key }))
    await $.ui.toast('Press Reject again to confirm.')
    return
  }
  await update($, view, value => ({ ...value, confirm: undefined }))
  const home = await $.env.get('HOME')
  if (!home) { await $.ui.toast('spec unavailable'); return }
  const result = await $.process.run(specArgv(home, 'reject', row.path), { cwd: row.worktree }).catch(() => undefined)
  const message = (result?.stdout.trim() || result?.stderr.trim() || 'Reject unavailable').split('\n').pop() ?? 'Reject unavailable'
  await update($, view, value => ({ ...value, last: { ...value.last, [row.key]: message } }))
  await refresh($)
}

const goTo = async ($: EngineInterface, to: string | undefined) => {
  for (const step of switchSteps('gates', to)) await ('close' in step ? $.ui.close({ id: step.close }) : $.ui.open({ id: step.open, title: step.title, focus: step.focus }))
}
const cycle = async ($: EngineInterface, step: 1 | -1) => goTo($, nextPane((await $.ui.panes()).map(pane => pane.id), 'gates', step))

// Keep engine calls local: `$` cannot cross an import.
async function focusSelf($: EngineInterface) {
  if ((await $.prompt.read()).text.trim()) {
    await $.ui.toast(FOCUS_REFUSED)
    return
  }
  await $.ui.open({ id: 'gates', title: PANE_TITLES['gates'], focus: true })
  if (!(await $.ui.panes()).some(pane => pane.id === 'gates' && pane.isFocused)) await $.ui.toast(FOCUS_REFUSED)
}

export const register: Register = on => {
  on('command.run', { command: 'gates' }, async ($, _e, _next) => {
    await $.ui.open({ id: 'gates', title: 'Gates', focus: true })
    return { text: 'Gates opened.' }
  })
  on('ui.open', { id: 'gates' }, async ($, e, next) => { const result = await next(e); await refresh($); return result })
  on('ui.render', { component: 'Pane', requestId: 'gates' }, async ($, e, _next) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const state = await read($, view)
    const pick = state.rows.find(row => row.key === state.selected)
    const owners = [...new Set(state.rows.map(row => row.worktree))]
    return <Box flexDirection="column">
      <Text weight="bold">Gates</Text>
      <Box flexDirection="row" flexWrap="wrap" columnGap={2} marginBottom={1}>
        <Button key="gates-key-down" plain dimColor hotkey="j" label="down" onPress={() => void move($, 1)} />
        <Button key="gates-key-up" plain dimColor hotkey="k" label="up" onPress={() => void move($, -1)} />
        <Button key="gates-approve" plain dimColor={!pick || pick.state === 'invalid' || pick.state === 'approved' || state.busy.includes(pick.key)} hotkey="a" label="Approve" onPress={() => void approve($, pick)} />
        <Button key="gates-reject" plain hotkey="x" label={state.confirm === pick?.key && pick ? 'Reject again?' : 'Reject'} onPress={() => void reject($, pick)} />
        <Button key="gates-edit" plain hotkey="e" label="Edit" onPress={() => void edit($, pick)} />
        <Button key="gates-key-reload" plain dimColor hotkey="r" label="refresh" onPress={() => void refresh($, true)} />
        <Button key="gates-key-prev" plain dimColor hotkey="b" label="prev" onPress={() => void cycle($, -1)} />
        <Button key="gates-key-next" plain dimColor hotkey="f" label="next" onPress={() => void cycle($, 1)} />
        <Button key="gates-key-worktrees" plain dimColor hotkey="w" label="worktrees" onPress={() => void goTo($, 'worktrees')} />
        <Button key="gates-key-quit" plain dimColor hotkey="q" label="close" onPress={() => void $.ui.close({ id: 'gates' })} />
        <Button key="gates-key-focus" plain dimColor action={FOCUS_ACTION} label="ctrl+x b" onPress={() => void focusSelf($)} />
        {JUMP_KEYS.map(j => <Button key={`gates-key-jump-${j.key}`} plain dimColor hotkey={j.key} label={j.label} onPress={() => void (j.id === 'gates' ? undefined : goTo($, j.id))} />)}
      </Box>
      {state.rows.length === 0 && <Text dimColor>No specs.</Text>}
      {owners.map(owner => <Box key={`gates-group-${owner}`} flexDirection="column" marginBottom={1}>
        <Text weight="bold">{state.headers[owner] ?? owner.split('/').filter(Boolean).pop() ?? owner}</Text>
        {state.rows.filter(row => row.worktree === owner).map(row => {
          const color = row.state === 'approved' ? PALETTE.green : row.state === 'draft' ? PALETTE.yellow : PALETTE.red
          const note = state.busy.includes(row.key) ? 'approving…' : state.last[row.key] ?? row.error
          return <Text key={row.key} mono color={color} weight={row.key === state.selected ? 'bold' : undefined}>{`${row.key === state.selected ? '›' : ' '} ${row.rel}  ${row.state ?? 'draft'}${note ? `  ${note}` : ''}`}</Text>
        })}
      </Box>)}
      {pick && state.detail?.split('\n').map((line, i) => <Text key={`gates-detail-${i}`} mono dimColor>{line}</Text>)}
    </Box>
  })
}
