import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { BoardEntry, ChatPin, FolderPin, Pin } from '../types'
import { makeColors } from './make-colors.js'
import { modelFamily, pushRecent } from './model'
import type { Recent } from './model'

const PANE = 'agent-board'
const PREFIX = 'session:'
// One store key per pin, so two chats pinning at once never overwrite each other.
const CHAT_PREFIX = 'pins:chat:'
const ARTIFACT_PREFIX = 'pins:artifact:'
const FOLDER_PREFIX = 'pins:folder:'
// Earlier versions kept each kind as one array under these keys.
const LEGACY = {
  'pins:chats': CHAT_PREFIX,
  'pins:artifacts': ARTIFACT_PREFIX,
  'pins:folders': FOLDER_PREFIX,
} as const
const THEME_KEY = 'theme:on'
const STALE_MS = 15000
const LIVE = ['pending', 'running', 'waiting']
const GLYPH: Record<string, string> = { running: '●', waiting: '◐', pending: '○' }

const board = atom({ plugin: 'agent-board', key: 'board' } as const, [])
const pins = atom({ plugin: 'agent-board', key: 'pins' } as const, [])
const chatPins = atom({ plugin: 'agent-board', key: 'chatPins' } as const, [])
const folderPins = atom({ plugin: 'agent-board', key: 'folderPins' } as const, [])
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

const chatKey = (sessionId: string) => CHAT_PREFIX + sessionId
const artifactKey = (url: string) => ARTIFACT_PREFIX + encodeURIComponent(url)
const folderKey = (path: string) => FOLDER_PREFIX + encodeURIComponent(path)

const isChat = (v: unknown): v is ChatPin =>
  typeof v === 'object' && v !== null &&
  typeof (v as ChatPin).sessionId === 'string' && typeof (v as ChatPin).title === 'string'
const isArtifact = (v: unknown): v is Pin =>
  typeof v === 'object' && v !== null &&
  typeof (v as Pin).url === 'string' && typeof (v as Pin).name === 'string'
const isFolder = (v: unknown): v is FolderPin =>
  typeof v === 'object' && v !== null &&
  typeof (v as FolderPin).path === 'string' && typeof (v as FolderPin).name === 'string'

// Every pin under a prefix; a malformed one is deleted.
async function listPins<T>(
  $: EngineInterface,
  prefix: string,
  isValid: (v: unknown) => v is T,
): Promise<T[]> {
  const out: T[] = []
  for (const key of await $.store.keys()) {
    if (!key.startsWith(prefix)) continue
    const value = await $.store.get(key)
    if (isValid(value)) {
      out.push(value)
    } else {
      await $.store.delete(key)
    }
  }
  return out
}

async function refreshPins($: EngineInterface) {
  const chats = await listPins($, CHAT_PREFIX, isChat)
  const artifacts = await listPins($, ARTIFACT_PREFIX, isArtifact)
  const folders = await listPins($, FOLDER_PREFIX, isFolder)
  await update($, chatPins, () => chats)
  await update($, pins, () => artifacts)
  await update($, folderPins, () => folders)
}

// Moves the old array keys into one key per pin, then drops the array.
async function migratePins($: EngineInterface) {
  for (const [legacy, prefix] of Object.entries(LEGACY)) {
    const old = await $.store.get(legacy)
    if (old === undefined) continue
    if (Array.isArray(old)) {
      for (const item of old) {
        if (prefix === CHAT_PREFIX && isChat(item)) await $.store.set(chatKey(item.sessionId), item)
        if (prefix === ARTIFACT_PREFIX && isArtifact(item)) await $.store.set(artifactKey(item.url), item)
        if (prefix === FOLDER_PREFIX && isFolder(item)) await $.store.set(folderKey(item.path), item)
      }
    }
    await $.store.delete(legacy)
  }
}

// Runs a press handler's body; a failure becomes a toast, not a dead button.
async function guarded($: EngineInterface, body: () => unknown) {
  try {
    await body()
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    $.ui.toast(`agent-board: ${short(oneLine(msg), 120)}`)
  }
}

