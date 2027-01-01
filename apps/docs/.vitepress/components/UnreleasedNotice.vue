<template>
  <aside
    v-if="data.hasUnreleased"
    class="unreleased-notice"
    aria-label="Unreleased documentation notice"
  >
    <p class="unreleased-notice-text">
      These pages describe the next release. npm has
      <code>{{ data.npmVersion }}</code>;
      <a :href="withBase('/unreleased')">see what is not released yet</a>.
    </p>
  </aside>
</template>

<script setup lang="ts">
import { withBase } from "vitepress";
import { data } from "../theme/unreleased.data";
</script>

<style scoped>
.unreleased-notice {
  margin: 0 0 var(--space-6);
  padding: var(--space-3) var(--space-4);
  border: 1px solid rgba(251, 191, 36, 0.35);
  border-radius: var(--radius);
  background: rgba(251, 191, 36, 0.08);
  font-family: var(--font-sans);
  font-size: 13px;
  line-height: 1.5;
  color: var(--noir-text);
}

.unreleased-notice-text {
  margin: 0;
  color: var(--noir-text);
}

.unreleased-notice code {
  font-family: var(--font-mono);
  font-size: 0.9em;
  background: var(--noir-bg);
  border: 1px solid var(--noir-border);
  border-radius: var(--radius);
  padding: 0.1em 0.35em;
  color: var(--accent);
}

.unreleased-notice a {
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.unreleased-notice a:hover {
  color: var(--accent-dim);
}
</style>
