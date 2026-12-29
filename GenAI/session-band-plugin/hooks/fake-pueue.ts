import type { On } from 'claude-code'
import { mock, type TestBody } from 'claude-code/testing'

type Kit = Parameters<TestBody>

export const running = (id: number, nowMs: number) => {
  const at = new Date(nowMs).toISOString()
  return {
    id, label: `sim-${id}`, path: '/work', created_at: at, group: 'default',
    command: `pi --model opencode-go/flash:high --session-id pueue-sim-${id} -p 'x' < /dev/null`,
    status: { Running: { enqueued_at: at, start: at } },
  }
}

export const finished = (task: ReturnType<typeof running>, result: 'Success' | 'Killed' | { Failed: number }, nowMs: number) => {
  const at = new Date(nowMs).toISOString()
  // SAFETY: the fake builds pueue's raw JSON shape, whose Done.status differs from the running literal's type.
  return { ...task, status: { Done: { enqueued_at: at, start: task.created_at, end: at, result } } } as unknown as ReturnType<typeof running>
}

export const queued = (id: number, nowMs: number) => {
  const at = new Date(nowMs).toISOString()
  // SAFETY: as `finished`: pueue's raw Queued status differs from the running literal's type.
  return { ...running(id, nowMs), status: { Queued: { enqueued_at: at } } } as unknown as ReturnType<typeof running>
}

export const dispatch = '"pi --model opencode-go/flash:high --session-id pueue-sim -p x < /dev/null"'

// A fake pueue beneath the plugin. Setting `armed` freezes the next `pueue status` call with the
// snapshot it would have returned at that moment, until `release` lets it answer; `reached` resolves once it is held.
// `calls` records every non-status pueue argv after the program name, and those commands change the fake state.
export const fakePueue = (on: On, nowMs: () => number) => {
  const tasks: Record<string, ReturnType<typeof running>> = {}
  const calls: string[][] = []
  // `herdr` records each herdr argv; `herdrPane` is what `pane get` and `tab list` answer.
  const herdr: string[][] = []
  // `ps` is the process table the fake reports; `signals` records each `/bin/kill` argv after the program.
  const signals: string[][] = []
  let reached: () => void = () => undefined
  const failing = new Set<string>()
  const gate = {
    armed: false,
    release: undefined as (() => void) | undefined,
    reached: new Promise<void>(resolve => { reached = resolve }),
  }
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200_000, percent: 1 }, rateLimits: [] } }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.root', () => ({ value: '/work' }))
  on('process.run', async (_$, e) => {
    if (e.argv[0] === 'pueued') {
      fake.order.push(e.argv.join(' '))
      fake.down = false
      return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
    }
    // `git status` answers `porcelain` when set; every other git call fails as before. `git` records each argv.
    if (e.argv[0] === 'git') {
      fake.git.push(e.argv.slice(1))
      if (e.argv[1] === 'rev-parse' && fake.head !== undefined) return { value: { exitCode: 0, stdout: `${fake.head}\n`, stderr: '' } } as never
      const ok = e.argv.includes('status') && fake.porcelain !== undefined
      return { value: { exitCode: ok ? 0 : 1, stdout: ok ? fake.porcelain ?? '' : '', stderr: '' } } as never
    }
    // As real pueue with no daemon: every client call fails to connect.
    if (e.argv[0] === 'pueue' && fake.down) return { value: { exitCode: 1, stdout: '', stderr: 'Error: Failed to connect to the daemon.' } } as never
    if (e.argv[0] === 'ps') return { value: { exitCode: 0, stdout: fake.ps, stderr: '' } } as never
    if (e.argv[0] === 'herdr') {
      herdr.push(e.argv.slice(1))
      const pane = { pane_id: fake.herdrPane.pane, tab_id: fake.herdrPane.tab }
      const tab = { tab_id: fake.herdrPane.tab, label: fake.herdrPane.label, workspace_id: 'w1' }
      let stdout = '{}'
      if (e.argv[1] === 'pane' && e.argv[2] === 'get') stdout = JSON.stringify({ result: { pane } })
      if (e.argv[1] === 'tab' && e.argv[2] === 'list') stdout = JSON.stringify({ result: { tabs: [tab] } })
      return { value: { exitCode: 0, stdout, stderr: '' } } as never
    }
    // The sandbox wrapper runs what it is given; `sandboxed` records the argv it was asked to run.
    if (e.argv[0]?.endsWith('/pi-sandbox')) {
      fake.sandboxed.push(e.argv.slice(1))
      return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
    }
    if (e.argv[0] === '/bin/kill') {
      signals.push(e.argv.slice(1))
      return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
    }
    if (e.argv[0] === 'pueue' && e.argv[1] !== 'status') {
      calls.push(e.argv.slice(1))
      fake.order.push(e.argv.join(' '))
      const ids = e.argv.slice(2).filter(word => /^\d+$/.test(word))
      // As real pueue: a failing subcommand, or `kill` on a Queued task, exits 1 and changes nothing.
      const queuedIds = ids.filter(id => 'Queued' in ((tasks[id]?.status ?? {}) as object))
      if (failing.has(e.argv[1]!) || (e.argv[1] === 'kill' && queuedIds.length > 0)) {
        return { value: { exitCode: 1, stdout: '', stderr: `The command failed for tasks: ${ids.join(', ')}` } } as never
      }
      if (e.argv[1] === 'start' && e.argv[2] === '--group') fake.group = 'Running'
      if (e.argv[1] === 'pause' && e.argv[2] === '--group') fake.group = 'Paused'
      if (e.argv[1] === 'shutdown') fake.down = true
      if (e.argv[1] === 'add') {
        const id = Math.max(0, ...Object.keys(tasks).map(Number)) + 1
        tasks[id] = queued(id, nowMs())
        return { value: { exitCode: 0, stdout: `${id}\n`, stderr: '' } } as never
      }
      for (const id of ids) {
        const task = tasks[id]
        if (!task) continue
        const at = new Date(nowMs()).toISOString()
        if (e.argv[1] === 'kill') {
          tasks[id] = { ...task, status: { Done: { enqueued_at: at, start: at, end: at, result: 'Killed' } } } as never
          // The killed tree's root is gone and its strays now hang off launchd: a later snapshot finds nothing.
          fake.ps = ''
        }
        if (e.argv[1] === 'pause') tasks[id] = { ...task, status: { Paused: { enqueued_at: at, start: at } } } as never
        if (e.argv[1] === 'start') tasks[id] = { ...task, status: { Running: { enqueued_at: at, start: at } } } as never
        if (e.argv[1] === 'remove') delete tasks[id]
      }
      return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
    }
    if (e.argv[0] !== 'pueue' || e.argv[1] !== 'status') return { value: { exitCode: 1, stdout: '', stderr: '' } } as never
    const stdout = JSON.stringify({ tasks: { ...tasks }, groups: { default: { status: fake.group, parallel_tasks: fake.parallel } } })
    if (gate.armed) {
      gate.armed = false
      reached()
      await new Promise<void>(resolve => { gate.release = resolve })
    }
    return { value: { exitCode: 0, stdout, stderr: '' } } as never
  })
  on('tool.call', (_$, e) => {
    if (e.tool !== 'Bash') return { result: {} } as never
    fake.order.push('add')
    const id = Object.keys(tasks).length + 1
    tasks[id] = running(id, nowMs())
    return { result: 'ok', text: String(id) } as never
  })
  // `down`/`group`/`parallel` are the daemon and default group; `order` logs pueued, pueue calls and tool-call adds in sequence.
  const fake = Object.assign(gate, { tasks, calls, failing, signals, herdr, herdrPane: { pane: 'w1:p2', tab: 'w1:t1', label: '1' }, ps: '', down: false, group: 'Running' as string, parallel: 1, order: [] as string[], git: [] as string[][], porcelain: undefined as string | undefined, head: undefined as string | undefined, sandboxed: [] as string[][] })
  return fake
}