// macOS `open`, by argument vector (no shell).
async function openWith($: EngineInterface, argv: string[]) {
  try {
    const { exitCode, stderr } = await $.process.run(['open', ...argv])
    if (exitCode !== 0) $.ui.toast(`open failed: ${short(oneLine(stderr), 80)}`)
  } catch (err) {
    $.ui.toast(`open failed: ${short(String(err), 80)}`)
  }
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
  let timer: { cancel: () => void } | undefined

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
          if (
            !entry ||
            typeof entry.updatedAt !== 'number' ||
            !Array.isArray(entry.agents)
          ) {
            await $.store.delete(key)
            continue
          }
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
        await refreshPins($)

        const n = entries.reduce((sum, g) => sum + g.agents.length, 0)
        $.ui.status(n > 0 ? `${n} subagents running` : undefined)
      } catch {
        // One failed store or agent call must not stop the timer.
      }
    }
    try {
      for (const command of [
        { name: 'board', description: 'Reopen the subagents explorer pane' },
        { name: 'pin-artifact', description: 'Pin an artifact link: /pin-artifact <https url> [name]' },
        { name: 'unpin-artifact', description: 'Remove a pinned artifact by name or url' },
        { name: 'pin-chat', description: 'Pin this chat: /pin-chat [name]' },
        { name: 'unpin-chat', description: 'Unpin this chat, or a pinned chat by name' },
        { name: 'pin-folder', description: 'Pin a folder: /pin-folder [absolute path] [name]' },
        { name: 'unpin-folder', description: 'Remove a pinned folder by name or path' },
        { name: 'vscode-theme', description: 'Toggle the dark workbench look' },
      ]) {
        await $.command.register(command)
      }
      void $.ui.open({ id: PANE, title: 'Explorer' })
      await migratePins($)
      if ((await $.store.get(THEME_KEY)) === true) await applyTheme($)
    } catch (err) {
      // Setup trouble must not stop the timer or the session.
      $.ui.toast(`agent-board: ${String(err)}`)
    }
    timer?.cancel()
    timer = $.clock.every(3000, tick)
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
    await $.store.set(artifactKey(url), { url, name })
    await refreshPins($)

    return { text: `Pinned ${name}.` }
  })

  on('command.run', { command: 'unpin-artifact' }, async ($, e) => {
    const key = e.args.trim()
    const hits = (await listPins($, ARTIFACT_PREFIX, isArtifact)).filter(
      p => p.url === key || p.name === key,
    )
    if (hits.length === 0) return { text: `No pin matches "${key}".` }
    for (const p of hits) await $.store.delete(artifactKey(p.url))
    await refreshPins($)

    return { text: `Unpinned ${key}.` }
  })

  on('command.run', { command: 'pin-chat' }, async ($, e) => {
    const sessionId = await $.session.id()
    const name = e.args.trim() || title || sessionId.slice(0, 8)
    await $.store.set(chatKey(sessionId), { sessionId, title: name })
    await refreshPins($)

    return { text: `Pinned chat ${name}.` }
  })

  on('command.run', { command: 'unpin-chat' }, async ($, e) => {
    const sessionId = await $.session.id()
    const key = e.args.trim()
    const hits = (await listPins($, CHAT_PREFIX, isChat)).filter(p =>
      key ? p.title === key || p.sessionId === key : p.sessionId === sessionId,
    )
    if (hits.length === 0) return { text: 'No matching pinned chat.' }
    for (const p of hits) await $.store.delete(chatKey(p.sessionId))
    await refreshPins($)

    return { text: 'Unpinned chat.' }
  })

  on('command.run', { command: 'pin-folder' }, async ($, e) => {
    const [first, ...rest] = e.args.trim().split(/\s+/).filter(Boolean)
    const path = first ?? (await $.session.cwd())
    if (!path.startsWith('/')) {
      return { text: 'The folder path must be absolute: /pin-folder [path] [name]' }
    }
    const stat = await $.fs.stat(path).catch(() => undefined)
    if (stat?.kind !== 'dir') return { text: `${path} is not a folder.` }
    const name =
      rest.join(' ') || path.split('/').filter(Boolean).pop() || path
    await $.store.set(folderKey(path), { path, name })
    await refreshPins($)

    return { text: `Pinned ${name}.` }
  })

  on('command.run', { command: 'unpin-folder' }, async ($, e) => {
    const key = e.args.trim()
    const hits = (await listPins($, FOLDER_PREFIX, isFolder)).filter(
      p => p.path === key || p.name === key,
    )
    if (hits.length === 0) return { text: `No pin matches "${key}".` }
    for (const p of hits) await $.store.delete(folderKey(p.path))
    await refreshPins($)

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
    const chats = await read($, chatPins)
    const folders = await read($, folderPins)
    const fold = await read($, collapsed)
    const open = await read($, expanded)
    const sessionId = await $.session.id()
    const now = await $.clock.now()
    const groups = entries.filter(g => g.agents.length > 0)
    const live = groups.reduce((sum, g) => sum + g.agents.length, 0)
    const toggle = (name: string) =>
      guarded($, () => update($, collapsed, c => ({ ...c, [name]: !c[name] })))
    const arrow = (name: string) => (fold[name] ? '▸' : '▾')

    return (
      <Box flexDirection="column">
        <Text>PINNED</Text>
        <Button
          key="toggle-pin-chats"
          label={`${arrow('pin-chats')} CHATS · ${chats.length}`}
          onPress={() => toggle('pin-chats')}
        />
        {!fold['pin-chats'] && chats.length === 0 && (
          <Box paddingLeft={2}>
            <Text dimColor>Run /pin-chat to add one.</Text>
          </Box>
        )}
        {!fold['pin-chats'] &&
          chats.map(p => (
            <Box key={p.sessionId} paddingLeft={2}>
              <Button
                key={`chat-${p.sessionId}`}
                label={p.title}
                onPress={() => openWith($, [chatUrl(p.sessionId)])}
              />
              <Text> </Text>
              <Button
                key={`unpin-chat-${p.sessionId}`}
                label="×"
                onPress={() =>
                  guarded($, async () => {
                    await $.store.delete(chatKey(p.sessionId))
                    await refreshPins($)
                  })
                }
              />
            </Box>
          ))}
        <Button
          key="toggle-pin-artifacts"
          label={`${arrow('pin-artifacts')} ARTIFACTS · ${pinned.length}`}
          onPress={() => toggle('pin-artifacts')}
        />
        {!fold['pin-artifacts'] && pinned.length === 0 && (
          <Box paddingLeft={2}>
            <Text dimColor>Run /pin-artifact to add one.</Text>
          </Box>
        )}
        {!fold['pin-artifacts'] &&
          pinned.map(p => (
            <Box key={p.url} paddingLeft={2}>
              <Link href={p.url} label={p.name} />
              <Text> </Text>
              <Button
                key={`unpin-${p.url}`}
                label="×"
                onPress={() =>
                  guarded($, async () => {
                    await $.store.delete(artifactKey(p.url))
                    await refreshPins($)
                  })
                }
              />
            </Box>
          ))}
        <Button
          key="toggle-pin-folders"
          label={`${arrow('pin-folders')} FOLDERS · ${folders.length}`}
          onPress={() => toggle('pin-folders')}
        />
        {!fold['pin-folders'] && folders.length === 0 && (
          <Box paddingLeft={2}>
            <Text dimColor>Run /pin-folder to add one.</Text>
          </Box>
        )}
        {!fold['pin-folders'] &&
          folders.map(p => (
            <Box key={p.path} paddingLeft={2}>
              <Button
                key={`folder-${p.path}`}
                label={p.name}
                onPress={() => openWith($, [p.path])}
              />
              <Text> </Text>
              <Button
                key={`code-${p.path}`}
                label="VS Code"
                onPress={() => openWith($, ['-a', 'Visual Studio Code', p.path])}
              />
              <Text> </Text>
              <Button
                key={`unpin-folder-${p.path}`}
                label="×"
                onPress={() =>
                  guarded($, async () => {
                    await $.store.delete(folderKey(p.path))
                    await refreshPins($)
                  })
                }
              />
            </Box>
          ))}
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
              <Button
                key={`group-${g.sessionId}`}
                label={g.title}
                onPress={() => openWith($, [chatUrl(g.sessionId)])}
              />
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
                        guarded($, () =>
                          update($, expanded, x => ({ ...x, [a.id]: !x[a.id] })),
                        )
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
                            onPress={() => guarded($, () => $.ui.view({ agentId: a.id }))}
                          />
                        )}
                      </Box>
                    )}
                  </Box>
                )
              })}
            </Box>
          ))}
      </Box>
    )
  })
}
