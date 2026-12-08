import { expect, mock, test } from 'claude-code/testing'
import { modelFamily, pushRecent } from './model'

const agent = (id: string, status: string) => ({
  id,
  description: `task ${id}`,
  type: 'general-purpose',
  status,
  kind: 'local_agent',
  taskStatus: 'running',
})

const PANE = {
  plugin: 'agent-board',
  component: 'Pane',
  requestId: 'agent-board',
  props: {
    title: 'Subagents',
    isFocused: false,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

async function setup(
  on: any,
  getAgents: () => ReturnType<typeof agent>[],
  entries: Record<string, unknown> = {},
) {
  const clock = mock.clock(on, { now: 100000 })
  const store = new Map(Object.entries(entries))
  on('store.get', (_: any, e: any) => ({ value: store.get(e.key) }))
  on('store.set', (_: any, e: any) => {
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('store.delete', (_: any, e: any) => {
    store.delete(e.key)
    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...store.keys()] }))
  const statuses: (string | undefined)[] = []
  on('command.register', () => ({ value: { command: 'board' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', (_: any, e: any) => {
    statuses.push(e.text)
    return { value: undefined }
  })
  on('session.messages', () => ({ value: messages }))
  on('session.id', () => ({ value: 'me' }))
  on('session.cwd', () => ({ value: '/work/proj' }))
  on('fs.stat', (_: any, e: any) =>
    e.path.startsWith('/work') || e.path.startsWith('/tmp')
      ? { value: { kind: 'dir', size: 0, mtimeMs: 0, isLink: false, version: 1 } }
      : { value: undefined },
  )
  on('process.run', (_: any, e: any) => {
    ran.push([...e.argv])
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('agent.list', () => ({ value: getAgents() }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  return { clock, statuses, store }
}

const ran: string[][] = []
let messages: { role: string; text: string; toolUses: [] }[] = []

const start = ($: any) =>
  $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

test('a stale entry is dropped and a fresh one kept', async ($, on) => {
  const other = (id: string, updatedAt: number) => ({
    sessionId: id,
    title: id,
    updatedAt,
    agents: [
      { id: `a-${id}`, type: 'Explore', description: 'x', status: 'running' },
    ],
  })
  const { clock, store } = await setup(on, () => [], {
    'session:old': other('old', 100000 - 16000),
    'session:fresh': other('fresh', 100000 - 5000),
  })

  await start($)
  await clock.settle()

  expect(store.has('session:old')).toBe(false)
  expect(store.has('session:fresh')).toBe(true)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Button', text: /fresh/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', text: /old/ })).toBeFalsy()
  await ui.unmount()
})

test('only pending, running and waiting agents are published', async ($, on) => {
  const { clock, store } = await setup(on, () => [
    agent('p', 'pending'),
    agent('r', 'running'),
    agent('w', 'waiting'),
    agent('i', 'idle'),
    agent('c', 'completed'),
    agent('f', 'failed'),
  ])

  await start($)
  await clock.settle()

  const mine = store.get('session:me') as {
    agents: { id: string }[]
  }
  expect(mine.agents.map(a => a.id)).toEqual(['p', 'r', 'w'])
})

test('status text is empty for 0 agents and counts 2', async ($, on) => {
  const agents = [agent('a', 'running'), agent('b', 'pending')]
  let list: ReturnType<typeof agent>[] = []
  const { clock, statuses } = await setup(on, () => list)

  await start($)
  await clock.settle()
  expect(statuses.at(-1)).toBeUndefined()

  list = agents
  await clock.advance(3000)
  expect(statuses.at(-1)).toBe('2 subagents running')
})

test('the title is the first prompt, collapsed and cut, else the id', async ($, on) => {
  messages = []
  const { clock, store } = await setup(on, () => [])
  await start($)
  await clock.settle()
  expect((store.get('session:me') as { title: string }).title).toBe('me')

  messages = [
    { role: 'user', text: '', toolUses: [] },
    {
      role: 'user',
      text: 'fix   the\nlogin bug in the auth module and also the signup page',
      toolUses: [],
    },
  ]
  await clock.advance(3000)
  const title = (store.get('session:me') as { title: string }).title
  expect(title).toBe('fix the login bug in the auth module an…')
  expect(title.length).toBe(40)
})

test('tool.call records the agent current tool and passes the call through', async ($, on) => {
  messages = []
  const { clock, store } = await setup(on, () => [agent('a1', 'running')])
  let seen: unknown
  on('tool.call', (_: any, e: any) => {
    seen = e
    return { result: {} }
  })
  await start($)
  await $.tool.call({ tool: 'Bash', command: 'npm test', agentId: 'a1' })
  await clock.advance(3000)

  expect(seen).toBeDefined()
  const mine = store.get('session:me') as {
    agents: { recent?: { text: string }[] }[]
  }
  expect(mine.agents[0]?.recent?.[0]?.text).toBe('Bash: npm test')
})

test('/pin-artifact rejects non-https and adds a valid url', async ($, on) => {
  messages = []
  const { store } = await setup(on, () => [])
  on('theme.set', (() => ({ value: { isDrawn: true } })) as any)
  await start($)

  const bad = await $.command.run({ command: 'pin-artifact', args: 'http://x.com/a' } as any)
  expect(bad.text).toMatch(/https/)
  expect([...store.keys()].some(k => k.startsWith('pins:artifact:'))).toBe(false)

  await $.command.run({ command: 'pin-artifact', args: 'https://x.com/a/report' } as any)
  expect(store.get('pins:artifact:https%3A%2F%2Fx.com%2Fa%2Freport')).toEqual({
    url: 'https://x.com/a/report',
    name: 'report',
  })

  await $.command.run({ command: 'unpin-artifact', args: 'report' } as any)
  expect(store.has('pins:artifact:https%3A%2F%2Fx.com%2Fa%2Freport')).toBe(false)
})

test('the collapse toggle hides the rows', async ($, on) => {
  messages = []
  const { clock } = await setup(on, () => [agent('a1', 'running')])
  await start($)
  await clock.settle()

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Button', text: /task a1/ })).toBeTruthy()
  await ui.press({ key: 'toggle-subagents' })
  expect(await ui.find({ type: 'Button', text: /task a1/ })).toBeFalsy()
  await ui.unmount()
})

test('the status bar passes on at zero agents and draws with some', async ($, on) => {
  messages = []
  let list: ReturnType<typeof agent>[] = []
  const { clock } = await setup(on, () => list)
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  await start($)
  await clock.settle()
  const BAR = {
    plugin: 'agent-board',
    component: 'AbovePrompt',
    requestId: 'band',
    props: {
      hasSurvey: false,
      isCollapsed: false,
      isWorking: false,
      maxRows: 3,
      bodyColumns: 80,
      scroll: { offset: 0, bodyRows: 3 },
    },
    surface: 'terminal',
  } as const

  let ui = await $.ui.mount(BAR as any)
  expect(await ui.find({ type: 'Text', text: /engine/ })).toBeTruthy()
  await ui.unmount()

  list = [agent('a1', 'running'), agent('a2', 'waiting')]
  await clock.advance(3000)
  ui = await $.ui.mount(BAR as any)
  expect(await ui.find({ type: 'Text', text: /2 subagents live/ })).toBeTruthy()
  await ui.unmount()
})

test('model ids map to a family, unknown stays raw, none inherits', () => {
  expect(modelFamily('claude-opus-4-1')).toBe('Opus')
  expect(modelFamily('claude-sonnet-5-5')).toBe('Sonnet')
  expect(modelFamily('claude-haiku-4')).toBe('Haiku')
  expect(modelFamily('fable-1')).toBe('Fable')
  expect(modelFamily('gpt-x')).toBe('gpt-x')
  expect(modelFamily(undefined)).toBe('inherits')
})

test('the recent calls keep the newest five, newest first', async ($, on) => {
  messages = []
  const { clock, store } = await setup(on, () => [agent('a1', 'running')])
  on('tool.call', () => ({ result: {} }))
  await start($)
  for (let i = 1; i <= 7; i++) {
    await $.tool.call({ tool: 'Bash', command: `cmd${i}`, agentId: 'a1' } as any)
  }
  await clock.advance(3000)

  const mine = store.get('session:me') as { agents: { recent: { text: string }[] }[] }
  expect(mine.agents[0]?.recent.map(r => r.text)).toEqual([
    'Bash: cmd7',
    'Bash: cmd6',
    'Bash: cmd5',
    'Bash: cmd4',
    'Bash: cmd3',
  ])
  expect(pushRecent(undefined, { at: 1, text: 'x' })).toEqual([{ at: 1, text: 'x' }])
})

test('pressing an agent row shows its Task line and again hides it', async ($, on) => {
  messages = []
  const { clock } = await setup(on, () => [
    { ...agent('a1', 'running'), model: 'claude-haiku-4' } as any,
  ])
  await start($)
  await clock.settle()

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /Task: task a1/ })).toBeFalsy()
  await ui.press({ key: 'row-a1' })
  expect(await ui.find({ type: 'Text', text: /Task: task a1/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /Model: claude-haiku-4/ })).toBeTruthy()
  await ui.press({ key: 'row-a1' })
  expect(await ui.find({ type: 'Text', text: /Task: task a1/ })).toBeFalsy()
  await ui.unmount()
})

test('/pin-folder rejects a relative path and defaults to the cwd', async ($, on) => {
  messages = []
  const { store } = await setup(on, () => [])
  await start($)

  const bad = await $.command.run({ command: 'pin-folder', args: 'src/x' } as any)
  expect(bad.text).toMatch(/absolute/)
  expect([...store.keys()].some(k => k.startsWith('pins:folder:'))).toBe(false)

  await $.command.run({ command: 'pin-folder', args: '' } as any)
  expect(store.get('pins:folder:%2Fwork%2Fproj')).toEqual({
    path: '/work/proj',
    name: 'proj',
  })
})

test('/pin-chat stores the current session', async ($, on) => {
  messages = []
  const { store } = await setup(on, () => [])
  await start($)

  await $.command.run({ command: 'pin-chat', args: 'my chat' } as any)
  expect(store.get('pins:chat:me')).toEqual({ sessionId: 'me', title: 'my chat' })
})

test('a folder row runs open with the path, and PINNED draws above SUBAGENTS', async ($, on) => {
  messages = []
  ran.length = 0
  const { clock } = await setup(on, () => [])
  await start($)
  await $.command.run({ command: 'pin-folder', args: '/work/proj' } as any)
  await clock.settle()

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'folder-/work/proj' })
  expect(ran).toContainEqual(['open', '/work/proj'])
  await ui.press({ key: 'code-/work/proj' })
  expect(ran).toContainEqual(['open', '-a', 'Visual Studio Code', '/work/proj'])

  expect(await ui.find({ type: 'Text', text: /^PINNED$/ })).toBeTruthy()
  const heads = (await ui.findAll({ type: 'Button', text: /CHATS|ARTIFACTS|FOLDERS|SUBAGENTS/ })).map(
    b => b.text,
  )
  expect(heads.map(h => h.replace(/^\S+ (\S+).*/, '$1'))).toEqual([
    'CHATS',
    'ARTIFACTS',
    'FOLDERS',
    'SUBAGENTS',
  ])
  await ui.unmount()
})

