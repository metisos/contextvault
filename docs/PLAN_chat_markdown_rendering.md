# Chat Markdown Rendering Plan

## Goal

Render MetisOS chat responses as Markdown in the dashboard, including clean lists, emphasis, inline code, tables, and clickable Context Vault citations.

## Current Finding

The dashboard already uses `react-markdown` for assistant messages, but the citation preprocessor can corrupt `ctx://` references when they contain percent-encoded paths or already appear inside generated `#cite:ctx://...` Markdown links. That makes citation Markdown show up literally in the chat rail.

## Plan

1. Keep chat messages stored as plain text; rendering remains a UI concern.
2. Update the Markdown preprocessor to linkify only raw `ctx://` text outside existing Markdown links and code spans.
3. Treat both `#cite:ctx://...` and direct `ctx://...` link destinations as Context Vault citation buttons.
4. Add a narrow-panel style guard so long citation labels truncate instead of overflowing.
5. Run the web lint check before pushing.

