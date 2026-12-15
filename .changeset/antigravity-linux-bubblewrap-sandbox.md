---
"@ask-llm/mcp": minor
---

Isolate Antigravity (`agy`) review, tool, read-only machine, `/quota`, and `/brainstorm` calls on Linux with a shared `bubblewrap` + `xdg-dbus-proxy` launcher (ADR-216), running without `ASK_ANTIGRAVITY_ALLOW_UNISOLATED` when the OS sandbox starts, refusing with the missing piece named when it cannot, masking listening path Unix sockets and X11 auth files on their resolved real paths, reporting the isolation method or missing piece in `ask-llm doctor`, adding an optional `isolation` field to the machine result envelope, and routing `/brainstorm` runners through `plugin-mcp-server.mjs run <runner>` so marketplace installs without `dist/` work cleanly.
