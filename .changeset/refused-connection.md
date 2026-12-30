---
"@ask-llm/mcp": patch
---

Grok CLI and Cursor Agent report a refused network connection, such as `connect ECONNREFUSED 127.0.0.1:8080`, as a connection that could not be made, and advise checking the network and proxy settings. Before, they called it a safety refusal and asked you to revise the prompt. For Grok CLI this covers its own `error sending request for url` text, and a working folder with a name such as `policy-service` no longer turns an error into a safety refusal. The machine command reports these failures as `unavailable`. Real safety refusals are still reported as such.
