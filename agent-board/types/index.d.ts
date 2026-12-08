export type BoardAgent = {
  id: string
  type: string
  description: string
  status: string
  startedAt?: number
  tokens?: number
  currentTool?: string
}

export type BoardEntry = {
  sessionId: string
  title: string
  updatedAt: number
  agents: BoardAgent[]
}

export type Pin = { url: string; name: string }

declare module 'claude-code' {
  interface PluginState {
    'agent-board': {
      board: BoardEntry[]
      pins: Pin[]
      collapsed: Record<string, boolean>
    }
  }
}
