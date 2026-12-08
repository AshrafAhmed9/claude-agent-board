# agent-board

A Claude Code mod that lists every running subagent across all your chats in one pane, next to your pinned chats, artifacts and folders.

## Install

```
/plugin install agent-board --marketplace AshrafAhmed9/claude-agent-board
```

## What you get

An Explorer pane with two parts.

PINNED sits on top, with collapsible CHATS, ARTIFACTS and FOLDERS. Chat and folder rows open through macOS `open`. Folders also have a VS Code button. Artifacts are https links. Every row has a × to unpin.

SUBAGENTS is below, grouped by chat. Each row shows status, type, a model tag such as [Haiku], and what the agent is doing. Press a row to expand it: full model id, task, last 5 tool calls, tokens and cost. Rows for the current chat have an Open transcript button.

A status row above the prompt shows how many subagents are live across all chats, plus up to two from the current one.

Commands:

- `/board` reopens the pane.
- `/pin-chat [name]` and `/unpin-chat [name]` pin or unpin the current chat, or a pinned chat by name.
- `/pin-folder [absolute path] [name]` and `/unpin-folder <name or path>`. With no path it pins the session folder.
- `/pin-artifact <https url> [name]` and `/unpin-artifact <name or url>`.
- `/vscode-theme` toggles a dark, monospace look.

## Limits

- Opening chats and folders only works on macOS.
- Chat titles come from the first prompt of each chat.
- Only chats that have the mod loaded show up. A chat that stops reporting drops off after 15 seconds.
