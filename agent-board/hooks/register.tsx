import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { BoardEntry, Pin } from '../types'
import { makeColors } from './make-colors.js'
import { modelFamily, pushRecent } from './model'
import type { Recent } from './model'

const PANE = 'agent-board'
const PREFIX = 'session:'
const PINS_KEY = 'pins:artifacts'
const THEME_KEY = 'theme:on'
const STALE_MS = 15000
const LIVE = ['pending', 'running', 'waiting']
const GLYPH: Record<string, string> = { running: '●', waiting: '◐', pending: '○' }

const board = atom({ plugin: 'agent-board', key: 'board' } as const, [])
const pins = atom({ plugin: 'agent-board', key: 'pins' } as const, [])
const collapsed = atom({ plugin: 'agent-board', key: 'collapsed' } as const, {})
const expanded = atom({ plugin: 'agent-board', key: 'expanded' } as const, {})

const { theme } = makeColors({
  label: 'Dark workbench',
  only: 'dark',
  roles: {
    accent: '#007acc',
    danger: '#f14c4c',
    success: '#89d185',
    warning: '#cca700',
    pro: '#c586c0',
  },
  dark: {
    gray: {
      anchors: {
        'surface-0': '#1e1e1e',
        'surface-1': '#252526',
        'surface-2': '#2a2a2b',
        'surface-3': '#2a2a2b',
        'text-primary': '#cccccc',
        'text-secondary': '#a9a9a9',
        'text-muted': '#8f8f8f',
      },
    },
  },
})

const short = (text: string, max: number) =>
  text.length > max ? text.slice(0, max - 1) + '…' : text

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

const age = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`
}

const tokens = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`)

// The desktop app opens a chat from this URL.
const chatUrl = (sessionId: string) =>
  'claude://claude.ai/epitaxy/' +
  (sessionId.startsWith('local_') ? sessionId : `local_${sessionId}`)

// The one argument worth showing for a tool call.
const summarize = (e: Record<string, unknown>) => {
  for (const field of ['command', 'file_path', 'pattern', 'path', 'url', 'description']) {
    if (typeof e[field] === 'string') return short(oneLine(e[field]), 40)
  }
  return ''
}