test('old array pin keys move to one key per pin', async ($, on) => {
  messages = []
  const { store } = await setup(on, () => [], {
    'pins:artifacts': [{ url: 'https://x.com/a', name: 'a' }],
    'pins:chats': [{ sessionId: 's1', title: 'one' }],
    'pins:folders': [{ path: '/work/p', name: 'p' }],
  })
  await start($)

  expect(store.has('pins:artifacts')).toBe(false)
  expect(store.has('pins:chats')).toBe(false)
  expect(store.has('pins:folders')).toBe(false)
  expect(store.get('pins:artifact:https%3A%2F%2Fx.com%2Fa')).toEqual({
    url: 'https://x.com/a',
    name: 'a',
  })
  expect(store.get('pins:chat:s1')).toEqual({ sessionId: 's1', title: 'one' })
  expect(store.get('pins:folder:%2Fwork%2Fp')).toEqual({ path: '/work/p', name: 'p' })
})

test('a malformed session entry is deleted and the board still updates', async ($, on) => {
  messages = []
  const { clock, store } = await setup(on, () => [], {
    'session:bad1': { title: 'x' },
    'session:bad2': { updatedAt: 100000, agents: 'nope' },
    'session:good': {
      sessionId: 'good',
      title: 'good',
      updatedAt: 100000,
      agents: [{ id: 'g', type: 't', description: 'd', status: 'running' }],
    },
  })
  await start($)
  await clock.settle()

  expect(store.has('session:bad1')).toBe(false)
  expect(store.has('session:bad2')).toBe(false)
  expect(store.has('session:good')).toBe(true)
  expect(store.has('session:me')).toBe(true)
})

test('x on one pin leaves a pin added meanwhile alone', async ($, on) => {
  messages = []
  const { clock, store } = await setup(on, () => [], {
    'pins:artifact:https%3A%2F%2Fx.com%2Fa': { url: 'https://x.com/a', name: 'a' },
  })
  await start($)
  await clock.settle()

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // another chat pins after this pane drew its list
  store.set('pins:artifact:https%3A%2F%2Fx.com%2Fb', { url: 'https://x.com/b', name: 'b' })
  await ui.press({ key: 'unpin-https://x.com/a' })

  expect(store.has('pins:artifact:https%3A%2F%2Fx.com%2Fa')).toBe(false)
  expect(store.has('pins:artifact:https%3A%2F%2Fx.com%2Fb')).toBe(true)
  await ui.unmount()
})
