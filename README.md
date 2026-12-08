# agent-board

A Claude Code mod that lists every running subagent across all your chats in one pane, next to your pinned chats, artifacts and folders.

## Install

```
/plugin install agent-board --marketplace AshrafAhmed9/claude-agent-board
```

## What you get

An Explorer pane with two parts.

PINNED sits on top, with collapsible CHATS, ARTIFACTS and FOLDERS. Chat and folder rows open through macOS `open`. Folders also have a VS Code button. Artifacts are https links. Every row has a × to unpin.

SUBAGENTS is below and collapses too, with an "N LIVE" count in its header. It is grouped by chat, and clicking a chat header opens that chat. Each row shows status, type, a model tag such as [Haiku], and what the agent is doing. A second line shows the latest tool call, elapsed time and tokens. Press a row to expand it: full model id, task, a Progress line when the agent's progress note differs from its task, last 5 tool calls, tokens and cost. Rows for the current chat have an Open transcript button.

A status row above the prompt shows how many subagents are live across all chats, plus up to two from the current one. It hides when nothing is live. The status line also shows "N subagents running".

Commands:

- `/board` reopens the pane.
- `/pin-chat [name]` pins the current chat. `/unpin-chat [name or session id]` unpins the current chat, or a pinned one by name or session id.
- `/pin-folder [absolute path] [name]` needs an absolute path to an existing folder. With no path it pins the chat's folder. `/unpin-folder <name or path>` removes one.
- `/pin-artifact <https url> [name]` and `/unpin-artifact <name or url>`.
- `/vscode-theme` toggles a dark, monospace look.

## Limits

- Opening chats and folders only works on macOS.
- Chat titles are the first prompt cut to 40 characters, or the first 8 characters of the session id if there is no prompt yet.
- Only chats that have the mod loaded show up. A chat that stops reporting drops off after 15 seconds.
