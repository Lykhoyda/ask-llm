<template>
  <div class="setup-tabs-container">
    <div class="setup-tabs">
      <div class="tab-panel panel-inner">
        <p class="config-lead">New here? Use Full setup.</p>
        <p class="config-hint"><strong>{{ fullSetup.label }}</strong></p>
        <div class="language-bash">
          <button type="button" :title="`Copy ${fullSetup.label} command`" class="copy"></button>
          <span class="lang">bash</span>
          <pre class="shiki"><code><span class="line">{{ fullSetup.command }}</span></code></pre>
        </div>
        <p class="config-hint after-install">{{ fullSetup.hint }}</p>
      </div>
      <details class="skills-only-fold">
        <summary>Skills only (already connected)</summary>
        <div class="tab-panel fold-body">
          <div class="language-bash">
            <button type="button" :title="`Copy ${skillsOnly.label} command`" class="copy"></button>
            <span class="lang">bash</span>
            <pre class="shiki"><code><span class="line">{{ skillsOnly.command }}</span></code></pre>
          </div>
          <p class="config-hint after-install">{{ skillsOnly.warning }}</p>
          <p class="config-hint after-install">{{ skillsOnly.hint }}</p>
        </div>
      </details>
    </div>
  </div>
</template>

<script setup lang="ts">
// Old provider pages still pass this prop; every provider now uses the same setup.
defineProps<{ provider?: string }>();
const fullSetup = {
  label: "Full setup",
  command: "npm i -g @ask-llm/mcp && ask-llm setup",
  hint: "Choose your assistant, follow any manual steps, then start a new session.",
};
const skillsOnly = {
  label: "Skills only",
  command: "npx skills add Lykhoyda/ask-llm",
  warning:
    "Skills only follows the main branch and can be ahead of npm. If a review says Ask LLM is too old, run ask-llm setup, which installs matching skills.",
  hint: "Already connected? Select the full set of workflows for your assistant. This skips CLI installation, MCP registration, plugins, hooks and provider sign-in.",
};
</script>

<style scoped>
.setup-tabs-container {
  margin: var(--space-8) 0;
  display: flex;
  justify-content: center;
}
.setup-tabs {
  width: 100%;
  background: var(--noir-raised);
  border: 1px solid var(--noir-border);
  border-radius: var(--radius);
  overflow: hidden;
}
.panel-inner { padding: var(--space-6); }
.config-lead {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--accent);
  margin: 0 0 var(--space-2);
}
.config-hint {
  font-size: 14px;
  color: var(--noir-text-2);
  margin: 0 0 var(--space-4);
}
.after-install { margin: var(--space-4) 0 0; }
.skills-only-fold {
  margin: 0;
  padding: var(--space-4) var(--space-6);
  border: none;
  border-top: 1px solid var(--noir-border);
  border-radius: 0;
  background: transparent;
}
.skills-only-fold summary {
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--noir-text-2);
  cursor: pointer;
}
.fold-body {
  padding-top: var(--space-4);
}
.tab-panel :deep(div[class*="language-"]) {
  margin: 0;
  border-radius: var(--radius);
  background: var(--noir-bg);
  border: 1px solid var(--noir-border);
}
.tab-panel :deep(pre) { margin-bottom: 0 !important; }
.tab-panel :deep(pre.shiki) { color: var(--noir-text-2); }
</style>
