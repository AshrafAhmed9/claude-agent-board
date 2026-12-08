# agent-board

A Claude Code mod that lists every running subagent across all your chats in one pane.

## Install

```
/plugin install agent-board --marketplace AshrafAhmed9/claude-agent-board
```

## What you get

An Explorer pane with two collapsible sections, SUBAGENTS and PINNED ARTIFACTS. Subagents are grouped by chat. Each row shows status, type, what it is doing, its current tool, elapsed time and tokens. Rows for the current chat have an Open button that switches to that agent's transcript.

A status row above the prompt shows how many subagents are live across all chats, plus up to two from the current one.

Commands:

- `/board` reopens the pane.
- `/pin-artifact <https url> [name]` pins a link. `/unpin-artifact <name or url>` removes it.
- `/vscode-theme` toggles a dark, monospace look.

## Limits

- Chat headers aren't clickable on the desktop app, which only draws https links.
- Chat titles come from the first prompt of each chat.
- Only chats that have the mod loaded show up. A chat that stops reporting drops off after 15 seconds.
