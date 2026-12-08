export type BoardAgent = {
  id: string
  type: string
  description: string
  status: string
  startedAt?: number
  tokens?: number
  model?: string
  recent?: { at: number; text: string }[]
  cost?: number
  full?: string
  label?: string
}

export type BoardEntry = {
  sessionId: string
  title: string
  updatedAt: number
  agents: BoardAgent[]
}

export type Pin = { url: string; name: string }
export type ChatPin = { sessionId: string; title: string }
export type FolderPin = { path: string; name: string }

declare module 'claude-code' {
  interface PluginState {
    'agent-board': {
      board: BoardEntry[]
      pins: Pin[]
      chatPins: ChatPin[]
      folderPins: FolderPin[]
      collapsed: Record<string, boolean>
      expanded: Record<string, boolean>
    }
  }
}