export const PANE = {
  component: 'Pane' as const,
  surface: 'terminal' as const,
  requestId: 'pi-handoff',
  props: { title: 'Pi hand-off', isFocused: true, bodyColumns: 160, placement: 'dock' as const, scroll: { offset: 0, bodyRows: 40 }, view: {} },
}

// The drawn text, Button labels included.
export const text = (node: unknown): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (!node || typeof node !== 'object') return ''
  const value = node as { children?: unknown[]; props?: { children?: unknown; label?: unknown } }
  const own = typeof value.props?.label === 'string' ? value.props.label : ''
  const children = [...(value.children ?? []), ...(value.props?.children === undefined ? [] : Array.isArray(value.props.children) ? value.props.children : [value.props.children])]
  return `${own}${children.map(text).join('')}\n`
}

/** Mocked clock and env, toast/open stubs, a fake pueue, and `count` tracked Pi hand-offs (#1..#count, Running). */
export const setupTracked = async ($: Kit[0], on: Kit[1], count = 1) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  mock.env(on, { HOME: '/Users/test' })
  on('ui.open', () => ({ value: { isPlaced: true } } as never))
  const toasts: unknown[] = []
  on('ui.toast', (_$, e) => { toasts.push(e); return { value: undefined } as never })
  const pueue = fakePueue(on, clock.now)
  for (let added = 0; added < count; added += 1) await $.tool.call({ tool: 'Bash', command: `pueue add -- ${dispatch}` })
  pueue.calls.length = 0
  toasts.length = 0
  return { clock, pueue, toasts }
}
