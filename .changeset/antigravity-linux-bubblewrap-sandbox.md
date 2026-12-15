---
"@ask-llm/mcp": minor
---

Isolate Antigravity (`agy`) review, tool, read-only machine, `/quota`, and `/brainstorm` calls on Linux with a shared `bubblewrap` + `xdg-dbus-proxy` launcher (ADR-216), running without `ASK_ANTIGRAVITY_ALLOW_UNISOLATED` when the OS sandbox starts, refusing with the missing piece named when it cannot, and reporting the isolation method or missing piece in `ask-llm doctor`.
