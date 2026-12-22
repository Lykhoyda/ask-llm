---
"@ask-llm/mcp": patch
---

Pi codex-pair reviews the file Pi wrote when the tool path starts with `~/` or `file://`, on every supported Pi version. Pairing read both as plain relative paths, so the edit went unreviewed, or another file was reviewed when one existed at that literal path. On Pi versions before 1.11.0, it now also follows Pi in writing Unicode spaces in a path as plain ones.
