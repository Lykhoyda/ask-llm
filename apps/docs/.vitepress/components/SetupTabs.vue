<template>
  <div class="setup-tabs-container">
    <div class="setup-tabs">
      <div v-for="option in options" :key="option.command" class="tab-panel panel-inner">
        <p class="config-hint"><strong>{{ option.label }}</strong></p>
        <div class="language-bash">
          <button type="button" :title="`Copy ${option.label} command`" class="copy" @click="copyCommand(option.command)"></button>
          <span class="lang">bash</span>
          <pre class="shiki"><code><span class="line">{{ option.command }}</span></code></pre>
        </div>
        <p class="config-hint after-install">{{ option.hint }}</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// Old provider pages still pass this prop; every provider now uses the same setup.
defineProps<{ provider?: string }>();
const options = [
  {
    label: "Full setup",
    command: "npm i -g @ask-llm/mcp && ask-llm setup",
    hint: "Choose your assistant, follow any manual steps, then start a new session.",
  },
  {
    label: "Skills only",
    command: "npx skills add Lykhoyda/ask-llm",
    hint: "Already connected? Select the full set of workflows for your assistant. This skips CLI installation, MCP registration, plugins, hooks and provider sign-in.",
  },
];
async function copyCommand(command: string) {
  await navigator.clipboard.writeText(command);
}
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
.panel-inner + .panel-inner { border-top: 1px solid var(--noir-border); }
.config-hint {
  font-size: 14px;
  color: var(--noir-text-2);
  margin: 0 0 var(--space-4);
}
.after-install { margin: var(--space-4) 0 0; }
.tab-panel :deep(div[class*="language-"]) {
  margin: 0;
  border-radius: var(--radius);
  background: var(--noir-bg);
  border: 1px solid var(--noir-border);
}
.tab-panel :deep(pre) { margin-bottom: 0 !important; }
.tab-panel :deep(pre.shiki) { color: var(--noir-text-2); }
</style>
