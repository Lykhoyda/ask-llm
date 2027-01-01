<template>
  <Layout>
    <template #home-hero-before>
      <div class="home-notice-wrap">
        <UnreleasedNotice />
      </div>
    </template>
    <template #doc-before>
      <UnreleasedNotice />
    </template>
  </Layout>
</template>

<script setup>
import DefaultTheme from "vitepress/theme";
import UnreleasedNotice from "../components/UnreleasedNotice.vue";

const { Layout } = DefaultTheme;
</script>
