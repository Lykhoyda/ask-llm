---
"@ask-llm/mcp": minor
---

Isolate Antigravity (`agy`) calls on macOS with `sandbox-exec` (ADR-216): every file write is denied except agy's state folder, this user's temp folders and `/dev`; agy's plugin, skill, MCP and settings entries stay read-only; launching apps through LaunchServices, sending Apple Events, submitting `launchd` jobs and connecting to Unix sockets such as a Docker API are denied; and every process left in agy's process group is ended before the call returns. macOS calls now run without `ASK_ANTIGRAVITY_ALLOW_UNISOLATED`, refuse naming `sandbox-exec` when it is missing or fails its start-up check, and `ask-llm doctor` reports `sandbox-exec` as the isolation method. Ctrl+C in `ask-antigravity-run`, the `machine` command or `ask-llm doctor --live` now cancels agy and exits only after agy has stopped; in the `repl`, Ctrl+C cancels the request in flight and SIGTERM or SIGHUP cancels it and closes the REPL.
