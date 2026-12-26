<template>
  <dl class="metric-rows">
    <div v-for="row in rows" :key="row.label" :data-label="row.label">
      <dt>
        {{ row.label }}
        <span v-if="row.hint">{{ row.hint }}</span>
      </dt>
      <dd>{{ row.value }}</dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
defineProps<{ rows: { label: string; hint?: string; value: string }[] }>();
</script>
