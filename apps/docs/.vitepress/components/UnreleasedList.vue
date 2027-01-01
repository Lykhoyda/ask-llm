<template>
  <div class="unreleased-list">
    <p v-if="!data.hasUnreleased" class="unreleased-empty">
      Everything documented on this site is included in
      <code>@ask-llm/mcp</code> <code>{{ data.npmVersion }}</code>, the current
      release on npm.
    </p>
    <template v-else>
      <p class="unreleased-lead">
        The current release on npm is <code>@ask-llm/mcp</code>
        <code>{{ data.npmVersion }}</code>. The {{ data.changes.length }}
        pending changes below are merged on <code>main</code> and will ship in
        the next release.
      </p>
      <ul class="unreleased-items">
        <li v-for="change in data.changes" :key="change.id" class="unreleased-item">
          <div class="unreleased-meta">
            <span class="unreleased-badge" :class="change.bump">{{ change.bump }}</span>
            <code class="unreleased-id">{{ change.id }}</code>
          </div>
          <p v-for="(paragraph, index) in change.paragraphs" :key="index">
            <template v-for="(segment, segIndex) in tokenize(paragraph)" :key="segIndex">
              <code v-if="segment.code">{{ segment.text }}</code>
              <template v-else>{{ segment.text }}</template>
            </template>
          </p>
        </li>
      </ul>
    </template>
  </div>
</template>

<script setup lang="ts">
import { data } from "../theme/unreleased.data";

interface TextSegment {
  text: string;
  code: boolean;
}

function tokenize(paragraph: string): TextSegment[] {
  const segments: TextSegment[] = [];
  const parts = paragraph.split(/(`[^`]+`)/g);
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      segments.push({ text: part.slice(1, -1), code: true });
    } else {
      segments.push({ text: part, code: false });
    }
  }
  return segments;
}
</script>

<style scoped>
.unreleased-lead,
.unreleased-empty {
  color: var(--noir-text-2);
  margin: 0 0 var(--space-6);
}

.unreleased-items {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.unreleased-item {
  border: 1px solid var(--noir-border);
  border-radius: var(--radius);
  background: var(--noir-raised);
  padding: var(--space-4);
}

.unreleased-item p {
  margin: var(--space-2) 0 0;
  color: var(--noir-text-2);
  line-height: 1.7;
}

.unreleased-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.unreleased-badge {
  font-family: var(--font-mono);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  padding: 1px 8px;
  border-radius: var(--radius);
  border: 1px solid var(--noir-border-strong);
  color: var(--noir-text);
}

.unreleased-badge.minor {
  border-color: var(--accent);
  color: var(--accent);
}

.unreleased-badge.major {
  border-color: var(--color-error);
  color: var(--color-error);
}

.unreleased-id {
  font-size: 12px;
  color: var(--noir-text-3);
}
</style>