const nameFromUrl = (url: string) => {
  const last = url.split(/[?#]/)[0]?.split('/').filter(Boolean).pop()
  return last || url
}

async function readPins($: EngineInterface): Promise<Pin[]> {
  const list = await $.store.get(PINS_KEY)
  return Array.isArray(list) ? (list as Pin[]) : []
}

async function applyTheme($: EngineInterface) {
  await $.theme.set({
    colors: theme,
    overrideColorScheme: 'dark',
    style: { Text: { fontFamily: ['mono'], fontSize: 13 } },
  })
}

export const register: Register = on => {
  // Each agent's last five tool calls, newest first. Read at the next tick.
  const recent = new Map<string, Recent[]>()
  let title = ''

  on('tool.call', async ($, e, next) => {
    if (e.agentId) {
      const summary = summarize(e as unknown as Record<string, unknown>)
      const at = await $.clock.now()
      const text = summary ? `${e.tool}: ${summary}` : e.tool
      recent.set(e.agentId, pushRecent(recent.get(e.agentId), { at, text }))
    }

    return next(e)
  })

  on('session.start', async ($, e, next) => {
    const tick = async () => {
      try {
        const now = await $.clock.now()
        const sessionId = await $.session.id()
        if (!title) {
          const rows = await $.session.messages()
          const first = rows.find(r => r.role === 'user' && r.text.trim())
          if (first) title = short(oneLine(first.text), 40)
        }
        const live = (await $.agent.list()).filter(a => LIVE.includes(a.status))
        for (const id of [...recent.keys()]) {
          if (!live.some(a => a.id === id)) recent.delete(id)
        }
        const mine: BoardEntry = {
          sessionId,
          title: title || sessionId.slice(0, 8),
          updatedAt: now,
          agents: live.map(a => ({
            id: a.id,
            type: a.type,
            description: oneLine(a.label || a.description),
            status: a.status,
            startedAt: a.startTime,
            tokens: a.tokenCount,
            model: a.model,
            recent: recent.get(a.id),
            cost: a.cost?.usd,
            full: a.description,
            label: oneLine(a.label || ''),
          })),
        }
        await $.store.set(PREFIX + sessionId, mine)

        const entries: BoardEntry[] = []
        for (const key of await $.store.keys()) {
          if (!key.startsWith(PREFIX)) continue
          const entry = (await $.store.get(key)) as BoardEntry | undefined
          if (!entry) continue
          if (now - entry.updatedAt > STALE_MS) {
            await $.store.delete(key)
          } else {
            entries.push(entry)
          }
        }
        entries.sort(
          (a, b) =>
            Number(b.sessionId === sessionId) -
            Number(a.sessionId === sessionId),
        )
        await update($, board, () => entries)
        const list = await readPins($)
        await update($, pins, () => list)

        const n = entries.reduce((sum, g) => sum + g.agents.length, 0)
        $.ui.status(n > 0 ? `${n} subagents running` : undefined)
      } catch {
        // One failed store or agent call must not stop the timer.
      }
    }
    await $.command.register({
      name: 'board',
      description: 'Reopen the subagents explorer pane',
    })
    await $.command.register({
      name: 'pin-artifact',
      description: 'Pin an artifact link: /pin-artifact <https url> [name]',
    })
    await $.command.register({
      name: 'unpin-artifact',
      description: 'Remove a pinned artifact by name or url',
    })
    await $.command.register({
      name: 'vscode-theme',
      description: 'Toggle the dark workbench look',
    })
    void $.ui.open({ id: PANE, title: 'Explorer' })
    if ((await $.store.get(THEME_KEY)) === true) await applyTheme($)
    $.clock.every(3000, tick)
    await tick()

    return next(e)
  })

  on('command.run', { command: 'board' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Explorer' })

    return { text: 'Explorer pane opened.' }
  })

  on('command.run', { command: 'pin-artifact' }, async ($, e) => {
    const [url = '', ...rest] = e.args.trim().split(/\s+/)
    if (!/^https:\/\/[^\s/]+/.test(url)) {
      return { text: 'Only https URLs can be pinned: /pin-artifact <url> [name]' }
    }
    const name = rest.join(' ') || nameFromUrl(url)
    const list = (await readPins($)).filter(p => p.url !== url)
    list.push({ url, name })
    await $.store.set(PINS_KEY, list)
    await update($, pins, () => list)

    return { text: `Pinned ${name}.` }
  })

  on('command.run', { command: 'unpin-artifact' }, async ($, e) => {
    const key = e.args.trim()
    const list = await readPins($)
    const left = list.filter(p => p.url !== key && p.name !== key)
    if (left.length === list.length) return { text: `No pin matches "${key}".` }
    await $.store.set(PINS_KEY, left)
    await update($, pins, () => left)

    return { text: `Unpinned ${key}.` }
  })

  on('command.run', { command: 'vscode-theme' }, async $ => {
    const isOn = (await $.store.get(THEME_KEY)) === true
    await $.store.set(THEME_KEY, !isOn)
    if (isOn) {
      await $.theme.clear()
    } else {
      await applyTheme($)
    }

    return { text: isOn ? 'Workbench look off.' : 'Workbench look on.' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const entries = await read($, board)
    const total = entries.reduce((sum, g) => sum + g.agents.length, 0)
    if (e.props.hasSurvey || total === 0) return next(e)

    const sessionId = await $.session.id()
    const mine = entries.find(g => g.sessionId === sessionId)?.agents ?? []
    const { Box, Text } = $.ui.resolve(e)

    return (
      <Box>
        <Text>⟳ {total} subagents live</Text>
        {mine.slice(0, 2).map(a => (
          <Text dimColor> {short(`${a.type}: ${a.description}`, 30)}</Text>
        ))}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Link } = $.ui.resolve(e)
    const entries = await read($, board)
    const pinned = await read($, pins)
    const fold = await read($, collapsed)
    const open = await read($, expanded)
    const sessionId = await $.session.id()
    const now = await $.clock.now()
    const groups = entries.filter(g => g.agents.length > 0)
    const live = groups.reduce((sum, g) => sum + g.agents.length, 0)
    const toggle = (name: string) =>
      update($, collapsed, c => ({ ...c, [name]: !c[name] }))
    const arrow = (name: string) => (fold[name] ? '▸' : '▾')

    return (
      <Box flexDirection="column">
        <Button
          key="toggle-subagents"
          label={`${arrow('subagents')} SUBAGENTS · ${live} LIVE`}
          onPress={() => toggle('subagents')}
        />
        {!fold.subagents && live === 0 && (
          <Box paddingLeft={2}>
            <Text dimColor>No subagents running.</Text>
          </Box>
        )}
        {!fold.subagents &&
          groups.map(g => (
            <Box key={g.sessionId} flexDirection="column" paddingLeft={2}>
              <Link href={chatUrl(g.sessionId)} label={g.title} />
              {g.agents.map(a => {
                const isOpen = open[a.id] === true
                const detail = [
                  a.recent?.[0]?.text,
                  a.startedAt === undefined ? undefined : age(now - a.startedAt),
                  a.tokens ? `${tokens(a.tokens)} tok` : undefined,
                ].filter(Boolean)

                return (
                  <Box key={a.id} flexDirection="column" paddingLeft={2}>
                    <Button
                      key={`row-${a.id}`}
                      label={`${isOpen ? '▾' : '▸'} ${GLYPH[a.status] ?? '○'} ${a.type} [${modelFamily(a.model)}] ${short(a.description, 60)}`}
                      onPress={() =>
                        update($, expanded, x => ({ ...x, [a.id]: !x[a.id] }))
                      }
                    />
                    <Box paddingLeft={2}>
                      <Text dimColor>{detail.join(' · ')}</Text>
                    </Box>
                    {isOpen && (
                      <Box flexDirection="column" paddingLeft={2}>
                        <Text dimColor>Model: {a.model ?? 'inherits'}</Text>
                        <Text dimColor wrap="wrap">
                          Task: {a.full ?? a.description}
                        </Text>
                        {a.label && a.label !== (a.full ?? a.description) && (
                          <Text dimColor wrap="wrap">
                            Progress: {a.label}
                          </Text>
                        )}
                        {(a.recent ?? []).map(r => (
                          <Text dimColor>
                            {age(now - r.at)} ago  {r.text}
                          </Text>
                        ))}
                        <Text dimColor>
                          Tokens: {a.tokens ?? 0}
                          {a.cost === undefined ? '' : ` · Cost: $${a.cost.toFixed(2)}`}
                        </Text>
                        {g.sessionId === sessionId && (
                          <Button
                            key={`open-${a.id}`}
                            label="Open transcript"
                            onPress={() => $.ui.view({ agentId: a.id })}
                          />
                        )}
                      </Box>
                    )}
                  </Box>
                )
              })}
            </Box>
          ))}
        <Button
          key="toggle-pins"
          label={`${arrow('pins')} PINNED ARTIFACTS · ${pinned.length}`}
          onPress={() => toggle('pins')}
        />
        {!fold.pins &&
          pinned.map(p => (
            <Box key={p.url} paddingLeft={2}>
              <Link href={p.url} label={p.name} />
              <Text> </Text>
              <Button
                key={`unpin-${p.url}`}
                label="×"
                onPress={async () => {
                  const left = (await readPins($)).filter(x => x.url !== p.url)
                  await $.store.set(PINS_KEY, left)
                  await update($, pins, () => left)
                }}
              />
            </Box>
          ))}
      </Box>
    )
  })
}
