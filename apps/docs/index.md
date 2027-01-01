---
layout: home
description: Get a second opinion on your code or plan, inside your coding assistant, using the model subscriptions you already have.
---

<div class="vp-doc home-content">

<NoirHero />

<p>For individual developers and small teams who already use a coding assistant and pay for another model subscription. Review your changes or challenge your plan with a different vendor's model, without API keys, copy-paste, or leaving the session.</p>

<ReviewLoop />

<h2 class="home-h2">Install and connect</h2>

<p class="home-verify">Use Node.js 24+ on Linux or macOS. Install and sign in to a provider first; Ask LLM configures the connection, not the provider account.</p>

<SetupTabs />

<h2 class="home-h2">Your first review</h2>

<p class="home-verify">In Claude Code with authenticated Codex, ask: <code>Ask Codex to review my staged changes for bugs and missing error handling. Check each finding against the source before proposing fixes.</code> Working in Codex? Ask Claude instead.</p>

<ProviderChips />

<h2 class="home-h2">Trust and cost</h2>

<p>Review routes use read-only controls; your assistant remains the editor. Antigravity runs inside an OS sandbox automatically (bubblewrap on Linux, sandbox-exec on macOS); where the OS sandbox cannot start, it refuses unless <code>ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1</code> is set (opt-in has no read-only guarantee). Calls follow the selected account's quota or billing. Grok uses xAI's metered API by default and needs your key; to use a Grok Build plan instead, ask for the <code>grok-cli</code> harness. Ollama supports local models. Ask LLM sends no telemetry. Agreement between models is not proof of correctness.</p>

<h2 class="home-h2">Explore</h2>

<ul class="home-explore">
  <li><a href="/ask-llm/start/first-review">First review</a> <span>get a useful result</span></li>
  <li><a href="/ask-llm/workflows/challenge-plan">Challenge a plan</a> <span>test assumptions before implementation</span></li>
  <li><a href="/ask-llm/compatibility/hosts">Hosts</a> <span>compatibility and deliberate limits</span></li>
  <li><a href="/ask-llm/operation/data-flow">Data flow</a> <span>code, credentials and sessions</span></li>
  <li><a href="/ask-llm/advanced/codex-pair">Pair review</a> <span>explicit opt-in after an on-demand review</span></li>
  <li><a href="/ask-llm/resources/troubleshooting">Troubleshooting</a> <span>diagnose connection failures</span></li>
</ul>

</div>
